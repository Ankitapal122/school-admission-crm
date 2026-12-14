import {
  Injectable,
  Logger,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizeCanonicalRole } from '../../common/utils/crm.utils';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

@Injectable()
export class CallsService {
  private readonly logger = new Logger(CallsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolve ffmpeg binary path: prefer system ffmpeg on Railway/Linux, fall back to ffmpeg-static.
   */
  private getFfmpegPath(): string {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const staticPath = require('ffmpeg-static');
      if (staticPath && fs.existsSync(staticPath)) {
        return staticPath;
      }
    } catch {}
    return 'ffmpeg';
  }

  /**
   * Normalize any phone string or filename to extract the last 10 Indian mobile digits.
   */
  extractLast10Digits(raw?: string | null): string | null {
    if (!raw) return null;
    // Match 10+ digit sequences (ignoring country code 91 or +91 prefix)
    const digitGroups = String(raw).match(/\d{10,13}/g);
    if (digitGroups && digitGroups.length > 0) {
      // Prefer a group that looks like an Indian mobile number (starts with 6-9 after stripping 91/0)
      for (const grp of digitGroups) {
        const last10 = grp.slice(-10);
        if (/^[6-9]\d{9}$/.test(last10)) {
          return last10;
        }
      }
      return digitGroups[0].slice(-10);
    }
    const allDigits = String(raw).replace(/\D/g, '');
    if (allDigits.length >= 10) {
      return allDigits.slice(-10);
    }
    return null;
  }

  /**
   * Resolve the storage root for Railway Persistent Volume (/data/recordings) or local dev fallback (./uploads/recordings).
   */
  private getStorageBaseDir(): string {
    const customRoot = process.env.RAILWAY_RECORDINGS_DIR;
    if (customRoot) return customRoot;
    const railwayVol = '/data/recordings';
    try {
      if (process.platform !== 'win32' && fs.existsSync('/data')) {
        fs.mkdirSync(railwayVol, { recursive: true });
        return railwayVol;
      }
    } catch {}
    const localFallback = path.resolve(process.cwd(), 'uploads', 'recordings');
    fs.mkdirSync(localFallback, { recursive: true });
    return localFallback;
  }

