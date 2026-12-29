import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CommissionStatus, LeadStatus, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  apiEnvelope,
  toBlueprintRole,
} from '../../common/utils/crm.utils';
import { NotificationsService } from '../notifications/notifications.service';

export type CommissionCalcMode = 'flat' | 'percentage' | 'fee_slab';

export interface CommissionRateConfig {
  calculationMode: CommissionCalcMode;
  counsellorRate: number;
  managerRate: number;
  counsellorPercent: number;
  managerPercent: number;
  slabFeeUnit: number;
  counsellorSlabReward: number;
  managerSlabReward: number;
  staffRates: Record<string, { role: 'counsellor' | 'manager'; name: string; rate: number }>;
}

/**
 * Pure configurable commission calculator supporting:
 * - 'flat': Fixed amount per admission (with optional per-staff overrides)
 * - 'percentage': Percentage of admission fee per role
 * - 'fee_slab': Proportional reward per fee unit (e.g., Rs 1,000 per Rs 20,000 admission fee)
 */
export function calculateConfiguredCommission(
  admissionFeeBase: number,
  cfg: Partial<CommissionRateConfig>,
  counsellorId?: string | null,
  managerId?: string | null,
): { jrAmount: number; srAmount: number; totalAmount: number; mode: CommissionCalcMode } {
  const mode: CommissionCalcMode =
    cfg.calculationMode === 'percentage' || cfg.calculationMode === 'fee_slab'
      ? cfg.calculationMode
      : 'flat';
  const fee = Math.max(0, Number(admissionFeeBase || 0));
  const staffRates = cfg.staffRates || {};

  if (mode === 'percentage') {
    const cPct = Math.max(0, Number(cfg.counsellorPercent ?? 2));
    const mPct = Math.max(0, Number(cfg.managerPercent ?? 1));
    const jrAmount = Math.round((fee * cPct) / 100);
    const srAmount = Math.round((fee * mPct) / 100);
    return { jrAmount, srAmount, totalAmount: jrAmount + srAmount, mode };
  }

  if (mode === 'fee_slab') {
    const unit = Math.max(1, Number(cfg.slabFeeUnit ?? 20000));
    const units = Math.floor(fee / unit);
    const cReward = Math.max(0, Number(cfg.counsellorSlabReward ?? 1000));
    const mReward = Math.max(0, Number(cfg.managerSlabReward ?? 500));
    const jrAmount = units * cReward;
    const srAmount = units * mReward;
    return { jrAmount, srAmount, totalAmount: jrAmount + srAmount, mode };
  }

  const defaultCou = Math.max(0, Number(cfg.counsellorRate ?? 5000));
  const defaultMgr = Math.max(0, Number(cfg.managerRate ?? 2000));
  const jrAmount =
    counsellorId && staffRates[counsellorId]?.rate !== undefined
      ? Math.max(0, Number(staffRates[counsellorId].rate))
      : defaultCou;
  const srAmount =
    managerId && staffRates[managerId]?.rate !== undefined
      ? Math.max(0, Number(staffRates[managerId].rate))
      : defaultMgr;
  return { jrAmount, srAmount, totalAmount: jrAmount + srAmount, mode: 'flat' };
}

@Injectable()
export class CommissionsService {
  constructor(
    private prisma: PrismaService,
    @Optional() private notifications?: NotificationsService,
  ) {}

  private async nextCommissionCode(tx: any = this.prisma): Promise<string> {
    try {
      const seq: any[] = await tx.$queryRawUnsafe(
        `SELECT nextval('seq_commission_id') AS val`,
      );
      const val = Number(seq?.[0]?.val || 1);
      return `CM${String(val).padStart(3, '0')}`;
    } catch {
      const count = await tx.commission.count();
      return `CM${String(count + 1).padStart(3, '0')}-${Date.now().toString().slice(-4)}`;
    }
  }

