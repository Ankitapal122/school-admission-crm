import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CALL_OUTCOMES, CommunicationsService } from './communications.service';
import { WhatsappBotService } from './whatsapp-bot.service';
import { apiEnvelope } from '../../common/utils/crm.utils';

@ApiTags('WhatsApp Bot (Free QR Connect)')
@Controller('whatsapp/bot')
export class WhatsappBotController {
  constructor(private readonly botService: WhatsappBotService) {}

  @Get('status')
  async getBotStatus(
    @Req() req: any,
    @Query('init') init?: string,
    @Query('wait') wait?: string,
    @Query('refresh') refresh?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    if (res) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
    const userId = this.extractUserId(req);
    const shouldInit = init !== 'false';
    const shouldRefresh = refresh === 'true';
    const waitMs =
      wait === 'true'
        ? 6500
        : wait && !Number.isNaN(Number(wait))
          ? Math.min(7000, Math.max(0, Number(wait)))
          : 0;
    const status = await this.botService.getStatusFastForUser(userId, shouldInit, waitMs, shouldRefresh);
    return apiEnvelope(status, 'WhatsApp bot status fetched', status);
  }

  @Post('refresh-qr')
  async refreshQr(@Req() req: any, @Res({ passthrough: true }) res?: Response) {
    if (res) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
    const userId = this.extractUserId(req);
    const status = await this.botService.getStatusFastForUser(userId, true, 6500, true);
    return apiEnvelope(status, 'Fresh WhatsApp QR code generated', status);
  }

  @Post('disconnect')
  async disconnectBot(@Req() req: any) {
    const userId = this.extractUserId(req);
    const res = await this.botService.disconnectForUser(userId);
    return apiEnvelope(res, res.message, res);
  }

  @Post(['send', 'send-direct'])
  async sendDirectBotMessage(@Body() body: any, @Req() req: any) {
    const userId = this.extractUserId(req);
    const res = await this.botService.sendCounsellorMessage(
      userId,
      body.phone || body.toPhone || body.phoneNumber || '',
      body.message || body.text || '',
      body.leadId,
    );
    return apiEnvelope(res, res.message || 'Direct WhatsApp message sent', res);
  }

  private extractUserId(req: any): string {
    if (req?.user?.id) return String(req.user.id);
    if (req?.user?.sub) return String(req.user.sub);
    const auth = String(req?.headers?.authorization || req?.headers?.Authorization || '');
    const tryDecodeJwt = (token: string): string | null => {
      try {
        const parts = token.split('.');
        if (parts.length < 2) return null;
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (payload?.sub || payload?.id) return String(payload.sub || payload.id);
      } catch {
        try {
          const parts = token.split('.');
          const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
          if (payload?.sub || payload?.id) return String(payload.sub || payload.id);
        } catch {}
      }
      return null;
    };
    if (auth.startsWith('Bearer ')) {
      const uid = tryDecodeJwt(auth.slice(7).trim());
      if (uid) return uid;
    }
    const cookies = req?.cookies || {};
    for (const k of ['access_token', 'token', 'jwt', 'crm_token', 'auth_token']) {
      if (cookies[k]) {
        const uid = tryDecodeJwt(String(cookies[k]));
        if (uid) return uid;
      }
    }
    if (req?.query?.userId) return String(req.query.userId);
    if (req?.body?.userId) return String(req.body.userId);
    return 'anonymous_session';
  }

  // Multi-Device / Personal WhatsApp Endpoints for 500+ Managers, Counsellors & Admins
  @Get(['counsellor/status', 'user/status'])
  async getCounsellorStatus(@Req() req: any) {
    const userId = this.extractUserId(req);
    const status = await this.botService.getCounsellorWhatsapp(userId);
    return apiEnvelope(status, 'User WhatsApp status fetched', status);
  }

  @Post(['pair-code', 'counsellor/pair-phone', 'user/pair-phone', 'user/send-otp'])
  async requestCounsellorPairing(@Body() body: any, @Req() req: any) {
    const rawPhone = String(body.phone || body.phoneNumber || '').trim();
    const countryCode = String(body.countryCode || '91').replace(/\D/g, '') || '91';
    const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      throw new BadRequestException('Please enter a valid 10-digit phone number.');
    }

    const userId = this.extractUserId(req);
    const pairingCode = await this.botService.requestPairingCodeForUser(userId, cleanPhone, countryCode);

