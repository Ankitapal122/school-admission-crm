import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import { Request, Response, NextFunction } from 'express';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import * as fs from 'fs';
import * as path from 'path';

// Prevent async socket/Baileys/network errors from crashing the Render process (502 Bad Gateway)
process.on('unhandledRejection', (reason: any) => {
  console.error('[Process] Unhandled Rejection caught safely:', reason?.message || reason);
});
process.on('uncaughtException', (err: Error) => {
  console.error('[Process] Uncaught Exception caught safely:', err?.message || err);
});

async function bootstrap() {
  console.log(`[Boot] Initializing BoardingEdu CRM (Node ${process.version}, PORT=${process.env.PORT || 5000})...`);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.set('trust proxy', 1);

  // Security headers & response compression (avoid HSTS on plain HTTP localhost)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      hsts:
        process.env.NODE_ENV === 'production'
          ? { maxAge: 31536000, includeSubDomains: true, preload: true }
          : false,
    }),
  );
  app.use(compression());
  app.use(cookieParser());

  // Rewrite /v1/* and /api/v1/* cleanly to /api/* while keeping Swagger docs & static assets intact
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-API-Version', '3.0');
    if (req.url === '/v1' || req.url.startsWith('/v1/')) {
      req.url = '/api' + req.url.slice(3);
    } else if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) {
      req.url = '/api' + req.url.slice(7);
    }
    next();
  });

  app.enableCors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['Content-Disposition'],
  });

  app.setGlobalPrefix('api', {
    exclude: ['health', 'api/health', 'ping', 'api/ping', ''],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidUnknownValues: false,
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter(app.get(PrismaService)));

  // Swagger OpenAPI documentation at /api/docs (skip in production to save ~50MB RAM on 512MB Render containers)
  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') {
    try {
      const swaggerConfig = new DocumentBuilder()
        .setTitle('BoardingEdu Enterprise CRM API')
        .setDescription('Unified Student CRM & Boarding School Admissions REST API (/api and /v1)')
        .setVersion('3.0')
        .addBearerAuth()
        .build();
      const document = SwaggerModule.createDocument(app, swaggerConfig);
      SwaggerModule.setup('api/docs', app, document);
    } catch (swaggerErr: any) {
      console.warn('[Boot] Swagger setup skipped:', swaggerErr?.message || swaggerErr);
    }
  }

  // Serve school_images from Documents/school_images at /school-images
  const docsImagesA = path.resolve(process.cwd(), '..', 'Documents', 'school_images');
  const docsImagesB = path.resolve(process.cwd(), 'Documents', 'school_images');
  const resolvedSchoolImages = fs.existsSync(docsImagesA)
    ? docsImagesA
    : fs.existsSync(docsImagesB)
      ? docsImagesB
      : null;
  if (resolvedSchoolImages) {
    app.useStaticAssets(resolvedSchoolImages, { prefix: '/school-images/' });
  }

  // Serve built client static files if available (production / single-port deploy)
  const clientDist = path.resolve(process.cwd(), '..', 'client', 'dist');
  const clientDistAlt = path.resolve(process.cwd(), 'client', 'dist');
  const resolvedDist = fs.existsSync(clientDist)
    ? clientDist
    : fs.existsSync(clientDistAlt)
      ? clientDistAlt
      : null;

  if (resolvedDist) {
    app.useStaticAssets(resolvedDist, {
      setHeaders: (res: Response, filePath: string) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
      },
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        !req.url.startsWith('/api') &&
        !req.url.startsWith('/health') &&
        !req.url.startsWith('/ping') &&
        !req.url.startsWith('/socket.io') &&
        !req.url.startsWith('/notifications') &&
        !req.url.includes('.')
      ) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        return res.sendFile(path.join(resolvedDist, 'index.html'), (err) => {
          if (err) next();
        });
      }
      next();
    });
  }

  const port = Number(process.env.PORT || 5000);
  // Always bind to 0.0.0.0 on Render / Docker / cloud containers so reverse proxies can route incoming traffic
  await app.listen(port, '0.0.0.0');

  // Render.com / reverse-proxy official fix: prevent intermittent 502 Bad Gateway
  // caused by Node's 5s default keepAliveTimeout racing against proxy keep-alive (60s+)
  const httpServer = app.getHttpServer();
  if (httpServer) {
    httpServer.keepAliveTimeout = 120_000;
    httpServer.headersTimeout = 125_000;
  }

  console.log(`🚀 BoardingEdu Enterprise CRM Backend listening on 0.0.0.0:${port} (Health: /health or /api/health, Docs: /api/docs, v1: /v1)`);

  // Keep Render Free/Starter instance warm (only when running on Render; never ping Render from Railway)
  const renderExternalUrl = (process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  if (renderExternalUrl) {
    const pingHealth = () => {
      fetch(`${renderExternalUrl}/api/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
    };
    setInterval(pingHealth, 8 * 60 * 1000).unref();
  }
}
bootstrap().catch((err) => {
  console.error('[FATAL BOOTSTRAP ERROR]', err);
  process.exit(1);
});