  /**
   * Compress raw audio file to crystal-clear mono voice AAC (.m4a) at 16kHz / 24kbps (~180 KB/min).
   * Returns { outputPath, durationSeconds, fileSizeKb }.
   */
  private async compressAudioToM4a(
    inputPath: string,
    outputPath: string,
    fallbackDurationSec = 0,
  ): Promise<{ outputPath: string; durationSeconds: number; fileSizeKb: number }> {
    const ffmpegBin = this.getFfmpegPath();
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });

    let durationSeconds = Math.max(0, Math.round(Number(fallbackDurationSec) || 0));

    try {
      const { stderr } = await execFileAsync(
        ffmpegBin,
        [
          '-y',
          '-i',
          inputPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'aac',
          '-b:a',
          '24k',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        { timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
      );

      // Parse Duration: HH:MM:SS.xx from ffmpeg stderr if not provided
      if (durationSeconds === 0 && stderr) {
        const match = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/);
        if (match) {
          durationSeconds =
            parseInt(match[1], 10) * 3600 +
            parseInt(match[2], 10) * 60 +
            Math.round(parseFloat(`${match[3]}.${match[4] || '0'}`));
        }
      }
    } catch (err: any) {
      this.logger.warn(`ffmpeg compression failed (${err?.message}); falling back to direct copy.`);
      fs.copyFileSync(inputPath, outputPath);
    }

    const stat = fs.statSync(outputPath);
    const fileSizeKb = Math.max(1, Math.round(stat.size / 1024));
    return { outputPath, durationSeconds, fileSizeKb };
  }

  private safeUnlink(filePath?: string | null) {
    if (!filePath) return;
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {}
  }

  /**
   * Main ingestion endpoint handler for Android Call Sync Bridge / Auto-Sync App.
   */
  async handleUploadRecording(params: {
    file: Express.Multer.File;
    apiKey?: string;
    managerIdHeader?: string;
    managerPhone?: string;
    phoneNumberField?: string;
    durationSeconds?: number;
    recordedAt?: string;
  }) {
    const expectedKey = process.env.CALL_SYNC_API_KEY || 'boardingedu-call-sync-dev-key';
    if (!params.apiKey || params.apiKey !== expectedKey) {
      this.safeUnlink(params.file?.path);
      throw new UnauthorizedException('Invalid or missing x-api-key header.');
    }
    if (!params.file || !params.file.path) {
      throw new BadRequestException('Audio file field "file" is required.');
    }

    const tempPath = params.file.path;

    try {
      // 1. Extract normalized 10-digit parent mobile number
      const normalizedPhone =
        this.extractLast10Digits(params.phoneNumberField) ||
        this.extractLast10Digits(params.file.originalname);

      if (!normalizedPhone) {
        this.safeUnlink(tempPath);
        return {
          status: 'ignored',
          reason: 'Could not extract 10-digit mobile number from filename or phoneNumber field',
        };
      }

      // 2. Privacy Filter: Match against Lead primary (parentPhone) or alternate (alternateMobile)
      const matchedLead = await this.prisma.lead.findFirst({
        where: {
          deletedAt: null,
          OR: [
            { parentPhone: { endsWith: normalizedPhone } },
            { alternateMobile: { endsWith: normalizedPhone } },
            { parentPhone: { contains: normalizedPhone } },
            { alternateMobile: { contains: normalizedPhone } },
          ],
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          leadNumber: true,
          studentName: true,
          parentName: true,
          assignedManagerId: true,
          assignedCounsellorId: true,
        },
      });

      if (!matchedLead) {
        this.safeUnlink(tempPath);
        return {
          status: 'ignored',
          reason: 'Number not found in CRM leads',
        };
      }

      // 3. Resolve Manager User (from x-manager-id header, managerPhone fallback, or lead's assignedManagerId)
      let resolvedManagerId: string | null = null;
      if (params.managerIdHeader) {
        const mgr = await this.prisma.user.findFirst({
          where: { id: params.managerIdHeader.trim(), deletedAt: null },
          select: { id: true },
        });
        if (mgr) resolvedManagerId = mgr.id;
      }
      if (!resolvedManagerId && params.managerPhone) {
        const mgrPhone10 = this.extractLast10Digits(params.managerPhone);
        if (mgrPhone10) {
          const mgr = await this.prisma.user.findFirst({
            where: {
              deletedAt: null,
              OR: [{ phone: { endsWith: mgrPhone10 } }, { phone: { contains: mgrPhone10 } }],
            },
            select: { id: true },
          });
          if (mgr) resolvedManagerId = mgr.id;
        }
      }
      if (!resolvedManagerId) {
        resolvedManagerId = matchedLead.assignedManagerId || matchedLead.assignedCounsellorId || null;
      }
      if (!resolvedManagerId) {
        const fallbackUser = await this.prisma.user.findFirst({
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        resolvedManagerId = fallbackUser?.id || null;
      }
      if (!resolvedManagerId) {
        this.safeUnlink(tempPath);
        throw new BadRequestException('Could not resolve managerId for this recording.');
      }

      // 4. Compress audio with ffmpeg to mono 16kHz 24kbps .m4a
      const now = params.recordedAt && !Number.isNaN(Date.parse(params.recordedAt))
        ? new Date(params.recordedAt)
        : new Date();
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const baseDir = this.getStorageBaseDir();
      const targetDir = path.join(baseDir, ym);
      fs.mkdirSync(targetDir, { recursive: true });

      const uniqueName = `call_${normalizedPhone}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.m4a`;
      const compressedPath = path.join(targetDir, uniqueName);

      const { durationSeconds, fileSizeKb } = await this.compressAudioToM4a(
        tempPath,
        compressedPath,
        params.durationSeconds || 0,
      );

      // Delete raw uncompressed temp file immediately
      this.safeUnlink(tempPath);

      // 5. Switchable Storage Layer (STORAGE_DRIVER = "railway" | "hostinger")
      const driver = String(process.env.STORAGE_DRIVER || 'railway').trim().toLowerCase();
      let storedFilePath: string | null = compressedPath;
      let externalAudioUrl: string | null = null;

      if (driver === 'hostinger') {
        const uploadUrl = process.env.HOSTINGER_UPLOAD_URL;
        const hostingerKey = process.env.HOSTINGER_API_KEY || expectedKey;
        if (!uploadUrl) {
          this.safeUnlink(compressedPath);
          throw new BadRequestException('STORAGE_DRIVER=hostinger requires HOSTINGER_UPLOAD_URL in .env');
        }
        const fileBuffer = fs.readFileSync(compressedPath);
        const formData = new FormData();
        formData.append('file', new Blob([fileBuffer], { type: 'audio/mp4' }), uniqueName);
        formData.append('month', ym);
        formData.append('phoneNumber', normalizedPhone);

        const resp = await fetch(uploadUrl, {
          method: 'POST',
          headers: { 'x-api-key': hostingerKey },
          body: formData,
        });
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          this.safeUnlink(compressedPath);
          throw new BadRequestException(`Hostinger upload failed (${resp.status}): ${errText}`);
        }
        const json: any = await resp.json().catch(() => ({}));
        if (!json?.url) {
          this.safeUnlink(compressedPath);
          throw new BadRequestException('Hostinger upload did not return a valid audio URL.');
        }
        externalAudioUrl = String(json.url);
        storedFilePath = json.relativePath || null;
        // Remove local compressed file after successful Hostinger upload
        this.safeUnlink(compressedPath);
      }

      // 6. Save CallRecording row in PostgreSQL
      const created = await this.prisma.callRecording.create({
        data: {
          leadId: matchedLead.id,
          managerId: resolvedManagerId,
          phoneNumber: normalizedPhone,
          audioUrl: externalAudioUrl || 'pending',
          filePath: storedFilePath,
          durationSeconds,
          fileSizeKb,
          recordedAt: now,
        },
      });

      // Set protected stream endpoint URL for Railway volume storage
      const finalRecord = externalAudioUrl
        ? created
        : await this.prisma.callRecording.update({
            where: { id: created.id },
            data: { audioUrl: `/api/calls/stream/${created.id}` },
          });

      return {
        status: 'saved',
        leadId: matchedLead.id,
        leadNumber: matchedLead.leadNumber,
        recording: finalRecord,
      };
    } catch (err) {
      this.safeUnlink(tempPath);
      throw err;
    }
  }

  /**
   * Resolve allowed staff user IDs based on RBAC:
   * - SUPER_ADMIN: null (sees all Managers & Counsellors)
   * - SENIOR_MANAGER: self + team counsellors (reporting via managerId or managed team)
   * - COUNSELLOR: strictly [self]
   */
  async getAllowedStaffIds(actor: any): Promise<string[] | null> {
    const role = normalizeCanonicalRole(actor?.role);
    if (role === 'SUPER_ADMIN') return null;
    if (!actor?.id) return [];
    if (role === 'SENIOR_MANAGER') {
      const teamUsers = await this.prisma.user.findMany({
        where: {
          deletedAt: null,
          OR: [
            { id: actor.id },
            { managerId: actor.id },
            { team: { managerId: actor.id } },
          ],
        },
        select: { id: true },
      });
      const ids = Array.from(new Set([actor.id, ...teamUsers.map((u) => u.id)]));
      return ids;
    }
    return [actor.id];
  }

  private async compressAndStoreAudio(
    tempPath: string,
    normalizedPhone: string,
    fallbackDurationSec = 0,
    recordedAt?: Date,
  ) {
    const now = recordedAt || new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const baseDir = this.getStorageBaseDir();
    const targetDir = path.join(baseDir, ym);
    fs.mkdirSync(targetDir, { recursive: true });

    const uniqueName = `call_${normalizedPhone}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.m4a`;
    const compressedPath = path.join(targetDir, uniqueName);

    const { durationSeconds, fileSizeKb } = await this.compressAudioToM4a(
      tempPath,
      compressedPath,
      fallbackDurationSec,
    );

    this.safeUnlink(tempPath);

    const driver = String(process.env.STORAGE_DRIVER || 'railway').trim().toLowerCase();
    let storedFilePath: string | null = compressedPath;
    let externalAudioUrl: string | null = null;

    if (driver === 'hostinger') {
      const uploadUrl = process.env.HOSTINGER_UPLOAD_URL;
      const hostingerKey =
        process.env.HOSTINGER_API_KEY ||
        process.env.CALL_SYNC_API_KEY ||
        'boardingedu-call-sync-dev-key';
      if (!uploadUrl) {
        this.safeUnlink(compressedPath);
        throw new BadRequestException('STORAGE_DRIVER=hostinger requires HOSTINGER_UPLOAD_URL in .env');
      }
      const fileBuffer = fs.readFileSync(compressedPath);
      const formData = new FormData();
      formData.append('file', new Blob([fileBuffer], { type: 'audio/mp4' }), uniqueName);
      formData.append('month', ym);
      formData.append('phoneNumber', normalizedPhone);

      const resp = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'x-api-key': hostingerKey },
        body: formData,
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        this.safeUnlink(compressedPath);
        throw new BadRequestException(`Hostinger upload failed (${resp.status}): ${errText}`);
      }
      const json: any = await resp.json().catch(() => ({}));
      if (!json?.url) {
        this.safeUnlink(compressedPath);
        throw new BadRequestException('Hostinger upload did not return a valid audio URL.');
      }
      externalAudioUrl = String(json.url);
      storedFilePath = json.relativePath || null;
      this.safeUnlink(compressedPath);
    }

    return { storedFilePath, externalAudioUrl, durationSeconds, fileSizeKb, recordedAt: now };
  }

  /**
   * Manually attach a 3rd-party Call Recording Link (e.g., Google Drive / Cloud / Audio URL) from CRM UI.
   */
  async addRecordingLinkFromCrm(
    actor: any,
    params: { leadId: string; recordingUrl: string; durationSeconds?: number; callLogId?: string },
  ) {
    const cleanUrl = String(params.recordingUrl || '').trim();
    if (!cleanUrl || !/^https?:\/\/.+/i.test(cleanUrl)) {
      throw new BadRequestException('Please enter a valid recording URL starting with http:// or https://');
    }
    const lead = await this.prisma.lead.findFirst({
      where: {
        OR: [{ id: params.leadId }, { leadNumber: params.leadId }],
        deletedAt: null,
      },
      select: { id: true, leadNumber: true, parentPhone: true, alternateMobile: true },
    });
    if (!lead) {
      throw new NotFoundException('Lead not found.');
    }
    const phone10 =
      this.extractLast10Digits(lead.parentPhone) ||
      this.extractLast10Digits(lead.alternateMobile) ||
      '0000000000';

    const created = await this.prisma.callRecording.create({
      data: {
        leadId: lead.id,
        managerId: actor.id,
        phoneNumber: phone10,
        audioUrl: cleanUrl,
        filePath: null,
        durationSeconds: Math.max(0, Math.round(Number(params.durationSeconds) || 0)),
        fileSizeKb: 0,
        recordedAt: new Date(),
      },
    });

    if (params.callLogId && !String(params.callLogId).startsWith('rec_')) {
      await this.prisma.callLog
        .updateMany({
          where: { id: params.callLogId, leadId: lead.id },
          data: { recordingLink: cleanUrl },
        })
        .catch(() => {});
    }

    return { status: 'saved', recording: created };
  }

  /**
   * Authenticated upload of an audio file directly from CRM UI (compresses via ffmpeg & saves).
   */
  async uploadRecordingFromCrm(
    actor: any,
    params: { file: Express.Multer.File; leadId: string; durationSeconds?: number; callLogId?: string },
  ) {
    if (!params.file || !params.file.path) {
      throw new BadRequestException('Audio file is required.');
    }
    const tempPath = params.file.path;
    try {
      const lead = await this.prisma.lead.findFirst({
        where: {
          OR: [{ id: params.leadId }, { leadNumber: params.leadId }],
          deletedAt: null,
        },
        select: { id: true, leadNumber: true, parentPhone: true, alternateMobile: true },
      });
      if (!lead) {
        this.safeUnlink(tempPath);
        throw new NotFoundException('Lead not found.');
      }
      const phone10 =
        this.extractLast10Digits(lead.parentPhone) ||
        this.extractLast10Digits(lead.alternateMobile) ||
        this.extractLast10Digits(params.file.originalname) ||
        '0000000000';

      const stored = await this.compressAndStoreAudio(
        tempPath,
        phone10,
        params.durationSeconds || 0,
        new Date(),
      );

      const created = await this.prisma.callRecording.create({
        data: {
          leadId: lead.id,
          managerId: actor.id,
          phoneNumber: phone10,
          audioUrl: stored.externalAudioUrl || 'pending',
          filePath: stored.storedFilePath,
          durationSeconds: stored.durationSeconds,
          fileSizeKb: stored.fileSizeKb,
          recordedAt: stored.recordedAt,
        },
      });

      const finalRecord = stored.externalAudioUrl
        ? created
        : await this.prisma.callRecording.update({
            where: { id: created.id },
            data: { audioUrl: `/api/calls/stream/${created.id}` },
          });

      if (params.callLogId && !String(params.callLogId).startsWith('rec_')) {
        await this.prisma.callLog
          .updateMany({
            where: { id: params.callLogId, leadId: lead.id },
            data: { recordingLink: finalRecord.audioUrl },
          })
          .catch(() => {});
      }

      return { status: 'saved', recording: finalRecord };
    } catch (err) {
      this.safeUnlink(tempPath);
      throw err;
    }
  }

  /**
   * Fetch recordings for a specific Lead:
   * - Admin: sees all Managers & Counsellors
   * - Manager: sees own + team Counsellors
   * - Counsellor: sees ONLY own
   */
  async getLeadRecordings(leadId: string, actor: any) {
    const allowedIds = await this.getAllowedStaffIds(actor);
    const role = normalizeCanonicalRole(actor?.role);

    const where: any = { leadId };
    if (allowedIds !== null) {
      if (role === 'SENIOR_MANAGER') {
        where.OR = [
          { managerId: { in: allowedIds } },
          {
            AND: [
              { lead: { assignedManagerId: actor.id } },
              { manager: { role: { in: ['COUNSELLOR', 'jr_counsellor'] as any } } },
            ],
          },
        ];
      } else {
        where.managerId = { in: allowedIds };
      }
    }

    const recordings = await this.prisma.callRecording.findMany({
      where,
      include: {
        manager: { select: { id: true, fullName: true, role: true } },
      },
      orderBy: { recordedAt: 'desc' },
    });

    return {
      leadId,
      totalCount: recordings.length,
      recordings: recordings.map((r) => ({
        id: r.id,
        leadId: r.leadId,
        managerId: r.managerId,
        managerName: r.manager?.fullName || 'Manager',
        managerRole: r.manager?.role || 'SENIOR_MANAGER',
        phoneNumber: r.phoneNumber,
        audioUrl: r.audioUrl,
        durationSeconds: r.durationSeconds,
        fileSizeKb: r.fileSizeKb,
        recordedAt: r.recordedAt,
        createdAt: r.createdAt,
      })),
    };
  }

  /**
   * Fetch recording counts grouped by leadId (Admin sees all; Manager sees own + team Counsellors; Counsellor sees ONLY own).
   */
  async getRecordingCounts(actor: any, leadIds?: string[]) {
    const allowedIds = await this.getAllowedStaffIds(actor);
    const role = normalizeCanonicalRole(actor?.role);

    const where: any = {};
    if (allowedIds !== null) {
      if (role === 'SENIOR_MANAGER') {
        where.OR = [
          { managerId: { in: allowedIds } },
          {
            AND: [
              { lead: { assignedManagerId: actor.id } },
              { manager: { role: { in: ['COUNSELLOR', 'jr_counsellor'] as any } } },
            ],
          },
        ];
      } else {
        where.managerId = { in: allowedIds };
      }
    }
    if (leadIds && leadIds.length > 0) {
      where.leadId = { in: leadIds };
    }

    const grouped = await this.prisma.callRecording.groupBy({
      by: ['leadId'],
      where,
      _count: { id: true },
    });

    const counts: Record<string, number> = {};
    for (const row of grouped) {
      counts[row.leadId] = row._count.id;
    }
    return { counts };
  }

  /**
   * Resolve a recording for protected streaming (Admin, owning Staff, or owning Manager of Counsellor).
   */
  async getRecordingForStream(recordingId: string, actor: any) {
    const rec = await this.prisma.callRecording.findUnique({
      where: { id: recordingId },
      include: {
        lead: { select: { assignedManagerId: true } },
        manager: { select: { id: true, role: true } },
      },
    });
    if (!rec) {
      throw new NotFoundException('Call recording not found.');
    }

    const allowedIds = await this.getAllowedStaffIds(actor);
    if (allowedIds !== null) {
      const role = normalizeCanonicalRole(actor?.role);
      const isDirectAllowed = allowedIds.includes(rec.managerId);
      const isMyLeadCounsellorCall =
        role === 'SENIOR_MANAGER' &&
        rec.lead?.assignedManagerId === actor.id &&
        String(rec.manager?.role || '').toLowerCase().includes('counsellor');
      if (!isDirectAllowed && !isMyLeadCounsellorCall) {
        throw new ForbiddenException('You do not have permission to listen to this call recording.');
      }
    }

    return rec;
  }

  /**
   * Daily Auto-Cleanup Cron Job (runs every day at 03:00 AM):
   * Deletes recordings older than 60 days whose linked Lead is Dropped / Lost / Not Interested.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupOldDroppedLeadRecordings() {
    const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    const staleRecordings = await this.prisma.callRecording.findMany({
      where: {
        recordedAt: { lt: cutoff },
        lead: {
          status: {
            in: ['closed', 'expired', 'disqualified', 'LOST'] as any,
          },
        },
      },
      select: { id: true, filePath: true, audioUrl: true },
    });

    if (staleRecordings.length === 0) return;

    const driver = String(process.env.STORAGE_DRIVER || 'railway').trim().toLowerCase();
    for (const rec of staleRecordings) {
      if (driver === 'hostinger' && process.env.HOSTINGER_UPLOAD_URL && rec.filePath) {
        try {
          await fetch(`${process.env.HOSTINGER_UPLOAD_URL}?action=delete&file=${encodeURIComponent(rec.filePath)}`, {
            method: 'DELETE',
            headers: {
              'x-api-key': process.env.HOSTINGER_API_KEY || process.env.CALL_SYNC_API_KEY || '',
            },
          });
        } catch {}
      } else if (rec.filePath) {
        this.safeUnlink(rec.filePath);
      }

      await this.prisma.callRecording.delete({ where: { id: rec.id } }).catch(() => {});
    }

    this.logger.log(`Auto-cleanup deleted ${staleRecordings.length} call recordings older than 60 days for dropped leads.`);
  }
}