    const result = {
      phone: cleanPhone,
      countryCode: `+${countryCode}`,
      displayNumber: `+${countryCode} ${cleanPhone.slice(0, 3)} ${cleanPhone.slice(3, 6)} ${cleanPhone.slice(6)}`,
      pairingCode,
      message: `Pairing code generated for +${countryCode} ${cleanPhone}. Enter this code in WhatsApp Linked Devices on your phone.`,
    };
    return apiEnvelope(result, result.message, result);
  }

  @Post(['counsellor/verify-otp', 'user/verify-otp'])
  async verifyCounsellorOtp(@Body() body: any, @Req() req: any) {
    const userId = this.extractUserId(req);
    const rawPhone = String(body.phone || body.phoneNumber || '').trim();
    const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
    const inputOtp = String(body.otp || body.code || '').trim();

    let result: any;
    if (inputOtp) {
      result = await this.botService.verifyWhatsappLoginOtp(userId, cleanPhone, inputOtp);
    } else {
      result = await this.botService.saveCounsellorWhatsapp(userId, {
        phone: cleanPhone,
        method: 'PAIRING_CODE',
        pairingCode: body.pairingCode,
      });
    }

    return apiEnvelope(result, 'WhatsApp connected successfully!', result);
  }

  @Post(['counsellor/disconnect', 'user/disconnect'])
  async disconnectCounsellor(@Req() req: any) {
    const userId = this.extractUserId(req);
    const result = await this.botService.disconnectCounsellorWhatsapp(userId);
    return apiEnvelope(result, result.message, result);
  }

  @Post(['counsellor/send', 'user/send'])
  async sendCounsellorMessage(@Body() body: any, @Req() req: any) {
    const userId = this.extractUserId(req);
    const targetPhone = body.phone || body.toPhone || body.phoneNumber || '';
    const result = await this.botService.sendCounsellorMessage(
      userId,
      targetPhone,
      body.message || body.text || '',
      body.leadId,
    );
    return apiEnvelope(result, result.message, result);
  }

  // Budget-Based School Search & Direct WhatsApp Delivery
  @Get('budget-schools')
  async getBudgetSchools(@Req() req: any) {
    const budget = Number(req.query?.budget) || 400000;
    const schools = await this.botService.getSchoolsByBudget(budget);
    return apiEnvelope(schools, 'Schools matching budget fetched', { schools, count: schools.length });
  }

  @Post('send-budget-schools')
  async sendBudgetSchools(@Body() body: any, @Req() req: any) {
    const userId = this.extractUserId(req);
    const result = await this.botService.sendBudgetSchoolsMessage(userId, {
      parentPhone: body.phone || body.parentPhone || body.toPhone || body.parent_phone,
      budget: Number(body.budget || body.max_budget) || 400000,
      studentName: body.studentName,
      customMessage: body.message,
      leadId: body.leadId,
    });
    return apiEnvelope(result, 'Budget-matched school details sent to parent', result);
  }

  // 7-Stage Automated Admission Flow Endpoints (Stages 1, 5, 7 + Simulation)
  @Post('trigger-welcome/:leadId')
  async triggerWelcomeOutreach(@Param('leadId') leadId: string, @Body() body: any) {
    const res = await this.botService.triggerStage1WelcomeOutreach(leadId, { dryRun: Boolean(body?.dryRun) });
    return apiEnvelope(res, 'Stage 1 welcome outreach processed', res);
  }

  @Post('trigger-fee-options/:leadId')
  async triggerFeeOptions(@Param('leadId') leadId: string, @Body() body: any) {
    const res = await this.botService.triggerStage5PostVisitFeeOptions(leadId, { dryRun: Boolean(body?.dryRun) });
    return apiEnvelope(res, 'Stage 5 post-visit fee options processed', res);
  }

  @Post('confirm-payment/:leadId')
  async confirmPaymentAndAdmit(@Param('leadId') leadId: string, @Body() body: any) {
    const res = await this.botService.triggerStage7PaymentConfirmed(
      leadId,
      body?.amountPaid ? Number(body.amountPaid) : undefined,
      { dryRun: Boolean(body?.dryRun) },
    );
    return apiEnvelope(res, 'Stage 7 admission confirmation processed', res);
  }

  @Post('simulate-message')
  async simulateParentMessage(@Body() body: any) {
    const res = await this.botService.simulateParentMessage(body.phone, body.text || body.message || '');
    return apiEnvelope(res, 'Simulated parent WhatsApp message processed', res);
  }
}