  private async getTaxConfig() {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: 'gst_tds' },
    });
    const val = (row?.value as any) || {};
    return {
      gstRate: Number(val.gstRate ?? 18),
      tdsRate: Number(val.tdsRate ?? 5),
      tdsThreshold: Number(val.tdsThreshold ?? 15000),
    };
  }

  async getPerAdmissionRates() {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: 'commission_per_admission_rates' },
    });
    const val = (row?.value as any) || {};
    const config = {
      calculationMode: (val.calculationMode === 'percentage' || val.calculationMode === 'fee_slab'
        ? val.calculationMode
        : 'flat') as CommissionCalcMode,
      counsellorRate: Number(val.counsellorRate ?? 5000),
      managerRate: Number(val.managerRate ?? 2000),
      counsellorPercent: Number(val.counsellorPercent ?? 2),
      managerPercent: Number(val.managerPercent ?? 1),
      slabFeeUnit: Number(val.slabFeeUnit ?? 20000),
      counsellorSlabReward: Number(val.counsellorSlabReward ?? 1000),
      managerSlabReward: Number(val.managerSlabReward ?? 500),
      staffRates: (val.staffRates && typeof val.staffRates === 'object' ? val.staffRates : {}) as Record<
        string,
        { role: 'counsellor' | 'manager'; name: string; rate: number }
      >,
      updatedAt: val.updatedAt || null,
      updatedBy: val.updatedBy || null,
    };
    return apiEnvelope(config, undefined, { rates: config });
  }

  async savePerAdmissionRates(dto: any, user: any) {
    const rawSplits: Array<{
      role?: string;
      userId?: string;
      staffName?: string;
      amount?: number;
    }> = Array.isArray(dto.splits) ? dto.splits : [];

    const existingRow = await this.prisma.systemSetting.findUnique({
      where: { key: 'commission_per_admission_rates' },
    });
    const prev = (existingRow?.value as any) || {};
    const calculationMode: CommissionCalcMode =
      dto.calculationMode === 'percentage' || dto.calculationMode === 'fee_slab' || dto.calculationMode === 'flat'
        ? dto.calculationMode
        : prev.calculationMode || 'flat';
    let counsellorRate = Number(dto.counsellorRate ?? prev.counsellorRate ?? 5000);
    let managerRate = Number(dto.managerRate ?? prev.managerRate ?? 2000);
    const counsellorPercent = Math.max(0, Number(dto.counsellorPercent ?? prev.counsellorPercent ?? 2));
    const managerPercent = Math.max(0, Number(dto.managerPercent ?? prev.managerPercent ?? 1));
    const slabFeeUnit = Math.max(1000, Number(dto.slabFeeUnit ?? prev.slabFeeUnit ?? 20000));
    const counsellorSlabReward = Math.max(0, Number(dto.counsellorSlabReward ?? prev.counsellorSlabReward ?? 1000));
    const managerSlabReward = Math.max(0, Number(dto.managerSlabReward ?? prev.managerSlabReward ?? 500));
    const staffRates: Record<string, { role: 'counsellor' | 'manager'; name: string; rate: number }> = {
      ...(prev.staffRates && typeof prev.staffRates === 'object' ? prev.staffRates : {}),
    };

    for (const sp of rawSplits) {
      const rate = Math.max(0, Number(sp.amount ?? 0));
      const isMgr = String(sp.role || 'counsellor').toLowerCase().includes('manager');
      const roleKey: 'counsellor' | 'manager' = isMgr ? 'manager' : 'counsellor';
      if (isMgr) managerRate = rate;
      else counsellorRate = rate;
      if (sp.userId && sp.userId !== 'ALL_COUNSELLORS' && sp.userId !== 'ALL_MANAGERS') {
        staffRates[sp.userId] = {
          role: roleKey,
          name: String(sp.staffName || (isMgr ? 'Manager' : 'Counsellor')).trim(),
          rate,
        };
      }
    }

    const payload = {
      calculationMode,
      counsellorRate,
      managerRate,
      counsellorPercent,
      managerPercent,
      slabFeeUnit,
      counsellorSlabReward,
      managerSlabReward,
      staffRates,
      updatedAt: new Date().toISOString(),
      updatedBy: user?.fullName || 'Super Admin',
    };

    await this.prisma.systemSetting.upsert({
      where: { key: 'commission_per_admission_rates' },
      update: { value: payload as any },
      create: { key: 'commission_per_admission_rates', value: payload as any },
    });

    // Recalculate existing active (non-reversed, non-paid-out) commission ledger rows so totals update immediately across all admissions
    const openRows = await this.prisma.commission.findMany({
      where: {
        deletedAt: null,
        status: { in: [CommissionStatus.pending, CommissionStatus.received] },
      },
      include: {
        admission: {
          include: {
            counsellor: { select: { id: true, fullName: true } },
            manager: { select: { id: true, fullName: true } },
          },
        },
      },
    });

    for (const c of openRows) {
      const cId = c.admission?.counsellorId || c.beneficiaryId || '';
      const mId = c.admission?.managerId || '';
      const admAny = c.admission as any;
      const feeBase = Number(
        admAny?.finalFee ||
          admAny?.agreedFee ||
          admAny?.annualFee ||
          c.originalAmount ||
          350000,
      );
      const calc = calculateConfiguredCommission(feeBase, payload, cId, mId);
      const newJr = Number(c.jrAmount || 0) > 0 || c.jrName ? calc.jrAmount : 0;
      const newSr = Number(c.srAmount || 0) > 0 || c.srName ? calc.srAmount : 0;
      const newTotal = newJr + newSr;
      if (newTotal > 0) {
        await this.prisma.commission
          .update({
            where: { id: c.id },
            data: {
              jrAmount: newJr,
              srAmount: newSr,
              amount: newTotal,
            },
          })
          .catch(() => {});
      }
    }

    await this.prisma.auditLog
      .create({
        data: {
          userId: user?.id || null,
          userName: user?.fullName || 'Super Admin',
          userRole: user?.role || 'super_admin',
          action: 'UPDATE',
          module: 'commission',
          entity: 'SystemSetting',
          entityId: 'commission_per_admission_rates',
          details: payload,
          isSpecialFlag: true,
        },
      })
      .catch(() => {});

    const modeSummary =
      calculationMode === 'percentage'
        ? `Percentage Mode: Counsellor ${counsellorPercent}% • Manager ${managerPercent}% of Admission Fee`
        : calculationMode === 'fee_slab'
          ? `Fee-Slab Mode: Counsellor ₹${counsellorSlabReward.toLocaleString('en-IN')} • Manager ₹${managerSlabReward.toLocaleString('en-IN')} per ₹${slabFeeUnit.toLocaleString('en-IN')} fee`
          : `Flat Mode: Counsellor ₹${counsellorRate.toLocaleString('en-IN')}/adm • Manager ₹${managerRate.toLocaleString('en-IN')}/adm`;

    return apiEnvelope(payload, `Commission rules saved! ${modeSummary}`, { rates: payload });
  }

  formatCommission(c: any) {
    const schoolName =
      c.schoolName || c.school?.name || c.admission?.school?.name || 'Partner School';
    const studentName =
      c.studentName || c.lead?.studentName || c.admission?.lead?.studentName || 'Student';
    const parentName =
      c.parentName || c.lead?.parentName || c.admission?.lead?.parentName || 'Parent';
    const counsellorName =
      c.jrName || c.beneficiary?.fullName || c.admission?.counsellor?.fullName || 'Counsellor';
    const managerName =
      c.srName ||
      c.admission?.manager?.fullName ||
      c.admission?.counsellor?.team?.manager?.fullName ||
      'Manager';

    return {
      ...c,
      _id: c.id,
      applicationId: c.admissionId,
      commissionId: c.commissionCode,
      commissionCode: c.commissionCode,
      appCode: c.admission?.admissionNumber || c.admissionId,
      leadNumber: c.lead?.leadNumber || c.admission?.lead?.leadNumber,
      schoolName,
      studentName,
      parentName,
      counsellorName,
      managerName,
      companyAmount: Number(c.amount ?? 0),
      originalAmount: Number(c.originalAmount ?? c.amount ?? 0),
      jrAmount: Number(c.jrAmount ?? 0),
      srAmount: Number(c.srAmount ?? 0),
      netProfit: Number(c.netProfit ?? 0),
      rawStatus: c.status,
      hasAdjustments: Array.isArray(c.adjustmentEntries) && c.adjustmentEntries.length > 0,
      beneficiaryDisplay: c.beneficiary
        ? `${c.beneficiary.fullName} (${c.beneficiary.employeeId})`
        : c.beneficiaryName,
    };
  }

  private assertCanViewAll(user: any) {
    const role = toBlueprintRole(user?.role);
    if (role === 'jr_counsellor') {
      return { isJr: true, isManager: false, isAdmin: false };
    }
    if (role === 'manager') {
      return { isJr: false, isManager: true, isAdmin: false };
    }
    return { isJr: false, isManager: false, isAdmin: true };
  }

  /**
   * Blueprint Trigger Rule (Feature 3):
   * Generates ONE canonical unified commission_ledger row strictly when
   * applications.sub_stage === 'C_formalities_done'.
   */
  async generateAdmissionCommissions(
    admissionId: string,
    actor?: any,
    txClient?: any,
  ) {
    const db = txClient || this.prisma;
    const admission = await db.admission.findUnique({
      where: { id: admissionId },
      include: {
        school: true,
        lead: true,
        counsellor: {
          include: {
            manager: true,
            team: { include: { manager: true } },
          },
        },
        manager: true,
      },
    });

    if (!admission) {
      throw new NotFoundException('Application / Admission not found');
    }

    if (admission.subStage !== 'C_formalities_done') {
      return [];
    }

    // Idempotency guard: do not create duplicates unless previous entry was reversed
    const existing = await db.commission.findFirst({
      where: {
        admissionId: admission.id,
        deletedAt: null,
        parentCommissionId: null,
        status: {
          notIn: [CommissionStatus.reversed, CommissionStatus.REVERSED],
        },
      },
      include: {
        beneficiary: true,
        school: true,
        lead: true,
        admission: { include: { school: true, lead: true, counsellor: true, manager: true } },
      },
    });
    if (existing) {
      return [this.formatCommission(existing)];
    }

    // Lookup school slabs -> fallback to CommissionRule -> fallback defaults
    const rule = await db.commissionRule.findFirst({
      where: { isActive: true },
      orderBy: { version: 'desc' },
    });

    const agreedFeeBase = Number(
      admission.finalFee || admission.agreedFee || admission.school?.annualFee || 350000,
    );
    const rawCompanyRule = Number(
      admission.school?.defaultCommission || rule?.totalCommissionAmount || 35000,
    );
    const rawJrRule = Number(
      admission.school?.jrCommission || rule?.counsellorShare || 5000,
    );
    const rawSrRule = Number(
      admission.school?.srCommission || rule?.managerShare || 7000,
    );

    // Use Admin's configured commission rules (Flat, Percentage, or Fee-Slab e.g. Rs 1,000 per Rs 20,000)
    const rateRow = await db.systemSetting.findUnique({
      where: { key: 'commission_per_admission_rates' },
    });
    const rateCfg = (rateRow?.value as any) || {};

    const srManager =
      admission.manager ||
      admission.counsellor?.manager ||
      admission.counsellor?.team?.manager ||
      null;

    const calc = calculateConfiguredCommission(
      agreedFeeBase,
      rateCfg,
      admission.counsellorId,
      srManager?.id,
    );
    const jrAmount = calc.jrAmount;
    const srAmount = calc.srAmount;
    const netProfit = 0;
    const companyAmount = calc.totalAmount;

    const jrName = admission.counsellor?.fullName || 'Jr. Counsellor';
    const srName = srManager?.fullName || 'Senior Manager';
    const commissionCode = await this.nextCommissionCode(db);

    const created = await db.commission.create({
      data: {
        commissionCode,
        admissionId: admission.id,
        leadId: admission.leadId,
        schoolId: admission.schoolId,
        schoolName: admission.school?.name || admission.schoolName || 'Partner School',
        studentName: admission.lead?.studentName || admission.studentName || 'Student',
        parentName: admission.lead?.parentName || admission.parentName || 'Parent',
        beneficiaryId: admission.counsellorId,
        beneficiaryName: jrName,
        beneficiaryType: 'THREE_WAY_SPLIT',
        beneficiaryRole: admission.counsellor?.role || Role.jr_counsellor,
        teamId: admission.teamId || admission.counsellor?.teamId || null,
        originalAmount: agreedFeeBase,
        amount: companyAmount,
        jrAmount,
        jrName,
        srAmount,
        srName,
        netProfit,
        status: CommissionStatus.pending,
        ruleVersion: rule?.version || 1,
        fnfPeriodDays: 90,
      },
      include: {
        beneficiary: true,
        school: true,
        lead: true,
        admission: { include: { school: true, lead: true, counsellor: true, manager: true } },
      },
    });

    await db.auditLog.create({
      data: {
        userId: actor?.id || admission.counsellorId,
        userName: actor?.fullName || 'System',
        userRole: actor?.role || 'super_admin',
        action: 'CREATE',
        module: 'commission',
        entity: 'Commission',
        entityId: created.id,
        newValue: {
          commissionCode,
          appId: admission.admissionNumber,
          companyAmount,
          jrAmount,
          srAmount,
          netProfit,
          subStage: admission.subStage,
        },
        details: {
          message: `Commission ${commissionCode} generated automatically on Sub-Stage C`,
        },
      },
    });

    if (this.notifications) {
      await this.notifications
        .notifyUser({
          userId: admission.counsellorId,
          type: 'commission_generated',
          title: 'Sub-Stage C Commission Accrued',
          message: `${commissionCode} accrued for ${created.studentName} (${created.schoolName}): Jr Share ₹${jrAmount.toLocaleString('en-IN')}.`,
          relatedEntityId: created.id,
          relatedEntityType: 'Commission',
          link: '/commissions',
        })
        .catch(() => undefined);
    }

    return [this.formatCommission(created)];
  }

  async getLedger(user?: any, query: any = {}) {
    const scope = this.assertCanViewAll(user);
    const where: any = { deletedAt: null };

    if (scope.isJr && user?.id) {
      where.OR = [
        { beneficiaryId: user.id },
        { admission: { counsellorId: user.id } },
      ];
    } else if (scope.isManager && user?.id) {
      const teamMembers = await this.prisma.user.findMany({
        where: { OR: [{ managerId: user.id }, { id: user.id }], deletedAt: null },
        select: { id: true },
      });
      const memberIds = teamMembers.map((m) => m.id);
      where.OR = [
        { beneficiaryId: { in: memberIds } },
        { admission: { managerId: user.id } },
        { admission: { counsellorId: { in: memberIds } } },
      ];
    }

    if (query.status) {
      where.status = query.status;
    }
    if (query.school_id || query.schoolId) {
      where.schoolId = query.school_id || query.schoolId;
    }
    if (query.lead_id || query.leadId) {
      where.leadId = query.lead_id || query.leadId;
    }
    if (query.counsellor_id || query.counsellorId) {
      where.beneficiaryId = query.counsellor_id || query.counsellorId;
    }
    if (query.date_from || query.date_to) {
      where.createdAt = {};
      if (query.date_from) where.createdAt.gte = new Date(query.date_from);
      if (query.date_to) where.createdAt.lte = new Date(query.date_to);
    }

    const rawCommissions = await this.prisma.commission.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        beneficiary: { select: { id: true, fullName: true, employeeId: true, role: true, fnfDate: true, status: true } },
        school: { select: { id: true, schoolCode: true, name: true, city: true, paymentTermsDays: true } },
        lead: { select: { id: true, leadNumber: true, studentName: true, parentName: true } },
        admission: {
          include: {
            school: { select: { id: true, name: true, city: true } },
            lead: { select: { id: true, studentName: true, parentName: true, leadNumber: true } },
            counsellor: {
              select: {
                id: true,
                fullName: true,
                employeeId: true,
                team: { include: { manager: { select: { id: true, fullName: true } } } },
              },
            },
            manager: { select: { id: true, fullName: true } },
          },
        },
        adjustmentEntries: true,
        payments: true,
      },
    });

    const formatted = rawCommissions.map((c) => {
      const f = this.formatCommission(c);
      if (scope.isManager) {
        return {
          ...f,
          jrAmount: 0,
          jrName: null,
          counsellorName: '',
          companyAmount: Number(f.srAmount || 0),
        };
      }
      if (scope.isJr) {
        return {
          ...f,
          srAmount: 0,
          srName: null,
          managerName: '',
          companyAmount: Number(f.jrAmount || 0),
        };
      }
      return f;
    });
    const positiveRows = formatted.filter((c) => c.parentCommissionId == null);

    const totalGenerated = positiveRows
      .filter((c) => !['reversed', 'REVERSED'].includes(String(c.rawStatus)))
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const totalPaid = formatted
      .filter((c) => ['paid_out', 'PAID'].includes(String(c.rawStatus)) && c.amount > 0)
      .reduce((sum, c) => sum + Number(c.jrAmount || 0) + Number(c.srAmount || 0), 0);
    const totalReceived = formatted
      .filter((c) => ['received'].includes(String(c.rawStatus)) && c.amount > 0)
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const totalPending = formatted
      .filter((c) =>
        ['pending', 'PENDING', 'PENDING_APPROVAL', 'APPROVED', 'PAYABLE'].includes(String(c.rawStatus)),
      )
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const totalReversed = formatted
      .filter((c) => ['reversed', 'REVERSED', 'adjusted'].includes(String(c.rawStatus)))
      .reduce((sum, c) => sum + Math.abs(Number(c.originalAmount || c.amount || 0)), 0);

    const netProfit = positiveRows
      .filter((c) => !['reversed', 'REVERSED'].includes(String(c.rawStatus)))
      .reduce((sum, c) => sum + Number(c.netProfit || 0), 0);

    return apiEnvelope(
      formatted,
      'Commission ledger loaded',
      {
        commissions: formatted,
        metrics: {
          totalGenerated,
          totalReceived,
          totalPaid,
          totalPending,
          totalReversed,
          netProfit,
        },
      },
    );
  }

  async getSummary(query: any = {}, user?: any) {
    const scope = this.assertCanViewAll(user);
    if (scope.isJr) {
      throw new ForbiddenException('Jr. Counsellors can only view their own commission summary');
    }

    const month = query.month ? Number(query.month) : null;
    const year = query.year ? Number(query.year) : null;
    const where: any = { deletedAt: null };
    if (year) {
      const start = new Date(year, month ? month - 1 : 0, 1);
      const end = month
        ? new Date(year, month, 0, 23, 59, 59, 999)
        : new Date(year, 11, 31, 23, 59, 59, 999);
      where.createdAt = { gte: start, lte: end };
    }

    const rows = await this.prisma.commission.findMany({ where });
    const tax = await this.getTaxConfig();

    const accruedCompany = rows
      .filter((r) => !r.isReversal)
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    const receivedFromSchools = rows
      .filter((r) => ['received', 'paid_out', 'PAID'].includes(String(r.status)))
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    const jrPayoutTotal = rows
      .filter((r) => !['reversed', 'REVERSED'].includes(String(r.status)))
      .reduce((s, r) => s + Number(r.jrAmount || 0), 0);
    const srPayoutTotal = rows
      .filter((r) => !['reversed', 'REVERSED'].includes(String(r.status)))
      .reduce((s, r) => s + Number(r.srAmount || 0), 0);
    const reversedAmount = rows
      .filter((r) => r.isReversal || ['reversed', 'REVERSED'].includes(String(r.status)))
      .reduce((s, r) => s + Math.abs(Number(r.originalAmount || r.amount || 0)), 0);

    const netBeforeTax = accruedCompany - jrPayoutTotal - srPayoutTotal;
    const gstAmount = Math.round((accruedCompany * tax.gstRate) / 100);
    const tdsOnPayouts =
      jrPayoutTotal + srPayoutTotal >= tax.tdsThreshold
        ? Math.round(((jrPayoutTotal + srPayoutTotal) * tax.tdsRate) / 100)
        : 0;

    return apiEnvelope(
      {
        period: { year: year || 'ALL', month: month || 'ALL' },
        count: rows.length,
        accruedCompany,
        receivedFromSchools,
        pendingFromSchools: Math.max(0, accruedCompany - receivedFromSchools),
        jrPayoutTotal,
        srPayoutTotal,
        totalTeamPayout: jrPayoutTotal + srPayoutTotal,
        reversedAmount,
        netCompanyProfit: netBeforeTax,
        taxSummary: {
          gstRate: tax.gstRate,
          gstEstimated: gstAmount,
          tdsRate: tax.tdsRate,
          tdsThreshold: tax.tdsThreshold,
          tdsEstimated: tdsOnPayouts,
        },
      },
      'Commission summary calculated',
    );
  }

  async getPendingPayouts(user?: any) {
    const scope = this.assertCanViewAll(user);
    const where: any = {
      deletedAt: null,
      status: {
        in: [
          CommissionStatus.pending,
          CommissionStatus.received,
          CommissionStatus.PENDING,
          CommissionStatus.PENDING_APPROVAL,
          CommissionStatus.APPROVED,
          CommissionStatus.PAYABLE,
        ],
      },
    };
    if (scope.isJr && user?.id) where.beneficiaryId = user.id;

    const rows = await this.prisma.commission.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: {
        school: { select: { id: true, name: true, city: true, paymentTermsDays: true } },
        lead: { select: { id: true, leadNumber: true, studentName: true } },
        beneficiary: { select: { id: true, fullName: true, employeeId: true } },
        admission: { include: { school: true, lead: true, counsellor: true } },
      },
    });
    const formatted = rows.map((r) => this.formatCommission(r));
    return apiEnvelope(formatted, 'Pending commissions fetched', {
      commissions: formatted,
    });
  }

  async getSchoolWiseSummary() {
    const rows = await this.prisma.commission.findMany({
      where: { deletedAt: null },
      include: { school: { select: { id: true, schoolCode: true, name: true, city: true } } },
    });

    const grouped = new Map<string, any>();
    for (const r of rows) {
      const key = r.schoolId || r.schoolName || 'unknown';
      const entry = grouped.get(key) || {
        schoolId: r.schoolId,
        schoolCode: r.school?.schoolCode || null,
        schoolName: r.school?.name || r.schoolName || 'Partner School',
        city: r.school?.city || '',
        totalAdmissions: 0,
        totalCompanyAmount: 0,
        totalJrAmount: 0,
        totalSrAmount: 0,
        netProfit: 0,
        reversedCount: 0,
      };
      if (['reversed', 'REVERSED'].includes(String(r.status))) {
        entry.reversedCount += 1;
      } else {
        entry.totalAdmissions += 1;
        entry.totalCompanyAmount += Number(r.amount || 0);
        entry.totalJrAmount += Number(r.jrAmount || 0);
        entry.totalSrAmount += Number(r.srAmount || 0);
        entry.netProfit += Number(r.netProfit || 0);
      }
      grouped.set(key, entry);
    }

    const result = Array.from(grouped.values()).sort(
      (a, b) => b.totalCompanyAmount - a.totalCompanyAmount,
    );
    return apiEnvelope(result, 'School-wise commission breakdown generated');
  }

  async getUserCommissions(targetUserId: string, kind: 'jr' | 'sr', actor: any) {
    const role = toBlueprintRole(actor?.role);
    if (role === 'jr_counsellor' && actor.id !== targetUserId) {
      throw new ForbiddenException('You can only view your own commissions');
    }

    const where: any = {
      deletedAt: null,
      OR:
        kind === 'jr'
          ? [{ beneficiaryId: targetUserId }, { admission: { counsellorId: targetUserId } }]
          : [{ admission: { managerId: targetUserId } }, { beneficiaryId: targetUserId }],
    };

    const rows = await this.prisma.commission.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        school: true,
        lead: true,
        beneficiary: true,
        admission: { include: { school: true, lead: true, counsellor: true } },
      },
    });
    const formatted = rows.map((r) => this.formatCommission(r));
    return apiEnvelope(formatted, `${kind.toUpperCase()} commission history fetched`, {
      commissions: formatted,
    });
  }

  async markAsReceived(id: string, body: any = {}, user?: any) {
    const comm = await this.prisma.commission.findFirst({
      where: { OR: [{ id }, { commissionCode: id }], deletedAt: null },
      include: { lead: true, admission: true },
    });
    if (!comm) throw new NotFoundException('Commission not found');

    if (body.version !== undefined && Number(body.version) !== comm.version) {
      throw new ConflictException(
        'Commission record was updated by another user. Please refresh and retry.',
      );
    }

    const receivedOn = body.received_on || body.receivedOn ? new Date(body.received_on || body.receivedOn) : new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedRows = await tx.commission.updateMany({
        where: { id: comm.id, version: comm.version },
        data: {
          status: CommissionStatus.received,
          receivedOn,
          paymentReference: body.reference || body.utr || comm.paymentReference,
          approvedById: user?.id || comm.approvedById,
          approvedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (updatedRows.count === 0) {
        throw new ConflictException('Concurrent commission update conflict');
      }

      if (comm.leadId) {
        await tx.lead.update({
          where: { id: comm.leadId },
          data: {
            status: LeadStatus.commission_received,
            version: { increment: 1 },
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: user?.id || null,
          userName: user?.fullName || 'Super Admin',
          userRole: user?.role || 'super_admin',
          action: 'UPDATE',
          module: 'commission',
          entity: 'Commission',
          entityId: comm.id,
          oldValue: { status: comm.status },
          newValue: { status: 'received', receivedOn },
          details: { commissionCode: comm.commissionCode },
        },
      });

      return tx.commission.findUnique({
        where: { id: comm.id },
        include: { beneficiary: true, school: true, lead: true, admission: { include: { school: true, lead: true } } },
      });
    });

    if (comm.beneficiaryId && this.notifications) {
      await this.notifications
        .notifyUser({
          userId: comm.beneficiaryId,
          type: 'commission_received',
          title: 'School Commission Received',
          message: `School cleared commission ${comm.commissionCode}. Eligible for payout settlement.`,
          relatedEntityId: comm.id,
          relatedEntityType: 'Commission',
          link: '/commissions',
        })
        .catch(() => undefined);
    }

    const formatted = this.formatCommission(updated);
    return apiEnvelope(formatted, 'Commission marked as received from school', {
      commission: formatted,
    });
  }

  async approveCommission(id: string, user?: any) {
    const comm = await this.prisma.commission.findFirst({
      where: { OR: [{ id }, { commissionCode: id }], deletedAt: null },
    });
    if (!comm) throw new NotFoundException('Commission not found');

    const updated = await this.prisma.commission.update({
      where: { id: comm.id },
      data: {
        status: CommissionStatus.APPROVED,
        approvedById: user?.id || null,
        approvedAt: new Date(),
        version: { increment: 1 },
      },
      include: { beneficiary: true, school: true, lead: true, admission: { include: { school: true, lead: true } } },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user?.id || null,
        userName: user?.fullName || 'Admin',
        userRole: user?.role || 'super_admin',
        action: 'UPDATE',
        module: 'commission',
        entity: 'Commission',
        entityId: comm.id,
        details: { commissionCode: comm.commissionCode, amount: comm.amount, approved: true },
      },
    });

    const formatted = this.formatCommission(updated);
    return apiEnvelope(formatted, 'Commission approved for payout', {
      commission: formatted,
    });
  }

  async markAsPaid(
    id: string,
    paymentReference?: string,
    paymentMode = 'NEFT/RTGS/IMPS',
    user?: any,
    extra: any = {},
  ) {
    const comm = await this.prisma.commission.findFirst({
      where: { OR: [{ id }, { commissionCode: id }], deletedAt: null },
      include: { beneficiary: true },
    });
    if (!comm) throw new NotFoundException('Commission not found');

    if (extra.version !== undefined && Number(extra.version) !== comm.version) {
      throw new ConflictException(
        'Commission record modified by another user. Please refresh and retry.',
      );
    }

    const ref =
      paymentReference ||
      extra.payment_reference ||
      extra.utr ||
      `UTR-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`;
    const paidOn = extra.paid_on || extra.paidOn ? new Date(extra.paid_on || extra.paidOn) : new Date();
    const payoutTotal =
      Number(comm.jrAmount || 0) + Number(comm.srAmount || 0) || Number(comm.amount || 0);

    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedRows = await tx.commission.updateMany({
        where: { id: comm.id, version: comm.version },
        data: {
          status: CommissionStatus.paid_out,
          paymentReference: ref,
          paymentMode,
          paidOn,
          paidAt: paidOn,
          version: { increment: 1 },
        },
      });
      if (updatedRows.count === 0) {
        throw new ConflictException('Concurrent payout update conflict');
      }

      const payCount = await tx.payment.count();
      await tx.payment.create({
        data: {
          paymentCode: `PAY-2026-${String(payCount + 1).padStart(4, '0')}`,
          commissionId: comm.id,
          amount: payoutTotal,
          utrNumber: ref,
          paymentMode,
          recordedById: user?.id || null,
          paidAt: paidOn,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user?.id || null,
          userName: user?.fullName || 'Super Admin',
          userRole: user?.role || 'super_admin',
          action: 'UPDATE',
          module: 'commission',
          entity: 'Commission',
          entityId: comm.id,
          oldValue: { status: comm.status },
          newValue: { status: 'paid_out', utrNumber: ref, payoutTotal },
          details: { commissionCode: comm.commissionCode, utrNumber: ref },
        },
      });

      return tx.commission.findUnique({
        where: { id: comm.id },
        include: { beneficiary: true, school: true, lead: true, admission: { include: { school: true, lead: true } } },
      });
    });

    if (comm.beneficiaryId && this.notifications) {
      await this.notifications
        .notifyUser({
          userId: comm.beneficiaryId,
          type: 'commission_paid',
          title: 'Commission Payout Settled',
          message: `Commission ${comm.commissionCode} payout settled (UTR: ${ref}).`,
          relatedEntityId: comm.id,
          relatedEntityType: 'Commission',
          link: '/commissions',
        })
        .catch(() => undefined);
    }

    const formatted = this.formatCommission(updated);
    return apiEnvelope(formatted, 'Commission payout recorded successfully', {
      commission: formatted,
    });
  }

  /**
   * Commission Reversal + Self-Relating Adjustment Ledger + 90-Day FNF Clawback Rule
   */
  async reverseCommission(
    id: string,
    reason?: string,
    user?: any,
    alreadyPaidOverride?: boolean,
  ) {
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) {
      throw new BadRequestException(
        'Reversal reason is mandatory and must be at least 5 characters.',
      );
    }

    const comm = await this.prisma.commission.findFirst({
      where: { OR: [{ id }, { commissionCode: id }], deletedAt: null },
      include: { beneficiary: true, admission: true },
    });
    if (!comm) throw new NotFoundException('Commission not found');

    if (['reversed', 'REVERSED'].includes(String(comm.status))) {
      throw new BadRequestException('Commission has already been reversed');
    }

    const originalAmount = Number(comm.originalAmount || comm.amount || 0);
    const jrOriginal = Number(comm.jrAmount || 0);
    const srOriginal = Number(comm.srAmount || 0);

    const wasPaid =
      alreadyPaidOverride === true ||
      Boolean(comm.paidOn || comm.paidAt) ||
      ['paid_out', 'PAID'].includes(String(comm.status));

    // Check 90-day FNF window on resigned/suspended beneficiary
    let fnfFlag = wasPaid ? 'deduct_next_payout' : 'cancelled_before_payout';
    let fnfStatus = wasPaid ? 'pending_deduction' : 'closed_zero';
    if (comm.beneficiary && (comm.beneficiary.status === 'suspended' || comm.beneficiary.fnfDate)) {
      const daysSinceResign = comm.beneficiary.fnfDate
        ? Math.floor((Date.now() - new Date(comm.beneficiary.fnfDate).getTime()) / 86400000)
        : 0;
      fnfFlag = daysSinceResign <= (comm.fnfPeriodDays || 90)
        ? 'clawback_fnf_within_90d'
        : 'fnf_period_expired_writeoff';
      fnfStatus = daysSinceResign <= (comm.fnfPeriodDays || 90) ? 'fnf_hold' : 'writeoff';
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedCount = await tx.commission.updateMany({
        where: { id: comm.id, version: comm.version },
        data: {
          status: CommissionStatus.reversed,
          originalAmount,
          amount: 0,
          netProfit: 0,
          isReversal: true,
          reversalReason: cleanReason,
          reversedById: user?.id || null,
          reversedAt: new Date(),
          fnfFlag,
          fnfStatus,
          version: { increment: 1 },
        },
      });
      if (updatedCount.count === 0) {
        throw new ConflictException('Concurrent commission modification conflict');
      }

      const updatedOriginal = await tx.commission.findUnique({
        where: { id: comm.id },
        include: { beneficiary: true, school: true, lead: true, admission: { include: { school: true, lead: true } } },
      });

      let adjustmentEntry: any = null;
      if (wasPaid) {
        const adjCode = await this.nextCommissionCode(tx);
        const totalClawback = jrOriginal + srOriginal > 0 ? jrOriginal + srOriginal : originalAmount;
        adjustmentEntry = await tx.commission.create({
          data: {
            commissionCode: adjCode,
            admissionId: comm.admissionId,
            leadId: comm.leadId,
            schoolId: comm.schoolId,
            parentCommissionId: comm.id,
            schoolName: comm.schoolName,
            studentName: comm.studentName,
            parentName: comm.parentName,
            beneficiaryId: comm.beneficiaryId,
            beneficiaryName: comm.beneficiaryName,
            beneficiaryType: 'REVERSAL_ADJUSTMENT',
            beneficiaryRole: comm.beneficiaryRole,
            teamId: comm.teamId,
            originalAmount,
            amount: -Math.abs(totalClawback),
            jrAmount: -Math.abs(jrOriginal),
            jrName: comm.jrName,
            srAmount: -Math.abs(srOriginal),
            srName: comm.srName,
            netProfit: -Math.abs(totalClawback),
            status: CommissionStatus.adjusted,
            isReversal: true,
            reversalReason: `Clawback Adjustment (${comm.commissionCode}): ${cleanReason}`,
            reversedById: user?.id || null,
            reversedAt: new Date(),
            fnfFlag,
            fnfPeriodDays: comm.fnfPeriodDays || 90,
            fnfStatus,
          },
          include: { beneficiary: true, school: true, lead: true },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: user?.id || null,
          userName: user?.fullName || 'Super Admin',
          userRole: user?.role || 'super_admin',
          action: 'REVERSE',
          module: 'commission',
          entity: 'Commission',
          entityId: comm.id,
          oldValue: {
            commissionCode: comm.commissionCode,
            status: comm.status,
            amount: originalAmount,
          },
          newValue: {
            status: 'reversed',
            amount: 0,
            wasPaid,
            fnfFlag,
            adjustmentId: adjustmentEntry?.commissionCode || null,
          },
          details: {
            commissionCode: comm.commissionCode,
            originalAmount,
            reason: cleanReason,
          },
          isSpecialFlag: true,
        },
      });

      return { updatedOriginal, adjustmentEntry };
    }, { maxWait: 15000, timeout: 45000 });

    if (comm.beneficiaryId && this.notifications) {
      await this.notifications
        .notifyUser({
          userId: comm.beneficiaryId,
          type: 'commission_reversed',
          title: 'Commission Reversal Notice',
          message: `Commission ${comm.commissionCode} (₹${originalAmount.toLocaleString('en-IN')}) reversed. Reason: ${cleanReason}`,
          relatedEntityId: comm.id,
          relatedEntityType: 'Commission',
          link: '/commissions',
        })
        .catch(() => undefined);
    }

    const formattedOrig = this.formatCommission(result.updatedOriginal);
    const formattedAdj = result.adjustmentEntry
      ? this.formatCommission(result.adjustmentEntry)
      : null;

    return apiEnvelope(
      {
        commission: formattedOrig,
        adjustmentEntry: formattedAdj,
        wasPaid,
        fnfFlag,
      },
      wasPaid
        ? 'Commission reversed and negative FNF adjustment entry created.'
        : 'Commission reversed cleanly and zeroed in ledger.',
      {
        commission: formattedOrig,
        adjustmentEntry: formattedAdj,
      },
    );
  }

  async createAdjustment(id: string, body: any, user?: any) {
    const parent = await this.prisma.commission.findFirst({
      where: { OR: [{ id }, { commissionCode: id }], deletedAt: null },
    });
    if (!parent) throw new NotFoundException('Parent commission not found');

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      throw new BadRequestException('Adjustment amount must be non-zero');
    }
    const reason = String(body.reason || 'Manual commission adjustment').trim();

    const code = await this.nextCommissionCode();
    const created = await this.prisma.commission.create({
      data: {
        commissionCode: code,
        admissionId: parent.admissionId,
        leadId: parent.leadId,
        schoolId: parent.schoolId,
        parentCommissionId: parent.id,
        schoolName: parent.schoolName,
        studentName: parent.studentName,
        parentName: parent.parentName,
        beneficiaryId: parent.beneficiaryId,
        beneficiaryName: parent.beneficiaryName,
        beneficiaryType: 'MANUAL_ADJUSTMENT',
        beneficiaryRole: parent.beneficiaryRole,
        teamId: parent.teamId,
        originalAmount: Math.abs(amount),
        amount,
        jrAmount: Number(body.jrAmount ?? 0),
        jrName: parent.jrName,
        srAmount: Number(body.srAmount ?? 0),
        srName: parent.srName,
        netProfit: amount - Number(body.jrAmount ?? 0) - Number(body.srAmount ?? 0),
        status: CommissionStatus.adjusted,
        isReversal: amount < 0,
        reversalReason: reason,
        reversedById: user?.id || null,
        reversedAt: new Date(),
        fnfFlag: body.fnfFlag || body.fnf_flag || 'manual_adjustment',
      },
      include: { beneficiary: true, school: true, lead: true, admission: true },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user?.id || null,
        userName: user?.fullName || 'Super Admin',
        userRole: user?.role || 'super_admin',
        action: 'CREATE',
        module: 'commission',
        entity: 'Commission',
        entityId: created.id,
        details: {
          parentCommissionId: parent.id,
          parentCode: parent.commissionCode,
          adjustmentCode: code,
          amount,
          reason,
        },
        isSpecialFlag: true,
      },
    });

    const formatted = this.formatCommission(created);
    return apiEnvelope(formatted, 'Commission adjustment recorded', {
      commission: formatted,
    });
  }

  async addManualCommission(dto: any, user: any) {
    const rawSplits: Array<{
      role?: string;
      userId?: string;
      staffName?: string;
      amount?: number;
    }> = Array.isArray(dto.splits)
      ? dto.splits.filter((s: any) => Number(s?.amount || 0) > 0)
      : [];

    const isMultiSplit = rawSplits.length > 0;
    const allUsers = await this.prisma.user.findMany({ include: { team: true } });

    const resolveStaffUser = (userId?: string, name?: string, roleHint?: string) => {
      if (userId) {
        const byId = allUsers.find((u) => u.id === userId);
        if (byId) return byId;
      }
      if (name) {
        const q = String(name).trim().toLowerCase();
        const byName = allUsers.find(
          (u) =>
            String(u.fullName || '').toLowerCase().includes(q) ||
            String(u.email || '').toLowerCase().includes(q),
        );
        if (byName) return byName;
      }
      const isMgrHint = String(roleHint || '').toLowerCase().includes('manager');
      return (
        allUsers.find((u) =>
          isMgrHint
            ? String(u.role).toLowerCase().includes('manager')
            : String(u.role).toLowerCase().includes('counsellor'),
        ) || allUsers[0]
      );
    };

    let jrAmount = 0;
    let srAmount = 0;
    const jrNames: string[] = [];
    const srNames: string[] = [];
    let primaryStaff: any = null;
    let totalAmount = 0;
    let finalStaffName = '';
    let isManagerPrimary = false;

    if (isMultiSplit) {
      for (const sp of rawSplits) {
        const amt = Number(sp.amount || 0);
        if (amt <= 0) continue;
        const rLow = String(sp.role || 'counsellor').toLowerCase();
        const isMgr = rLow.includes('manager');
        const resolved = resolveStaffUser(sp.userId, sp.staffName, rLow);
        if (!primaryStaff && resolved) {
          primaryStaff = resolved;
          isManagerPrimary = isMgr;
        }
        const label = String(sp.staffName || resolved?.fullName || (isMgr ? 'Manager' : 'Counsellor')).trim();
        if (isMgr) {
          srAmount += amt;
          if (label && !srNames.includes(label)) srNames.push(label);
        } else {
          jrAmount += amt;
          if (label && !jrNames.includes(label)) jrNames.push(label);
        }
      }
      totalAmount = jrAmount + srAmount;
      if (totalAmount <= 0) {
        throw new BadRequestException('Total commission amount must be greater than zero.');
      }
      if (!primaryStaff) primaryStaff = allUsers[0];
      finalStaffName = [...jrNames, ...srNames].join(' & ') || primaryStaff?.fullName || 'Staff';
    } else {
      const targetUserId = dto.beneficiaryId || dto.beneficiaryUserId;
      primaryStaff = resolveStaffUser(
        targetUserId,
        dto.beneficiaryName || dto.staffName,
        dto.role || dto.beneficiaryType,
      );
      totalAmount = Number(dto.amount || 0);
      if (totalAmount <= 0) {
        throw new BadRequestException('Commission amount must be greater than zero.');
      }
      const beneficiaryType = String(dto.role || dto.beneficiaryType || 'counsellor').toLowerCase();
      isManagerPrimary =
        beneficiaryType === 'manager' || String(primaryStaff?.role || '').toLowerCase().includes('manager');
      finalStaffName = dto.beneficiaryName || primaryStaff?.fullName || 'Staff';
      jrAmount = isManagerPrimary ? 0 : totalAmount;
      srAmount = isManagerPrimary ? totalAmount : 0;
      if (jrAmount > 0) jrNames.push(finalStaffName);
      if (srAmount > 0) srNames.push(finalStaffName);
    }

    if (!primaryStaff) {
      throw new BadRequestException('No staff user available in the system.');
    }

    const staff = primaryStaff;
    const amount = totalAmount;
    const isManager = isManagerPrimary;

    // Find or create an admission link
    let admission: any = null;
    if (dto.admissionId) {
      admission = await this.prisma.admission.findUnique({ where: { id: dto.admissionId } });
    }
    if (!admission) {
      admission = await this.prisma.admission.findFirst({
        orderBy: { createdAt: 'desc' },
      });
    }
    if (!admission) {
      const lead = await this.prisma.lead.findFirst();
      const school = await this.prisma.school.findFirst();
      if (!lead || !school) {
        throw new BadRequestException('Database requires at least one Lead and School to record commission.');
      }
      admission = await this.prisma.admission.create({
        data: {
          admissionNumber: `ADM-${Date.now().toString().slice(-6)}`,
          receiptNumber: `REC-${Date.now().toString().slice(-6)}`,
          leadId: lead.id,
          schoolId: school.id,
          counsellorId: staff.id,
          managerId: staff.managerId || null,
          studentName: dto.studentName || lead.studentName || 'Student',
          parentName: dto.parentName || lead.parentName || 'Parent',
          schoolName: dto.schoolName || school.name || 'Uttarakhand Boarding School',
          admissionClass: 'Class 9',
          academicYear: '2026-2027',
          feeAgreed: amount,
          status: 'confirmed',
          stage: 'confirmed',
        },
      });
    }

    const code = await this.nextCommissionCode();
    const rawStatus = String(dto.status || 'pending').toLowerCase();
    let status: CommissionStatus = CommissionStatus.pending;
    let paidAt: Date | null = null;
    let paidOn: Date | null = null;
    let approvedAt: Date | null = null;
    let approvedById: string | null = null;

    if (rawStatus === 'paid' || rawStatus === 'paid_out') {
      status = CommissionStatus.paid_out;
      paidAt = new Date();
      paidOn = new Date();
      approvedAt = new Date();
      approvedById = user?.id || null;
    } else if (rawStatus === 'approved' || rawStatus === 'received') {
      status = CommissionStatus.received;
      approvedAt = new Date();
      approvedById = user?.id || null;
    }

    const jrName = jrNames.length > 0 ? jrNames.join(', ') : null;
    const srName = srNames.length > 0 ? srNames.join(', ') : null;
    const resolvedBeneficiaryType =
      jrAmount > 0 && srAmount > 0
        ? 'MULTI_ROLE_SPLIT'
        : srAmount > 0
          ? 'MANAGER_MANUAL'
          : 'COUNSELLOR_MANUAL';

    const created = await this.prisma.commission.create({
      data: {
        commissionCode: code,
        admissionId: admission.id,
        leadId: admission.leadId,
        schoolId: admission.schoolId,
        schoolName: dto.schoolName || admission.schoolName || 'Partner School',
        studentName: dto.studentName || admission.studentName || 'Student',
        parentName: dto.parentName || admission.parentName || 'Parent',
        beneficiaryId: staff.id,
        beneficiaryName: finalStaffName,
        beneficiaryType: resolvedBeneficiaryType,
        beneficiaryRole: staff.role,
        teamId: staff.teamId || admission.teamId || null,
        originalAmount: amount,
        amount: amount,
        jrAmount,
        jrName,
        srAmount,
        srName,
        netProfit: 0,
        status,
        ruleVersion: 1,
        paidAt,
        paidOn,
        approvedAt,
        approvedById,
        paymentReference: dto.paymentReference || null,
        paymentMode: dto.paymentMode || 'NEFT/IMPS',
      },
      include: {
        beneficiary: true,
        school: true,
        lead: true,
        admission: true,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user?.id || null,
        userName: user?.fullName || 'Super Admin',
        userRole: user?.role || 'super_admin',
        action: 'CREATE',
        module: 'commission',
        entity: 'Commission',
        entityId: created.id,
        details: {
          manual: true,
          multiRoleSplit: isMultiSplit,
          beneficiary: finalStaffName,
          beneficiaryType: resolvedBeneficiaryType,
          jrAmount,
          jrName,
          srAmount,
          srName,
          amount,
          status,
          code,
          notes: dto.notes || '',
        },
        isSpecialFlag: true,
      },
    });

    const formatted = this.formatCommission(created);
    return apiEnvelope(
      formatted,
      `Commission of ₹${amount.toLocaleString('en-IN')} added for ${finalStaffName}`,
      {
        commission: formatted,
      },
    );
  }
}
