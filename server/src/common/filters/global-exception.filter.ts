import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  constructor(private readonly prisma?: PrismaService) {}

  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    if (!res || res.headersSent) return;

    // 1. Standard NestJS HttpException — preserve status & structured payload
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        return res.status(status).json({
          success: false,
          statusCode: status,
          message: body,
        });
      }
      return res.status(status).json({
        success: false,
        statusCode: status,
        ...(typeof body === 'object' && body !== null ? body : { message: String(body) }),
      });
    }

    const code = String(exception?.code || '');
    const msg = String(exception?.message || '');
    const name = String(exception?.name || '');

    // 2. Transient PostgreSQL / Prisma connection errors -> trigger reconnect & return 503 (client auto-retries!)
    const isTransientDb =
      ['P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(code) ||
      name === 'PrismaClientInitializationError' ||
      msg.includes('Server has closed the connection') ||
      msg.includes("Can't reach database server") ||
      msg.includes('Connection pool timeout') ||
      msg.includes('Timed out fetching a new connection') ||
      msg.includes('connection is closed') ||
      msg.includes('ECONNRESET') ||
      msg.includes('ETIMEDOUT');

    if (isTransientDb) {
      this.logger.warn(`[${req?.method} ${req?.url}] Transient DB error (${code || name}): ${msg.slice(0, 180)}`);
      if (this.prisma) {
        this.prisma.safeReconnect().catch(() => {});
      }
      res.setHeader('Retry-After', '2');
      return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        success: false,
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: code || 'DB_RECONNECTING',
        message: 'Database connection is refreshing. Please wait a second...',
      });
    }

    // 3. Known Prisma request errors -> clean 4xx responses instead of 500
    if (code === 'P2002') {
      const target = Array.isArray(exception?.meta?.target)
        ? exception.meta.target.join(', ')
        : String(exception?.meta?.target || 'record');
      return res.status(HttpStatus.CONFLICT).json({
        success: false,
        statusCode: HttpStatus.CONFLICT,
        code,
        message: `A record with this ${target} already exists.`,
      });
    }

    if (code === 'P2025') {
      return res.status(HttpStatus.NOT_FOUND).json({
        success: false,
        statusCode: HttpStatus.NOT_FOUND,
        code,
        message: 'Requested record was not found.',
      });
    }

    if (code === 'P2003') {
      return res.status(HttpStatus.BAD_REQUEST).json({
        success: false,
        statusCode: HttpStatus.BAD_REQUEST,
        code,
        message: 'Referenced record does not exist or cannot be linked.',
      });
    }

    if (code === 'P2000' || code === 'P2006' || code === 'P2011' || code === 'P2012' || name === 'PrismaClientValidationError') {
      this.logger.warn(`[${req?.method} ${req?.url}] Prisma validation error (${code || name}): ${msg.slice(0, 220)}`);
      return res.status(HttpStatus.BAD_REQUEST).json({
        success: false,
        statusCode: HttpStatus.BAD_REQUEST,
        code: code || 'VALIDATION_ERROR',
        message: 'Invalid or incomplete data provided. Please check your input and try again.',
      });
    }

    // 4. Unexpected error — log full detail server-side, return clean readable JSON
    this.logger.error(
      `[${req?.method} ${req?.url}] Unhandled error (${name || 'Error'}): ${msg}`,
      exception?.stack,
    );

    const safeMessage =
      msg && msg.length < 180 && !msg.includes('prisma') && !msg.includes('SELECT ')
        ? msg
        : 'Unable to process request right now. Please try again.';

    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: safeMessage,
    });
  }
}