@ApiTags('WhatsApp (Free wa.me)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('whatsapp')
export class WhatsappController {
  constructor(private readonly commService: CommunicationsService) {}

  @Get('templates')
  async getTemplates() {
    const templates = await this.commService.listTemplates();
    return apiEnvelope(templates, undefined, { templates });
  }

  @Roles('SUPER_ADMIN')
  @Post('templates')
  async createTemplate(@Body() body: any, @Req() req: any) {
    const template = await this.commService.createTemplate(body, req.user);
    return apiEnvelope(template, 'WhatsApp template created', { template });
  }

  @Roles('SUPER_ADMIN')
  @Put('templates/:id')
  async updateTemplate(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    const template = await this.commService.updateTemplate(id, body, req.user);
    return apiEnvelope(template, 'WhatsApp template updated', { template });
  }

  @Post('generate-link')
  async generateLink(@Body() body: any, @Req() req: any) {
    const res = await this.commService.generateWhatsappLink(body, req.user);
    return apiEnvelope(res, 'wa.me link generated', res);
  }

  @Post('log')
  async confirmLog(@Body() body: any, @Req() req: any) {
    const res = await this.commService.confirmWhatsappSent(body, req.user);
    return apiEnvelope(res, 'WhatsApp activity confirmed', res);
  }

  @Roles('SUPER_ADMIN', 'SENIOR_MANAGER', 'COUNSELLOR')
  @Get('log')
  async listLogs(
    @Req() req: any,
    @Query('lead_id') leadId?: string,
    @Query('staff_id') staffId?: string,
  ) {
    const logs = await this.commService.getWhatsappLogs(req.user, leadId, staffId);
    return apiEnvelope(logs, undefined, { logs });
  }

  @Roles('SUPER_ADMIN', 'SENIOR_MANAGER', 'COUNSELLOR')
  @Get('chat-records/export-excel')
  async exportParentChatExcel(
    @Req() req: any,
    @Res() res: Response,
    @Query('lead_id') leadId?: string,
    @Query('staff_id') staffId?: string,
  ) {
    const buffer = await this.commService.exportParentChatExcel(req.user, {
      leadId,
      staffId,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Parent_Communication_Key_Points.xlsx"',
    );
    res.send(buffer);
  }

  @Roles('SUPER_ADMIN', 'SENIOR_MANAGER', 'COUNSELLOR')
  @Get('chat-records/:leadId')
  async getLifetimeLeadChat(@Req() req: any, @Param('leadId') leadId: string) {
    const logs = await this.commService.getLifetimeLeadChat(req.user, leadId);
    return apiEnvelope(logs, undefined, { logs });
  }

  @Roles('SUPER_ADMIN')
  @Delete('chat-records/thread')
  async deleteParentChatThread(
    @Req() req: any,
    @Body() body: { leadId?: string; phone?: string; logIds?: string[] },
  ) {
    const res = await this.commService.deleteParentChatThread(req.user, body || {});
    return apiEnvelope(res, `Deleted ${res.deletedCount} chat message(s)`, res);
  }

  @Roles('SUPER_ADMIN')
  @Delete('log/:id')
  async deleteSingleWhatsappLog(@Req() req: any, @Param('id') id: string) {
    const res = await this.commService.deleteSingleWhatsappLog(req.user, id);
    return apiEnvelope(res, 'Message deleted', res);
  }
}

@ApiTags('Click-to-Call (Tel Protocol)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('calls')
export class CallsController {
  constructor(private readonly commService: CommunicationsService) {}

  @Get('outcomes')
  async getOutcomes() {
    return apiEnvelope(CALL_OUTCOMES, undefined, { outcomes: CALL_OUTCOMES });
  }

  @Get('dial-link/:lead_id')
  async dialLink(
    @Param('lead_id') leadId: string,
    @Query('force') force: string,
    @Req() req: any,
  ) {
    const res = await this.commService.getCallDialLink(leadId, req.user, force === 'true');
    return apiEnvelope(res, 'Dial link ready', res);
  }

  @Post('log')
  async logCall(@Body() body: any, @Req() req: any) {
    const log = await this.commService.logCallOutcome(body, req.user);
    return apiEnvelope(log, 'Call outcome logged', { callLog: log });
  }

  @Get('log/:lead_id')
  async getCallLogs(@Param('lead_id') leadId: string, @Req() req: any) {
    const logs = await this.commService.getCallLogsForLead(leadId, req.user);
    return apiEnvelope(logs, undefined, { logs });
  }

  @Roles('SUPER_ADMIN', 'SENIOR_MANAGER', 'COUNSELLOR')
  @Get('todays-call-report')
  async getTodaysCallReport(
    @Req() req: any,
    @Query('manager_id') managerId?: string,
  ) {
    const report = await this.commService.getTodaysCallReport(req.user, managerId);
    return apiEnvelope(report, undefined, report);
  }
}

@ApiTags('Pending Logging Queue')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('pending-logging-queue')
export class PendingQueueController {
  constructor(private readonly commService: CommunicationsService) {}

  @Get()
  async list(@Req() req: any) {
    const items = await this.commService.listPendingQueue(req.user);
    return apiEnvelope(items, undefined, { items });
  }

  @Post(':id/resolve')
  async resolve(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    const res = await this.commService.resolvePendingQueueItem(id, body, req.user);
    return apiEnvelope(res, 'Pending logging item resolved', res);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('communications')
export class CommunicationsLegacyController {
  constructor(private readonly commService: CommunicationsService) {}

  @Post('whatsapp')
  async legacyWhatsapp(@Body() body: any, @Req() req: any) {
    const res = await this.commService.confirmWhatsappSent(body, req.user);
    return apiEnvelope(res, 'WhatsApp message processed', res);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('whatsapp-templates')
export class WhatsappTemplatesAliasController {
  constructor(private readonly commService: CommunicationsService) {}

  @Get()
  async list() {
    const templates = await this.commService.listTemplates();
    return apiEnvelope(templates, undefined, { templates });
  }
}
