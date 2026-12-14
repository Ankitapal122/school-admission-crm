import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  Headers,
  Body,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UnauthorizedException,
  NotFoundException,
  HttpCode,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CallsService } from './calls.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { apiEnvelope } from '../../common/utils/crm.utils';

@Controller('calls')
export class CallRecordingsController {
  constructor(
    private readonly callsService: CallsService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Mobile Call Sync Upload Endpoint (Authenticated via x-api-key header).
   * POST /api/calls/upload-recording
   */
  @Post('upload-recording')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const tmpDir = path.join(os.tmpdir(), 'boardingedu-call-uploads');
          fs.mkdirSync(tmpDir, { recursive: true });
          cb(null, tmpDir);
        },
        filename: (_req, file, cb) => {
          const safeExt = path.extname(file.originalname || '.mp3') || '.mp3';
          cb(null, `raw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`);
        },
      }),
      limits: { fileSize: 50 * 1024 * 1024 }, // up to 50MB raw upload before compression
    }),
  )
  async uploadRecording(
    @UploadedFile() file: Express.Multer.File,
    @Headers('x-api-key') apiKey: string,
    @Headers('x-manager-id') managerIdHeader: string,
    @Body() body: any,
  ) {
    return this.callsService.handleUploadRecording({
      file,
      apiKey,
      managerIdHeader,
      managerPhone: body?.managerPhone,
      phoneNumberField: body?.phoneNumber,
      durationSeconds: body?.durationSeconds ? Number(body.durationSeconds) : 0,
      recordedAt: body?.recordedAt,
    });
  }

  /**
   * Attach a 3rd-party call recording link directly from CRM UI.
   * POST /api/calls/add-link
   */
  @Post('add-link')
  @UseGuards(JwtAuthGuard, RolesGuard)
  async addRecordingLink(@Body() body: any, @Req() req: any) {
    const data = await this.callsService.addRecordingLinkFromCrm(req.user, {
      leadId: body?.leadId || body?.lead_id,
      recordingUrl: body?.recordingUrl || body?.recordingLink || body?.recording_link,
      durationSeconds: body?.durationSeconds ? Number(body.durationSeconds) : 0,
      callLogId: body?.callLogId,
    });
    return apiEnvelope(data, 'Call recording link saved cleanly.', data);
  }

  /**
   * Upload an audio file directly from CRM UI (compresses via ffmpeg & saves).
   * POST /api/calls/upload-crm
   */
  @Post('upload-crm')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const tmpDir = path.join(os.tmpdir(), 'boardingedu-call-uploads');
          fs.mkdirSync(tmpDir, { recursive: true });
          cb(null, tmpDir);
        },
        filename: (_req, file, cb) => {
          const safeExt = path.extname(file.originalname || '.mp3') || '.mp3';
          cb(null, `crm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`);
        },
      }),
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  async uploadRecordingFromCrm(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: any,
    @Req() req: any,
  ) {
    const data = await this.callsService.uploadRecordingFromCrm(req.user, {
      file,
      leadId: body?.leadId || body?.lead_id,
      durationSeconds: body?.durationSeconds ? Number(body.durationSeconds) : 0,
      callLogId: body?.callLogId,
    });
    return apiEnvelope(data, 'Call recording uploaded & compressed cleanly.', data);
  }

  /**
   * Fetch Call Recordings for a Lead (Admin: all; Manager: own + team Counsellors; Counsellor: own only).
   * GET /api/calls/recordings/lead/:leadId
   */
  @Get(['recordings/lead/:leadId', 'lead/:leadId'])
  @UseGuards(JwtAuthGuard, RolesGuard)
  async getLeadRecordings(@Param('leadId') leadId: string, @Req() req: any) {
    const data = await this.callsService.getLeadRecordings(leadId, req.user);
    return apiEnvelope(data, undefined, data);
  }

  /**
   * Fetch Recording Counts grouped by Lead ID (for table badges).
   * GET /api/calls/recordings/counts
   */
  @Get(['recordings/counts', 'counts'])
  @UseGuards(JwtAuthGuard, RolesGuard)
  async getRecordingCounts(@Query('leadIds') leadIdsRaw: string, @Req() req: any) {
    const leadIds = leadIdsRaw
      ? leadIdsRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const data = await this.callsService.getRecordingCounts(req.user, leadIds);
    return apiEnvelope(data, undefined, data);
  }

  /**
   * Protected Audio Streaming Endpoint with HTTP Range Support (seeking/forwarding).
   * Accepts JWT via Authorization Bearer header OR ?token=<jwt> query param for <audio src="...">.
   * GET /api/calls/stream/:id
   */
  @Get('stream/:id')
  async streamRecording(
    @Param('id') id: string,
    @Query('token') queryToken: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // 1. Validate JWT from Bearer header or ?token query param
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const rawToken = bearerToken || (queryToken ? String(queryToken).trim() : '');
    if (!rawToken) {
      throw new UnauthorizedException('Authentication token required to stream call recording.');
    }

    let actor: any;
    try {
      const payload: any = this.jwtService.verify(rawToken, {
        secret: process.env.JWT_SECRET || 'uttarakhand-crm-enterprise-jwt-secret-2026',
      });
      actor = {
        id: payload.sub || payload.id,
        role: payload.role,
        fullName: payload.fullName || payload.name,
      };
    } catch {
      throw new UnauthorizedException('Invalid or expired token.');
    }

    // 2. Verify record existence & RBAC (Admin or owning Manager)
    const rec = await this.callsService.getRecordingForStream(id, actor);

    // If stored externally on Hostinger, redirect directly to external URL
    if (rec.audioUrl && /^https?:\/\//i.test(rec.audioUrl)) {
      return res.redirect(rec.audioUrl);
    }

    if (!rec.filePath || !fs.existsSync(rec.filePath)) {
      throw new NotFoundException('Audio file not found on storage volume.');
    }

    // 3. Stream with HTTP Range header support for smooth seeking/forwarding
    const stat = fs.statSync(rec.filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    res.setHeader('Content-Type', 'audio/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', chunkSize);
      const stream = fs.createReadStream(rec.filePath, { start, end });
      stream.pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', fileSize);
      const stream = fs.createReadStream(rec.filePath);
      stream.pipe(res);
    }
  }
}
