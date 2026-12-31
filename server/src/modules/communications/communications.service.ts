import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { normalizeCanonicalRole, normalizeIndianPhone } from '../../common/utils/crm.utils';

export const CALL_OUTCOMES = [
  { key: 'interested', label: 'Interested' },
  { key: 'not_interested', label: 'Not Interested' },
  { key: 'not_picked', label: 'Not Picked' },
  { key: 'wrong_number', label: 'Wrong Number' },
  { key: 'callback_later', label: 'Callback Later' },
  { key: 'busy', label: 'Number Busy' },
  { key: 'switched_off', label: 'Switched Off' },
];

@Injectable()
export class CommunicationsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private async nextSeqCode(seqName: string, prefix: string, pad = 3): Promise<string> {
    const rows: any[] = await this.prisma.$queryRawUnsafe(`SELECT nextval('${seqName}')::bigint AS n`);
    const num = Number(rows[0]?.n || 1);
    return `${prefix}${String(num).padStart(pad, '0')}`;
  }

  private async resolveLead(leadRef: string) {
    const lead = await this.prisma.lead.findFirst({
      where: {
        OR: [{ id: leadRef }, { leadNumber: leadRef }],
        deletedAt: null,
      },
      include: {
        assignedCounsellor: { select: { id: true, fullName: true } },
        shortlists: {
          where: { deletedAt: null },
          include: { school: { select: { name: true, whatsappGroupId: true } } },
          take: 3,
        },
      },
    });
    if (!lead) throw new NotFoundException(`Lead "${leadRef}" not found.`);
    return lead;
  }

  private async enforceLayer3Gate(userId: string, targetLeadId: string, force?: boolean) {
    // Disabled per user request: Staff and counsellors are never blocked from contacting leads
    return;
  }

  private async getWhatsappLimits() {
    const s = await this.prisma.systemSetting.findUnique({ where: { key: 'whatsapp_limits' } });
    const val = (s?.value as any) || {};
    return {
      warningLength: Number(val.warningLength ?? 800),
      maxLength: Number(val.maxLength ?? 2000),
      maxUrlLength: Number(val.maxUrlLength ?? 4000),
    };
  }

  async listTemplates() {
    return this.prisma.whatsappTemplate.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async createTemplate(body: any, actor: any) {
    const templateKey =
      body.templateKey ||
      body.template_key ||
      String(body.name || 'custom')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

    const created = await this.prisma.whatsappTemplate.create({
      data: {
        templateKey,
        name: body.name,
        body: body.body,
        recipientType: body.recipientType || body.recipient_type || 'parent',
        category: body.category || 'general',
        isActive: body.isActive ?? body.is_active ?? true,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'CREATE',
        module: 'whatsapp',
        entity: 'WhatsappTemplate',
        entityId: created.id,
        newValue: created,
      },
    });
    return created;
  }

  async updateTemplate(id: string, body: any, actor: any) {
    const existing = await this.prisma.whatsappTemplate.findFirst({
      where: { OR: [{ id }, { templateKey: id }] },
    });
    if (!existing) throw new NotFoundException('WhatsApp template not found.');

    const updated = await this.prisma.whatsappTemplate.update({
      where: { id: existing.id },
      data: {
        name: body.name ?? existing.name,
        body: body.body ?? existing.body,
        recipientType: body.recipientType ?? body.recipient_type ?? existing.recipientType,
        category: body.category ?? existing.category,
        isActive: body.isActive ?? body.is_active ?? existing.isActive,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'UPDATE',
        module: 'whatsapp',
        entity: 'WhatsappTemplate',
        entityId: existing.id,
        oldValue: existing,
        newValue: updated,
      },
    });
    return updated;
  }

  private interpolateTemplate(text: string, vars: Record<string, string>) {
    let out = text;
    for (const [k, v] of Object.entries(vars)) {
      out = out.replace(new RegExp(`\\{${k}\\}`, 'gi'), v);
    }
    return out;
  }

  private async validateSchoolsBoardMatch(lead: any, rawSchoolIds: any) {
    if (!lead || !Array.isArray(rawSchoolIds) || rawSchoolIds.length === 0) return;
    const ids = rawSchoolIds.map((x) => String(x || '').trim()).filter(Boolean);
    if (ids.length === 0) return;
    const leadBoardTokens = String(lead.preferredBoard || '')
      .split(/[,/&+]/)
      .map((b) => b.trim().toLowerCase())
      .filter((b) => b && !['any', 'all', 'open'].includes(b));
    if (leadBoardTokens.length === 0) return;

    const matchedSchools = await this.prisma.school.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, name: true, board: true, details: true },
    });
    for (const sc of matchedSchools) {
      const primaryBoardStr = String(sc.board || '').trim();
      const sBoards = (
        primaryBoardStr
          ? primaryBoardStr.split(/[,/&+]/)
          : Array.isArray((sc.details as any)?.boards)
            ? (sc.details as any).boards
            : []
      )
        .map((b: any) => String(b || '').trim().toLowerCase())
        .filter(Boolean);
      const ok =
        sBoards.length > 0 &&
        leadBoardTokens.some((lb) =>
          sBoards.some((sb: string) => {
            if (sb === lb) return true;
            if ((lb.includes('igcse') || lb.includes('cambridge')) && (sb.includes('igcse') || sb.includes('cambridge'))) return true;
            if (lb === 'icse' && (sb === 'icse' || sb === 'isc')) return true;
            if (lb.includes('state') && sb.includes('state')) return true;
            if (lb === 'ib' && (sb === 'ib' || sb === 'ibdp')) return true;
            return false;
          }),
        );
      if (!ok) {
        throw new BadRequestException(
          `Board mismatch: Update the lead form with ${sc.board || 'this board'} before sending ${sc.name}.`,
        );
      }
    }
  }

  async generateWhatsappLink(body: any, actor: any) {
    const leadRef = body.lead_id || body.leadId;
    if (!leadRef) throw new BadRequestException('lead_id is required.');

    const lead = await this.resolveLead(leadRef);
    await this.validateSchoolsBoardMatch(lead, body.schoolIds || body.school_ids);
    await this.enforceLayer3Gate(actor.id, lead.id, Boolean(body.force));

    const recipientType = body.recipient_type || body.recipientType || 'parent';
    const templateKey = body.template_id || body.templateId || body.templateKey;
    let schoolName = body.school_name || body.schoolName || '';
    let recipientGroupId = body.recipient_group_id || body.recipientGroupId || null;

    if (!schoolName && lead.shortlists?.length > 0) {
      schoolName = lead.shortlists.map((s: any) => s.school?.name).filter(Boolean).join(', ');
      if (!recipientGroupId) {
        recipientGroupId = lead.shortlists[0]?.school?.whatsappGroupId || null;
      }
    }
    if (!schoolName) schoolName = 'our partner boarding schools';

    let messageBody = String(body.message || body.customMessage || '').trim();
    let matchedTemplateKey: string | null = null;
    if (templateKey) {
      const tpl = await this.prisma.whatsappTemplate.findFirst({
        where: { OR: [{ id: templateKey }, { templateKey }], isActive: true },
      });
      if (tpl) {
        matchedTemplateKey = tpl.templateKey;
        const vars: Record<string, string> = {
          parent_name: lead.parentName || lead.fatherName || 'Parent',
          parentName: lead.parentName || lead.fatherName || 'Parent',
          student_name: lead.studentName,
          studentName: lead.studentName,
          school_name: schoolName,
          schoolName: schoolName,
          class_grade: String(lead.classGrade || lead.applyingForGrade || ''),
          classGrade: String(lead.classGrade || lead.applyingForGrade || ''),
          lead_id: lead.leadNumber,
          leadNumber: lead.leadNumber,
          counsellor_name: actor.fullName || 'BoardingEdu Counsellor',
          academic_year: lead.academicYear || lead.admissionSession || '2026-27',
          mobile: lead.whatsappNumber || lead.parentPhone,
        };
        if (!messageBody) {
          messageBody = this.interpolateTemplate(tpl.body, vars);
        }
        await this.prisma.whatsappTemplate.update({
          where: { id: tpl.id },
          data: { usageCount: { increment: 1 } },
        });
      }
    }

    if (!messageBody) {
      messageBody = `Hello ${lead.parentName || 'Parent'}! Reaching out from BoardingEdu regarding ${lead.studentName}'s admission inquiry (${lead.leadNumber}).`;
    }

    const limits = await this.getWhatsappLimits();
    if (messageBody.length > limits.maxLength) {
      throw new BadRequestException({
        success: false,
        message: `WhatsApp message exceeds hard limit of ${limits.maxLength} characters (got ${messageBody.length}).`,
        error: { code: 'WA_LENGTH_EXCEEDED', max: limits.maxLength, length: messageBody.length },
      });
    }

    const normalizedMobile = normalizeIndianPhone(
      body.recipient_mobile || body.recipientMobile || lead.whatsappNumber || lead.parentPhone,
      recipientType === 'parent',
    );
    const digitsOnly = (normalizedMobile || '').replace(/\D/g, '');
    const encoded = encodeURIComponent(messageBody);
    const whatsappUrl =
      recipientType === 'school_group' && recipientGroupId && !digitsOnly
        ? `https://wa.me/?text=${encoded}`
        : `https://wa.me/${digitsOnly}?text=${encoded}`;

    if (whatsappUrl.length >= limits.maxUrlLength) {
      throw new BadRequestException({
        success: false,
        message: `Generated wa.me URL must stay under ${limits.maxUrlLength} characters (got ${whatsappUrl.length}).`,
        error: { code: 'WA_URL_TOO_LONG', urlLength: whatsappUrl.length },
      });
    }

    const logId = await this.nextSeqCode('seq_wa_log_id', 'LG', 3);
    const waLog = await this.prisma.whatsappLog.create({
      data: {
        logId,
        leadId: lead.id,
        direction: 'outbound',
        templateId: matchedTemplateKey,
        recipientType,
        recipientMobile: normalizedMobile,
        recipientGroupId,
        sentBy: actor.id,
        messageBody,
        status: 'pending',
      },
    });

    const pendingItem = await this.prisma.pendingLoggingQueue.create({
      data: {
        userId: actor.id,
        leadId: lead.id,
        actionType: 'whatsapp_sent',
        referenceLogId: waLog.id,
        status: 'pending',
        ageBucket: 'under_1h',
      },
    });

    const lengthWarning = messageBody.length > limits.warningLength;
    return {
      whatsapp_url: whatsappUrl,
      whatsappUrl,
      waUrl: whatsappUrl,
      url: whatsappUrl,
      message_body: messageBody,
      message_body_length: messageBody.length,
      url_length: whatsappUrl.length,
      length_warning: lengthWarning,
      length_error: false,
      log_id: waLog.logId,
      logUuid: waLog.id,
      pending_queue_id: pendingItem.id,
    };
  }

  async confirmWhatsappSent(body: any, actor: any) {
    const leadRef = body.lead_id || body.leadId;
    const recipientMobile = body.recipient_mobile || body.recipientMobile;
    const templateKey = body.template_id || body.templateId;
    const notes = body.notes || null;

    if (body.message && body.message.length > 2000) {
      throw new BadRequestException('WhatsApp message exceeds 2000 characters limit.');
    }

    let lead = leadRef ? await this.resolveLead(leadRef) : null;
    if (lead) {
      await this.validateSchoolsBoardMatch(lead, body.schoolIds || body.school_ids);
    }
    if (!lead && recipientMobile) {
      const norm = normalizeIndianPhone(recipientMobile, false);
      if (norm) {
        lead = await this.prisma.lead.findFirst({
          where: { parentPhone: norm, deletedAt: null },
          include: {
            assignedCounsellor: { select: { id: true, fullName: true } },
            shortlists: { where: { deletedAt: null }, include: { school: { select: { name: true, whatsappGroupId: true } } } },
          },
        });
      }
    }

    const logUuid = body.log_uuid || body.logUuid || body.logId;
    let waLog = logUuid
      ? await this.prisma.whatsappLog.findFirst({
          where: { OR: [{ id: logUuid }, { logId: logUuid }] },
        })
      : null;

    if (!waLog && lead) {
      waLog = await this.prisma.whatsappLog.findFirst({
        where: { leadId: lead.id, sentBy: actor.id, status: 'pending' },
        orderBy: { sentAt: 'desc' },
      });
    }

    const now = new Date();
    if (waLog) {
      waLog = await this.prisma.whatsappLog.update({
        where: { id: waLog.id },
        data: { status: 'confirmed', confirmedAt: now, notes: notes ?? waLog.notes },
      });
    } else if (lead) {
      const logId = await this.nextSeqCode('seq_wa_log_id', 'LG', 3);
      waLog = await this.prisma.whatsappLog.create({
        data: {
          logId,
          leadId: lead.id,
          direction: 'outbound',
          templateId: templateKey || null,
          recipientType: body.recipient_type || 'parent',
          recipientMobile: normalizeIndianPhone(recipientMobile || lead.parentPhone, false),
          sentBy: actor.id,
          messageBody: body.message || notes || 'Confirmed sent',
          notes,
          status: 'confirmed',
          confirmedAt: now,
        },
      });
    } else {
      // Legacy communication endpoint fallback when no lead exists
      const norm = normalizeIndianPhone(recipientMobile, false) || recipientMobile;
      const comm = await this.prisma.communicationLog.create({
        data: {
          channel: 'WHATSAPP',
          recipient: String(norm || ''),
          recipientName: body.recipientName || 'Parent',
          templateName: templateKey || null,
          content: body.message || notes || '',
          senderName: actor.fullName,
          status: 'SENT',
        },
      });
      return { confirmed: true, communication: comm };
    }

    if (lead) {
      await this.prisma.lead.update({
        where: { id: lead.id },
        data: {
          waSentCount: { increment: 1 },
          lastWaAt: now,
          ...(lead.status === 'new' || lead.status === 'NEW_LEAD' ? { status: 'contacted' } : {}),
        },
      });

      await this.prisma.pendingLoggingQueue.updateMany({
        where: {
          leadId: lead.id,
          actionType: 'whatsapp_sent',
          status: { in: ['pending', 'escalated'] },
          ...(normalizeCanonicalRole(actor.role) === 'COUNSELLOR' ? { userId: actor.id } : {}),
        },
        data: { status: 'resolved', resolvedAt: now },
      });
    }

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'CREATE',
        module: 'whatsapp',
        entity: 'WhatsappLog',
        entityId: waLog.id,
        newValue: { logId: waLog.logId, leadId: lead?.id, status: 'confirmed' },
      },
    });

    return { confirmed: true, log: waLog };
  }

  async getWhatsappLogs(actor: any, leadRef?: string, staffId?: string) {
    const canon = normalizeCanonicalRole(actor.role);
    const isAdminOrManager = canon === 'SUPER_ADMIN' || canon === 'SENIOR_MANAGER';
    const where: any = {};
    if (leadRef) {
      const lead = await this.resolveLead(leadRef);
      where.leadId = lead.id;
    } else if (!isAdminOrManager) {
      // Counsellors view WhatsApp messages for their own submitted/assigned leads & sent messages
      where.OR = [
        { sentBy: actor.id },
        { lead: { assignedCounsellorId: actor.id } },
        { lead: { createdById: actor.id } },
      ];
    }

    if (isAdminOrManager && staffId && staffId !== 'ALL') {
      where.OR = [
        { sentBy: staffId },
        { lead: { assignedManagerId: staffId } },
        { lead: { assignedCounsellorId: staffId } },
      ];
    }

    return this.prisma.whatsappLog.findMany({
      where,
      include: {
        lead: {
          select: {
            id: true,
            leadNumber: true,
            studentName: true,
            parentName: true,
            parentPhone: true,
            classGrade: true,
            applyingForGrade: true,
            preferredBoard: true,
            annualBudget: true,
            preferredLocation: true,
            city: true,
            nextFollowUpDate: true,
            parentRequirements: true,
            notes: true,
            assignedManager: { select: { id: true, fullName: true, role: true, email: true } },
            assignedCounsellor: { select: { id: true, fullName: true, role: true, email: true } },
            shortlists: {
              include: { school: { select: { name: true, city: true } } },
              take: 10,
            },
          },
        },
        sender: { select: { id: true, fullName: true, role: true, email: true } },
      },
      orderBy: { sentAt: leadRef ? 'asc' : 'desc' },
      ...(leadRef ? {} : { take: 5000 }),
    });
  }

  /**
   * Returns 100% unlimited lifetime WhatsApp chat history for a Lead / Parent (Day 1 to Future — Full Year+).
   * Admin-only. Matches by leadId AND parent's phone number so no historical message is ever missed.
   */
  async getLifetimeLeadChat(actor: any, leadRef: string) {
    const canon = normalizeCanonicalRole(actor.role);
    const lead = await this.resolveLead(leadRef);
    if (canon !== 'SUPER_ADMIN' && canon !== 'SENIOR_MANAGER') {
      const isOwnLead =
        (lead as any).assignedCounsellorId === actor.id ||
        (lead as any).createdById === actor.id;
      if (!isOwnLead) {
        throw new ForbiddenException('Counsellors can only view WhatsApp chat records for their own leads.');
      }
    }
    const cleanPhone = String(lead.parentPhone || lead.whatsappNumber || '')
      .replace(/\D/g, '')
      .slice(-10);

    const where: any = cleanPhone.length === 10
      ? {
          OR: [
            { leadId: lead.id },
            { recipientMobile: { contains: cleanPhone } },
          ],
        }
      : { leadId: lead.id };

    return this.prisma.whatsappLog.findMany({
      where,
      include: {
        lead: {
          select: {
            id: true,
            leadNumber: true,
            studentName: true,
            parentName: true,
            parentPhone: true,
            classGrade: true,
            applyingForGrade: true,
            preferredBoard: true,
            annualBudget: true,
            preferredLocation: true,
            city: true,
            nextFollowUpDate: true,
            parentRequirements: true,
            notes: true,
            assignedManager: { select: { id: true, fullName: true, role: true, email: true } },
            assignedCounsellor: { select: { id: true, fullName: true, role: true, email: true } },
            shortlists: {
              include: { school: { select: { name: true, city: true } } },
              take: 10,
            },
          },
        },
        sender: { select: { id: true, fullName: true, role: true, email: true } },
      },
      orderBy: { sentAt: 'asc' },
    });
  }

  async deleteParentChatThread(
    actor: any,
    payload: { leadId?: string; phone?: string; logIds?: string[] },
  ) {
    const canon = normalizeCanonicalRole(actor.role);
    if (canon !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only Admin has authority to delete parent communication chats.');
    }

    const leadId = String(payload?.leadId || '').trim();
    const cleanPhone = String(payload?.phone || '').replace(/\D/g, '').slice(-10);
    const logIds = Array.isArray(payload?.logIds)
      ? payload.logIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

    const orClauses: any[] = [];
    if (leadId) orClauses.push({ leadId });
    if (cleanPhone.length === 10) {
      orClauses.push({ recipientMobile: { contains: cleanPhone } });
    }
    if (logIds.length > 0) {
      orClauses.push({ id: { in: logIds } });
    }

    if (orClauses.length === 0) {
      throw new BadRequestException('Provide leadId, phone, or logIds to delete chat.');
    }

    const deleted = await this.prisma.whatsappLog.deleteMany({
      where: orClauses.length === 1 ? orClauses[0] : { OR: orClauses },
    });

    await this.prisma.auditLog
      .create({
        data: {
          userId: actor.id,
          userName: actor.fullName || 'User',
          userRole: canon,
          action: 'DELETE',
          module: 'communications',
          entity: 'WhatsappLog',
          entityId: leadId || cleanPhone || logIds[0] || 'thread',
          newValue: {
            leadId: leadId || null,
            phone: cleanPhone || null,
            deletedCount: deleted.count,
          },
        },
      })
      .catch(() => {});

    return { deletedCount: deleted.count };
  }

  async deleteSingleWhatsappLog(actor: any, logId: string) {
    const canon = normalizeCanonicalRole(actor.role);
    if (canon !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Only Admin has authority to delete communication messages.');
    }

    const existing = await this.prisma.whatsappLog.findUnique({ where: { id: logId } });
    if (!existing) throw new NotFoundException('Chat message not found.');

    await this.prisma.whatsappLog.delete({ where: { id: logId } });

    await this.prisma.auditLog
      .create({
        data: {
          userId: actor.id,
          userName: actor.fullName || 'User',
          userRole: canon,
          action: 'DELETE',
          module: 'communications',
          entity: 'WhatsappLog',
          entityId: logId,
          newValue: {
            leadId: existing.leadId,
            recipientMobile: existing.recipientMobile,
          },
        },
      })
      .catch(() => {});

    return { deleted: true, id: logId };
  }

  async exportParentChatExcel(
    actor: any,
    opts?: { leadId?: string; staffId?: string },
  ): Promise<Buffer> {
    const canon = normalizeCanonicalRole(actor.role);
    if (canon !== 'SUPER_ADMIN' && canon !== 'SENIOR_MANAGER') {
      throw new ForbiddenException('Only Admin and Manager can export Parent Communication chat records.');
    }

    const logs = await this.getWhatsappLogs(actor, opts?.leadId, opts?.staffId);

    // Group logs by Lead / Phone
    const threadMap = new Map<string, any>();
    for (const lg of logs as any[]) {
      const key = lg.leadId || lg.recipientMobile || lg.id;
      if (!threadMap.has(key)) {
        threadMap.set(key, {
          lead: lg.lead,
          phone: lg.recipientMobile || lg.lead?.parentPhone || '',
          messages: [],
          staffNames: new Set<string>(),
          inboundCount: 0,
          outboundCount: 0,
          lastSentAt: lg.sentAt || lg.createdAt,
        });
      }
      const th = threadMap.get(key)!;
      th.messages.push(lg);
      if (lg.direction === 'inbound') th.inboundCount += 1;
      else th.outboundCount += 1;
      if (lg.sender?.fullName) {
        th.staffNames.add(`${lg.sender.fullName} (${normalizeCanonicalRole(lg.sender.role)})`);
      }
      if (lg.lead?.assignedManager?.fullName) {
        th.staffNames.add(`${lg.lead.assignedManager.fullName} (MANAGER)`);
      }
      if (lg.lead?.assignedCounsellor?.fullName) {
        th.staffNames.add(`${lg.lead.assignedCounsellor.fullName} (COUNSELLOR)`);
      }
    }

    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'BoardingEdu CRM';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Parent Chat Key Points');
    sheet.columns = [
      { header: 'Lead ID', key: 'leadNumber', width: 14 },
      { header: 'Student Name', key: 'studentName', width: 22 },
      { header: 'Parent Name', key: 'parentName', width: 22 },
      { header: 'Phone', key: 'phone', width: 18 },
      { header: 'Handled By (Staff / Manager)', key: 'staff', width: 28 },
      { header: 'Class / Board', key: 'classBoard', width: 20 },
      { header: 'Budget Range', key: 'budget', width: 20 },
      { header: 'Preferred Schools', key: 'schools', width: 32 },
      { header: 'Key Requirements', key: 'requirements', width: 38 },
      { header: 'Next Follow-up', key: 'nextFollowUp', width: 20 },
      { header: 'Total Msgs', key: 'totalMsgs', width: 12 },
      { header: 'Parent Replies', key: 'parentReplies', width: 14 },
      { header: 'Last Interaction', key: 'lastInteraction', width: 22 },
    ];

    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };

    for (const th of Array.from(threadMap.values())) {
      const lead = th.lead || {};
      const allText = th.messages.map((m: any) => String(m.messageBody || '')).join('\n');
      const parentRepliesText = th.messages
        .filter((m: any) => m.direction === 'inbound')
        .map((m: any) => String(m.messageBody || '').trim())
        .filter(Boolean);

      const budgetMatch = allText.match(/(?:₹\s*\d[\d.,]*\s*(?:L|Lakh|Lakhs)?(?:\s*[-–to]+\s*₹?\s*\d[\d.,]*\s*(?:L|Lakh|Lakhs)?)?|\d+(?:\.\d+)?\s*(?:-|to)\s*\d+(?:\.\d+)?\s*(?:lakh|lakhs|L))/i);
      const budgetRange = lead.annualBudget || (budgetMatch ? budgetMatch[0] : 'Not specified');

      const shortlistedNames = (lead.shortlists || [])
        .map((s: any) => s.school?.name)
        .filter(Boolean);
      const preferredSchools =
        shortlistedNames.length > 0
          ? shortlistedNames.join(', ')
          : lead.preferredLocation || lead.city || 'Not shortlisted yet';

      const grade = lead.applyingForGrade || lead.classGrade || '';
      const board = lead.preferredBoard || '';
      const classBoard = [grade ? `Class ${String(grade).replace(/^class\s*/i, '')}` : '', board]
        .filter(Boolean)
        .join(' • ') || 'N/A';

      const keyReqs =
        parentRepliesText.length > 0
          ? parentRepliesText.slice(0, 3).join(' | ').slice(0, 220)
          : lead.parentRequirements || lead.notes || 'Standard boarding admission enquiry';

      const nextFollowUp = lead.nextFollowUpDate
        ? new Date(lead.nextFollowUpDate).toLocaleDateString('en-IN')
        : 'Pending Schedule';

      const lastInteraction = th.lastSentAt
        ? new Date(th.lastSentAt).toLocaleString('en-IN')
        : 'N/A';

      sheet.addRow({
        leadNumber: lead.leadNumber || 'N/A',
        studentName: lead.studentName || 'N/A',
        parentName: lead.parentName || 'Parent',
        phone: th.phone || 'N/A',
        staff: Array.from(th.staffNames).join(', ') || 'Admin / Bot',
        classBoard,
        budget: budgetRange,
        schools: preferredSchools,
        requirements: keyReqs,
        nextFollowUp,
        totalMsgs: th.messages.length,
        parentReplies: th.inboundCount,
        lastInteraction,
      });
    }

    const buf = await workbook.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  async getCallDialLink(leadRef: string, actor: any, force = false) {
    const lead = await this.resolveLead(leadRef);
    await this.enforceLayer3Gate(actor.id, lead.id, force);

    const mobile = normalizeIndianPhone(lead.parentPhone, true)!;
    const logId = await this.nextSeqCode('seq_call_log_id', 'CL', 3);

    const callLog = await this.prisma.callLog.create({
      data: {
        logId,
        leadId: lead.id,
        direction: 'outbound',
        outcome: 'not_picked',
        recipientMobile: mobile,
        calledBy: actor.id,
        status: 'pending',
      },
    });

    const pendingItem = await this.prisma.pendingLoggingQueue.create({
      data: {
        userId: actor.id,
        leadId: lead.id,
        actionType: 'call_made',
        referenceLogId: callLog.id,
        status: 'pending',
        ageBucket: 'under_1h',
      },
    });

    return {
      tel_link: `tel:${mobile}`,
      telLink: `tel:${mobile}`,
      mobile,
      parent_name: lead.parentName,
      student_name: lead.studentName,
      lead_id: lead.leadNumber,
      log_id: callLog.logId,
      logUuid: callLog.id,
      pending_queue_id: pendingItem.id,
    };
  }

  async logCallOutcome(body: any, actor: any) {
    const leadRef = body.lead_id || body.leadId;
    if (!leadRef) throw new BadRequestException('lead_id is required.');
    const lead = await this.resolveLead(leadRef);

    const outcomeMap: Record<string, string> = {
      'interested': 'interested',
      'connected - interested': 'interested',
      'not_interested': 'not_interested',
      'not interested': 'not_interested',
      'not_picked': 'not_picked',
      'not picked': 'not_picked',
      'ringing / no answer': 'not_picked',
      'ringing': 'not_picked',
      'wrong_number': 'wrong_number',
      'wrong number': 'wrong_number',
      'callback_later': 'callback_later',
      'callback later': 'callback_later',
      'connected - needs callback': 'callback_later',
      'connected - needs callback (move to today\'s follow-up)': 'callback_later',
      'connected - parent busy / not free today': 'callback_later',
      'connected - parent busy / not free today (move to today\'s follow-up)': 'callback_later',
      'parent busy / not free today': 'callback_later',
      'not spoken - call later (move to lead follow-up)': 'callback_later',
      'not spoken / call later (move to lead follow-up)': 'callback_later',
      'not spoken - call later': 'callback_later',
      'call later': 'callback_later',
      'busy': 'busy',
      'call busy': 'busy',
      'switched_off': 'switched_off',
      'switched off / not reachable': 'switched_off',
      'switched off': 'switched_off',
    };

    const validOutcomes = new Set(CALL_OUTCOMES.map((o) => o.key));
    const rawOutcome = String(body.outcome || 'interested').toLowerCase().trim();
    const outcome = outcomeMap[rawOutcome] || (validOutcomes.has(rawOutcome) ? rawOutcome : String(body.outcome || 'interested').trim());

    const durationSec = Number(body.duration_seconds ?? body.durationSeconds ?? 0);
    const enforceMinCall = body.enforce_min_duration !== false && body.enforceMinDuration !== false;
    if (enforceMinCall && durationSec > 0 && durationSec < 30) {
      throw new BadRequestException(
        `Call duration was only ${durationSec}s. Minimum 30 seconds talk time is required to submit a Call Outcome. Lead stays in Fresher Lead.`,
      );
    }

    const mobile =
      normalizeIndianPhone(body.mobile || lead.parentPhone, false) || lead.parentPhone;
    const now = new Date();
    const pendingLog = await this.prisma.callLog.findFirst({
      where: {
        OR: [
          ...(body.log_uuid || body.logUuid ? [{ id: body.log_uuid || body.logUuid }] : []),
          { leadId: lead.id, calledBy: actor.id, status: 'pending' },
        ],
      },
      orderBy: { calledAt: 'desc' },
    });

    let saved: any;
    if (pendingLog) {
      saved = await this.prisma.callLog.update({
        where: { id: pendingLog.id },
        data: {
          direction: body.direction || 'outbound',
          outcome,
          recipientMobile: mobile,
          durationSeconds: Number(body.duration_seconds ?? body.durationSeconds ?? 0),
          recordingLink: body.recording_link ?? body.recordingLink ?? null,
          recordingConsent: Boolean(body.recording_consent ?? body.recordingConsent),
          notes: body.notes || null,
          status: 'confirmed',
          confirmedAt: now,
        },
      });
    } else {
      const logId = await this.nextSeqCode('seq_call_log_id', 'CL', 3);
      saved = await this.prisma.callLog.create({
        data: {
          logId,
          leadId: lead.id,
          direction: body.direction || 'outbound',
          outcome,
          recipientMobile: mobile,
          calledBy: actor.id,
          durationSeconds: Number(body.duration_seconds ?? body.durationSeconds ?? 0),
          recordingLink: body.recording_link ?? body.recordingLink ?? null,
          recordingConsent: Boolean(body.recording_consent ?? body.recordingConsent),
          notes: body.notes || null,
          status: 'confirmed',
          confirmedAt: now,
        },
      });
    }

    // If a manual recording link was pasted during Call Feedback, also index it in CallRecording
    const recLink = String(body.recording_link ?? body.recordingLink ?? '').trim();
    if (recLink && /^https?:\/\/.+/i.test(recLink)) {
      const phone10 = String(mobile || '').replace(/\D/g, '').slice(-10) || '0000000000';
      await this.prisma.callRecording
        .create({
          data: {
            leadId: lead.id,
            managerId: actor.id,
            phoneNumber: phone10,
            audioUrl: recLink,
            filePath: null,
            durationSeconds: Math.max(0, Math.round(durationSec)),
            fileSizeKb: 0,
            recordedAt: now,
          },
        })
        .catch(() => {});
    }

    const isGenuine =
      body.is_genuine !== undefined
        ? Boolean(body.is_genuine)
        : body.isGenuine !== undefined
          ? Boolean(body.isGenuine)
          : true;
    const parentRequirements =
      body.parent_requirements || body.parentRequirements || null;
    const preferredLocation =
      body.preferred_location || body.preferredLocation || null;
    const updatedCity = String(body.city || '').trim() || null;
    const updatedState = String(body.state || '').trim() || null;
    const preferredBoard = String(
      body.preferredBoard || body.preferred_board || body.board || '',
    ).trim() || null;
    const budgetMin =
      body.budget_min !== undefined && body.budget_min !== null
        ? Number(body.budget_min)
        : body.budgetMin !== undefined && body.budgetMin !== null
          ? Number(body.budgetMin)
          : null;
    const budgetMax =
      body.budget_max !== undefined && body.budget_max !== null
        ? Number(body.budget_max)
        : body.budgetMax !== undefined && body.budgetMax !== null
          ? Number(body.budgetMax)
          : null;
    const annualBudgetLabel = String(body.annualBudget || body.budget_range || '').trim() || null;
    const parentWhom = body.parentWhom || body.parent_whom || 'Father';
    const parentName = body.parentName || body.parent_name || lead.parentName || lead.fatherName || lead.motherName || 'Parent';

    const rawNextFollowUp =
      body.nextFollowUpDate || body.next_follow_up_at || body.nextFollowUpAt;
    const outcomeLower = String(outcome || '').toLowerCase();
    const isUnansweredOutcome =
      outcomeLower === 'not_picked' ||
      outcomeLower === 'no_answer' ||
      outcomeLower === 'switched_off' ||
      outcomeLower === 'busy' ||
      outcomeLower === 'not_reachable' ||
      outcomeLower === 'missed' ||
      outcomeLower.includes('not_picked') ||
      outcomeLower.includes('not picked') ||
      outcomeLower.includes('no_answer') ||
      outcomeLower.includes('switched_off') ||
      outcomeLower.includes('busy');
    const isFreshLeadStatus =
      lead.status === 'new' || String(lead.status || '').toUpperCase() === 'NEW_LEAD';
    // Keep unanswered / short (<30s) callback-saved calls in Fresh Lead (Today -> Yesterday -> Old Lead) until actually spoken!
    const keepAsFreshLead =
      isFreshLeadStatus && (isUnansweredOutcome || (durationSec < 30 && outcomeLower === 'callback_later'));

    const isFollowUpOutcome =
      outcomeLower === 'callback_later' ||
      outcomeLower === 'busy' ||
      Boolean(rawNextFollowUp);
    const shouldClearFollowUp = Boolean(body.clearFollowUp || body.clear_follow_up) && !isFollowUpOutcome;
    const parsedFollowUp = rawNextFollowUp ? new Date(rawNextFollowUp) : null;
    const nextFollowUpDate =
      parsedFollowUp && !Number.isNaN(parsedFollowUp.getTime())
        ? parsedFollowUp
        : isFollowUpOutcome
          ? now
          : undefined;

    await this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        callAttempts: { increment: 1 },
        lastCallOutcome: outcome,
        isGenuine,
        ...(body.parentName ? { parentName: String(body.parentName) } : {}),
        ...(parentRequirements ? { parentRequirements } : {}),
        ...(preferredLocation ? { preferredLocation } : {}),
        ...(updatedCity ? { city: updatedCity.slice(0, 120) } : {}),
        ...(preferredBoard ? { preferredBoard } : {}),
        ...(budgetMin !== null && Number.isFinite(budgetMin) ? { budgetMin } : {}),
        ...(budgetMax
          ? {
              budgetMax,
              annualBudget: annualBudgetLabel || `₹${(budgetMax / 100000).toFixed(1)} Lakhs`,
            }
          : annualBudgetLabel
            ? { annualBudget: annualBudgetLabel }
            : {}),
        ...(body.recording_consent ? { dpdpConsent: true, dpdpConsentAt: now } : {}),
        ...(nextFollowUpDate
          ? { nextFollowUpDate }
          : shouldClearFollowUp
            ? { nextFollowUpDate: null }
            : {}),
        ...(keepAsFreshLead
          ? {}
          : isFollowUpOutcome
            ? { status: 'contacted' }
            : isFreshLeadStatus && durationSec >= 30
              ? { status: isGenuine ? 'qualified' : 'contacted' }
              : {}),
      },
    });

    if (nextFollowUpDate && actor?.id) {
      try {
        await this.prisma.followUpHistory.create({
          data: {
            leadId: lead.id,
            oldDate: lead.nextFollowUpDate || null,
            newDate: nextFollowUpDate,
            reason:
              String(body.notes || '').trim() ||
              `Follow-up scheduled during call (${outcome})`,
            changedBy: actor.id,
          },
        });
      } catch {}
    }

    const genuineLabel = isGenuine ? 'GENUINE' : 'JUNK/NOT_INTERESTED';
    try {
      await this.prisma.leadRemark.create({
        data: {
          leadId: lead.id,
          userId: actor.id,
          userName: actor.fullName,
          userRole: normalizeCanonicalRole(actor.role),
          content: `Call Feedback with Parent [${parentWhom.toUpperCase()}: ${parentName}] (${outcome.toUpperCase()} - ${genuineLabel}): "${body.notes || 'No remarks'}" | Board: ${preferredBoard || lead.preferredBoard || 'N/A'} | Budget: ₹${budgetMax || lead.budgetMax || 'N/A'} | Req: ${parentRequirements || lead.parentRequirements || 'General'} | Location: ${preferredLocation || lead.preferredLocation || 'Any'}${nextFollowUpDate ? ` | Next Reminder: ${nextFollowUpDate.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}` : ''}${isGenuine ? ' -> Transferred to Manager for WhatsApp / Tour / Fee follow-up' : ''}`,
        },
      });
    } catch {}

    // Notification routing:
    // - If a Manager sets a Next Follow-up / Parent Call Reminder, notify ONLY that particular Manager (never Admin or other Managers/Counsellors)
    // - Admin views scheduled vs completed/missed call records inside Student Dossier
    try {
      const budgetDisplay =
        annualBudgetLabel ||
        (budgetMax ? `₹${(budgetMax / 100000).toFixed(1)}L` : lead.annualBudget || 'N/A');
      const actorCanonRole = normalizeCanonicalRole(actor.role);
      const isManagerFollowUpSave = actorCanonRole === 'SENIOR_MANAGER' && Boolean(nextFollowUpDate);

      if (isManagerFollowUpSave) {
        const nextDtLabel = nextFollowUpDate!.toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });
        await this.notifications.notifyUser({
          userId: actor.id,
          type: 'lead_call_feedback',
          title: `📞 Parent Call Reminder Set: ${lead.studentName}`,
          message: `You scheduled a follow-up call with parent for ${lead.studentName} on ${nextDtLabel}. Notes: ${body.notes || outcome}`,
          relatedEntityId: lead.id,
          relatedEntityType: 'lead',
          link: `/leads?lead_id=${lead.id}`,
        });
      } else {
        await this.notifications.notifyRoles(['manager', 'super_admin', 'SENIOR_MANAGER', 'SUPER_ADMIN'], {
          type: 'lead_call_feedback',
          title: isGenuine
            ? `🟢 Genuine Lead Forwarded: ${lead.studentName}`
            : `📞 Call Feedback: ${lead.studentName} (${genuineLabel})`,
          message: isGenuine
            ? `Counsellor ${actor.fullName} ne parent se baat karke lead ko GENUINE mark kiya hai. Budget: ${budgetDisplay}, Req: ${parentRequirements || 'General'}, City: ${preferredLocation || 'Any'}. Ab aage WhatsApp follow-up, School Visit / Online Zoom aur Admission process Manager ke paas hai!`
            : `${actor.fullName} recorded call outcome: "${outcome}". Budget: ${budgetDisplay}, Notes: ${body.notes || 'N/A'}`,
          relatedEntityId: lead.id,
          relatedEntityType: 'lead',
          link: `/leads?lead_id=${lead.id}`,
        });
      }
    } catch {}

    await this.prisma.pendingLoggingQueue.updateMany({
      where: {
        leadId: lead.id,
        actionType: 'call_made',
        status: { in: ['pending', 'escalated'] },
        ...(normalizeCanonicalRole(actor.role) === 'COUNSELLOR' ? { userId: actor.id } : {}),
      },
      data: { status: 'resolved', resolvedAt: now },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'CREATE',
        module: 'calls',
        entity: 'CallLog',
        entityId: saved.id,
        newValue: { logId: saved.logId, outcome, durationSeconds: saved.durationSeconds, isGenuine, budgetMax },
      },
    });

    return saved;
  }

  async getCallLogsForLead(leadRef: string, actor?: any) {
    const lead = await this.resolveLead(leadRef);
    const role = normalizeCanonicalRole(actor?.role);
    const isAdmin = role === 'SUPER_ADMIN';
    if (isAdmin || !actor?.id) {
      return this.prisma.callLog.findMany({
        where: { leadId: lead.id },
        include: { caller: { select: { id: true, fullName: true, role: true } } },
        orderBy: { calledAt: 'desc' },
      });
    }
    if (role === 'SENIOR_MANAGER') {
      const teamUsers = await this.prisma.user.findMany({
        where: {
          deletedAt: null,
          OR: [{ id: actor.id }, { managerId: actor.id }, { team: { managerId: actor.id } }],
        },
        select: { id: true },
      });
      const allowedIds = Array.from(new Set([actor.id, ...teamUsers.map((u) => u.id)]));
      return this.prisma.callLog.findMany({
        where: {
          leadId: lead.id,
          OR: [
            { calledBy: { in: allowedIds } },
            {
              AND: [
                { lead: { assignedManagerId: actor.id } },
                { caller: { role: { in: ['COUNSELLOR', 'jr_counsellor'] as any } } },
              ],
            },
          ],
        },
        include: { caller: { select: { id: true, fullName: true, role: true } } },
        orderBy: { calledAt: 'desc' },
      });
    }
    return this.prisma.callLog.findMany({
      where: { leadId: lead.id, calledBy: actor.id },
      include: { caller: { select: { id: true, fullName: true, role: true } } },
      orderBy: { calledAt: 'desc' },
    });
  }

  async getTodaysCallReport(actor: any, managerIdFilter?: string) {
    const role = normalizeCanonicalRole(actor?.role);
    const isAdmin = role === 'SUPER_ADMIN';
    const isManager = role === 'SENIOR_MANAGER';

    // Admin sees all (or filters by specific user); Manager sees self + team Counsellors; Counsellor sees ONLY self
    let allowedStaffIds: string[] | null = null;
    if (isAdmin) {
      if (managerIdFilter && managerIdFilter !== 'ALL') {
        allowedStaffIds = [managerIdFilter];
      }
    } else if (isManager && actor?.id) {
      const teamUsers = await this.prisma.user.findMany({
        where: {
          deletedAt: null,
          OR: [{ id: actor.id }, { managerId: actor.id }, { team: { managerId: actor.id } }],
        },
        select: { id: true },
      });
      const baseIds = Array.from(new Set([actor.id, ...teamUsers.map((u) => u.id)]));
      if (managerIdFilter && managerIdFilter !== 'ALL' && baseIds.includes(managerIdFilter)) {
        allowedStaffIds = [managerIdFilter];
      } else {
        allowedStaffIds = baseIds;
      }
    } else if (actor?.id) {
      allowedStaffIds = [actor.id];
    }

    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);

    const callLogWhere: any =
      allowedStaffIds === null
        ? undefined
        : isManager && (!managerIdFilter || managerIdFilter === 'ALL')
          ? {
              OR: [
                { calledBy: { in: allowedStaffIds } },
                {
                  AND: [
                    { lead: { assignedManagerId: actor.id } },
                    { caller: { role: { in: ['COUNSELLOR', 'jr_counsellor'] as any } } },
                  ],
                },
              ],
            }
          : { calledBy: { in: allowedStaffIds } };

    const recWhere: any =
      allowedStaffIds === null
        ? undefined
        : isManager && (!managerIdFilter || managerIdFilter === 'ALL')
          ? {
              OR: [
                { managerId: { in: allowedStaffIds } },
                {
                  AND: [
                    { lead: { assignedManagerId: actor.id } },
                    { manager: { role: { in: ['COUNSELLOR', 'jr_counsellor'] as any } } },
                  ],
                },
              ],
            }
          : { managerId: { in: allowedStaffIds } };

    const waWhere: any = allowedStaffIds === null ? undefined : { sentBy: { in: allowedStaffIds } };

    const [callLogs, callRecordings, waLogs, managers] = await Promise.all([
      this.prisma.callLog.findMany({
        where: callLogWhere,
        include: {
          lead: {
            select: {
              id: true,
              leadNumber: true,
              studentName: true,
              parentName: true,
              fatherName: true,
              motherName: true,
              parentPhone: true,
              city: true,
              status: true,
            },
          },
          caller: {
            select: {
              id: true,
              fullName: true,
              role: true,
              email: true,
            },
          },
        },
        orderBy: { calledAt: 'desc' },
        take: 1000,
      }),
      this.prisma.callRecording.findMany({
        where: recWhere,
        include: {
          lead: {
            select: {
              id: true,
              leadNumber: true,
              studentName: true,
              parentName: true,
              fatherName: true,
              motherName: true,
              parentPhone: true,
            },
          },
          manager: {
            select: {
              id: true,
              fullName: true,
              role: true,
            },
          },
        },
        orderBy: { recordedAt: 'desc' },
        take: 1000,
      }).catch(() => []),
      this.prisma.whatsappLog.findMany({
        where: waWhere,
        include: {
          lead: {
            select: {
              id: true,
              leadNumber: true,
              studentName: true,
              parentName: true,
              fatherName: true,
              parentPhone: true,
            },
          },
          sender: {
            select: {
              id: true,
              fullName: true,
              role: true,
            },
          },
        },
        orderBy: { sentAt: 'desc' },
        take: 500,
      }),
      this.prisma.user.findMany({
        where: {
          role: { in: ['SENIOR_MANAGER', 'SUPER_ADMIN', 'COUNSELLOR', 'manager', 'super_admin', 'jr_counsellor'] as any },
          isActive: true,
          ...(isManager && allowedStaffIds ? { id: { in: allowedStaffIds } } : {}),
        },
        select: { id: true, fullName: true, role: true, email: true },
        orderBy: { fullName: 'asc' },
      }).catch(() => []),
    ]);

    const waSentLeadIds = new Set(
      waLogs
        .filter((w: any) => String(w.direction || 'outbound').toLowerCase() !== 'inbound')
        .map((w: any) => w.leadId)
        .filter(Boolean),
    );

    // Match CallRecordings to CallLogs by leadId + managerId (closest timestamp within 30 mins),
    // and also surface any standalone auto-synced recordings that don't have a manual CallLog yet.
    const usedRecordingIds = new Set<string>();
    const findBestRecordingForCall = (leadId: string, callerId: string, calledAtMs: number) => {
      let best: any = null;
      let bestDiff = Infinity;
      for (const rec of callRecordings) {
        if (usedRecordingIds.has(rec.id)) continue;
        if (rec.leadId !== leadId) continue;
        if (callerId && rec.managerId && rec.managerId !== callerId) continue;
        const diff = Math.abs(new Date(rec.recordedAt).getTime() - calledAtMs);
        if (diff < 30 * 60 * 1000 && diff < bestDiff) {
          best = rec;
          bestDiff = diff;
        }
      }
      if (!best) {
        // Fallback: latest unused recording for the same leadId & callerId
        best = callRecordings.find(
          (rec) => !usedRecordingIds.has(rec.id) && rec.leadId === leadId && (!callerId || rec.managerId === callerId),
        );
      }
      if (best) usedRecordingIds.add(best.id);
      return best;
    };

    const formattedCalls = callLogs.map((c: any) => {
      const ts = new Date(c.calledAt || c.createdAt).getTime();
      const bucket: 'today' | 'yesterday' | 'older' =
        ts >= startOfToday.getTime()
          ? 'today'
          : ts >= startOfYesterday.getTime()
            ? 'yesterday'
            : 'older';
      const matchedRec = findBestRecordingForCall(c.leadId, c.calledBy, ts);
      return {
        id: c.id,
        logId: c.logId,
        leadId: c.leadId,
        leadNumber: c.lead?.leadNumber || '—',
        studentName: c.lead?.studentName || 'Unknown Lead',
        parentName: c.lead?.fatherName || c.lead?.parentName || c.lead?.motherName || 'Parent',
        mobile: c.recipientMobile || c.lead?.parentPhone || '—',
        outcome: c.outcome || 'interested',
        notes: c.notes || '',
        durationSeconds: Number(matchedRec?.durationSeconds || c.durationSeconds || 0),
        calledAt: c.calledAt || c.createdAt,
        recordingId: matchedRec?.id || null,
        recordingLink: matchedRec?.audioUrl || c.recordingLink || null,
        recordingDurationSeconds: matchedRec?.durationSeconds || Number(c.durationSeconds || 0),
        recordingSizeKb: matchedRec?.fileSizeKb || null,
        callerId: c.calledBy,
        callerName: c.caller?.fullName || actor?.fullName || 'Manager',
        callerRole: c.caller?.role || 'SENIOR_MANAGER',
        whatsappSent: waSentLeadIds.has(c.leadId),
        bucket,
      };
    });

    // Append any synced CallRecordings that don't yet have a manual CallLog entry
    for (const rec of callRecordings) {
      if (usedRecordingIds.has(rec.id)) continue;
      const ts = new Date(rec.recordedAt || rec.createdAt).getTime();
      const bucket: 'today' | 'yesterday' | 'older' =
        ts >= startOfToday.getTime()
          ? 'today'
          : ts >= startOfYesterday.getTime()
            ? 'yesterday'
            : 'older';
      formattedCalls.push({
        id: `rec_${rec.id}`,
        logId: `REC-${rec.id.slice(0, 6).toUpperCase()}`,
        leadId: rec.leadId,
        leadNumber: rec.lead?.leadNumber || '—',
        studentName: rec.lead?.studentName || 'Unknown Lead',
        parentName: rec.lead?.fatherName || rec.lead?.parentName || rec.lead?.motherName || 'Parent',
        mobile: rec.lead?.parentPhone || `+91${rec.phoneNumber}`,
        outcome: 'interested',
        notes: 'Auto-synced mobile call recording',
        durationSeconds: Number(rec.durationSeconds || 0),
        calledAt: rec.recordedAt || rec.createdAt,
        recordingId: rec.id,
        recordingLink: rec.audioUrl,
        recordingDurationSeconds: Number(rec.durationSeconds || 0),
        recordingSizeKb: rec.fileSizeKb,
        callerId: rec.managerId,
        callerName: rec.manager?.fullName || actor?.fullName || 'Manager',
        callerRole: rec.manager?.role || 'SENIOR_MANAGER',
        whatsappSent: waSentLeadIds.has(rec.leadId),
        bucket,
      });
    }
    formattedCalls.sort((a, b) => new Date(b.calledAt).getTime() - new Date(a.calledAt).getTime());

    const todayCalls = formattedCalls.filter((c) => c.bucket === 'today');
    const yesterdayCalls = formattedCalls.filter((c) => c.bucket === 'yesterday');
    const todayTalkTimeSec = todayCalls.reduce((acc, c) => acc + c.durationSeconds, 0);
    const yesterdayTalkTimeSec = yesterdayCalls.reduce((acc, c) => acc + c.durationSeconds, 0);
    const avgTodayDurationSec =
      todayCalls.length > 0 ? Math.round(todayTalkTimeSec / todayCalls.length) : 0;

    const waOutboundToday = waLogs.filter((w: any) => {
      const ts = new Date(w.sentAt || w.createdAt).getTime();
      return (
        ts >= startOfToday.getTime() &&
        String(w.direction || 'outbound').toLowerCase() !== 'inbound'
      );
    }).length;

    const uniqueParentsSet = new Set(
      [...todayCalls, ...yesterdayCalls].map((c) => c.leadId || c.mobile).filter(Boolean),
    );

    const formattedWaLogs = waLogs
      .filter((w: any) => String(w.direction || 'outbound').toLowerCase() !== 'inbound')
      .slice(0, 200)
      .map((w: any) => ({
        id: w.id,
        leadId: w.leadId,
        leadNumber: w.lead?.leadNumber || '—',
        studentName: w.lead?.studentName || 'Unknown Lead',
        parentName: w.lead?.fatherName || w.lead?.parentName || 'Parent',
        mobile: w.recipientMobile || w.lead?.parentPhone || '—',
        message: w.messageText || w.notes || 'WhatsApp Message Sent',
        sentAt: w.sentAt || w.createdAt,
        status: w.status || 'confirmed',
        senderName: w.sender?.fullName || 'Manager',
      }));

    return {
      isAdmin,
      summary: {
        todayCallsCount: todayCalls.length,
        yesterdayCallsCount: yesterdayCalls.length,
        todayTalkTimeSec,
        yesterdayTalkTimeSec,
        avgTodayDurationSec,
        waSentTodayCount: waOutboundToday,
        uniqueParentsReached: uniqueParentsSet.size,
      },
      calls: formattedCalls,
      whatsappLogs: formattedWaLogs,
      managers,
    };
  }

  async listPendingQueue(actor: any) {
    // Disabled per user request: Return empty so no banners or locks appear on any dashboard
    return [];
  }

  async resolvePendingQueueItem(id: string, body: any, actor: any) {
    const item = await this.prisma.pendingLoggingQueue.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('Pending queue item not found.');

    const now = new Date();
    await this.prisma.pendingLoggingQueue.update({
      where: { id },
      data: { status: 'resolved', resolvedAt: now },
    });

    if (item.actionType === 'whatsapp_sent' && item.referenceLogId) {
      await this.prisma.whatsappLog
        .update({
          where: { id: item.referenceLogId },
          data: { status: 'confirmed', confirmedAt: now, notes: body?.notes || undefined },
        })
        .catch(() => {});
    } else if (item.actionType === 'call_made' && item.referenceLogId) {
      await this.prisma.callLog
        .update({
          where: { id: item.referenceLogId },
          data: {
            status: 'confirmed',
            confirmedAt: now,
            outcome: body?.outcome || 'interested',
            notes: body?.notes || undefined,
          },
        })
        .catch(() => {});
    }

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'UPDATE',
        module: 'pending_logging_queue',
        entity: 'PendingLoggingQueue',
        entityId: id,
        newValue: { status: 'resolved', notes: body?.notes, outcome: body?.outcome },
      },
    });

    return { resolved: true, id };
  }
}
