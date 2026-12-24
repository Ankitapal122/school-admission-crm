import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { normalizeCanonicalRole } from '../../common/utils/crm.utils';
import * as XLSX from 'xlsx';

@Injectable()
export class SchoolsService {
  private readonly listCache = new Map<string, { data: any; expiresAt: number }>();

  public clearCache() {
    this.listCache.clear();
  }

  async togglePartner(id: string, isPartnerInput: any, actor: any) {
    const existing = await this.prisma.school.findFirst({
      where: { OR: [{ id }, { schoolCode: id }], deletedAt: null },
    });
    if (!existing) throw new NotFoundException('School not found.');
    const nextVal =
      typeof isPartnerInput === 'boolean' ? isPartnerInput : !Boolean(existing.isPartner);
    const updated = await this.prisma.school.update({
      where: { id: existing.id },
      data: { isPartner: nextVal },
    });
    this.clearCache();
    await this.prisma.auditLog
      .create({
        data: {
          userId: actor?.id,
          userName: actor?.fullName || 'Staff',
          userRole: normalizeCanonicalRole(actor?.role),
          action: 'UPDATE',
          module: 'schools',
          entity: 'School',
          entityId: updated.id,
          newValue: { name: updated.name, isPartner: nextVal },
        },
      })
      .catch(() => {});
    return updated;
  }

  async getSchoolDossier(id: string, actor?: any) {
    const school = await this.findOne(id);
    const actorRole = normalizeCanonicalRole(actor?.role);
    const isAdmin = actorRole === 'SUPER_ADMIN';
    const actorId = actor?.id ? String(actor.id) : '';
    const actorNameLower = String(actor?.fullName || '').trim().toLowerCase();

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTodayMs = startOfToday.getTime();
    const startOfYesterdayMs = startOfTodayMs - 24 * 60 * 60 * 1000;

    const dossierLeadSelect = {
      id: true,
      leadNumber: true,
      academicYear: true,
      admissionSession: true,
      studentName: true,
      studentGender: true,
      applyingForGrade: true,
      classGrade: true,
      previousClassPercentage: true,
      parentName: true,
      fatherName: true,
      fatherOccupation: true,
      motherName: true,
      motherOccupation: true,
      guardianMobile: true,
      parentPhone: true,
      alternateMobile: true,
      whatsappNumber: true,
      parentEmail: true,
      preferredContactTime: true,
      city: true,
      preferredLocation: true,
      boardingPreference: true,
      annualBudget: true,
      budgetMin: true,
      budgetMax: true,
      preferredBoard: true,
      leadSource: true,
      sourceDetail: true,
      status: true,
      score: true,
      scoreBreakdown: true,
      notes: true,
      parentRequirements: true,
      remarksJson: true,
      version: true,
      createdAt: true,
      assignedManager: { select: { id: true, fullName: true } },
      assignedCounsellor: { select: { id: true, fullName: true } },
    };

    const [shortlists, sentRemarks, tours, admissions] = await Promise.all([
      this.prisma.shortlist
        .findMany({
          where: { schoolId: school.id },
          include: {
            lead: {
              select: dossierLeadSelect,
            },
            addedBy: { select: { id: true, fullName: true, role: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 250,
        })
        .catch(() => []),
      this.prisma.leadRemark
        .findMany({
          where: {
            AND: [
              { content: { contains: 'Sent Parent & Student Details to School', mode: 'insensitive' } },
              { content: { contains: school.name, mode: 'insensitive' } },
            ],
          },
          include: {
            lead: {
              select: dossierLeadSelect,
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 250,
        })
        .catch(() => []),
      this.prisma.schoolTour
        .findMany({
          where: {
            OR: [
              { schoolId: school.id },
              { schoolName: { equals: school.name, mode: 'insensitive' } },
            ],
          },
          include: {
            lead: {
              select: {
                id: true,
                leadNumber: true,
                studentName: true,
                fatherName: true,
                parentName: true,
                parentPhone: true,
                applyingForGrade: true,
                assignedManager: { select: { id: true, fullName: true } },
              },
            },
          },
          orderBy: { scheduledAt: 'desc' },
          take: 250,
        })
        .catch(() => []),
      this.prisma.admission
        .findMany({
          where: { schoolId: school.id },
          include: {
            lead: {
              select: {
                id: true,
                leadNumber: true,
                studentName: true,
                fatherName: true,
                parentName: true,
                parentPhone: true,
                assignedManager: { select: { id: true, fullName: true } },
                assignedCounsellor: { select: { id: true, fullName: true } },
              },
            },
            installments: { orderBy: { installmentNumber: 'asc' } },
            manager: { select: { id: true, fullName: true } },
            counsellor: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 250,
        })
        .catch(() => []),
    ]);

    // Merge Shortlists + Direct WhatsApp-to-School referrals (deduplicated per lead)
    const leadsMap = new Map<string, any>();
    sentRemarks.forEach((r: any) => {
      if (!r.lead?.id) return;
      const ts = new Date(r.createdAt).getTime();
      leadsMap.set(r.lead.id, {
        id: r.id,
        leadId: r.lead.id,
        leadNumber: r.lead.leadNumber || '—',
        studentName: r.lead.studentName || 'Student',
        parentName: r.lead.parentName || r.lead.fatherName || r.lead.motherName || 'Parent',
        fatherName: r.lead.fatherName || r.lead.parentName || '—',
        mobile: r.lead.parentPhone || '—',
        altPhone: r.lead.alternateMobile || '',
        classGrade: r.lead.applyingForGrade || '—',
        status: r.lead.status || 'new',
        sentById: r.userId || r.lead.assignedManager?.id || null,
        assignedManagerId: r.lead.assignedManager?.id || null,
        assignedCounsellorId: r.lead.assignedCounsellor?.id || null,
        sentBy: r.userName || r.lead.assignedManager?.fullName || 'Manager',
        assignedCounsellor: r.lead.assignedCounsellor?.fullName || '—',
        channel: 'Shared with School',
        notes: 'Sent via WhatsApp to School',
        sentAt: r.createdAt,
        isToday: ts >= startOfTodayMs,
        isYesterday: ts >= startOfYesterdayMs && ts < startOfTodayMs,
        lead: r.lead,
      });
    });
    shortlists.forEach((sl: any) => {
      if (!sl.lead?.id || leadsMap.has(sl.lead.id)) return;
      const ts = new Date(sl.createdAt).getTime();
      leadsMap.set(sl.lead.id, {
        id: sl.id,
        leadId: sl.lead.id,
        leadNumber: sl.lead.leadNumber || '—',
        studentName: sl.lead.studentName || 'Student',
        parentName: sl.lead.parentName || sl.lead.fatherName || sl.lead.motherName || 'Parent',
        fatherName: sl.lead.fatherName || sl.lead.parentName || '—',
        mobile: sl.lead.parentPhone || '—',
        altPhone: sl.lead.alternateMobile || '',
        classGrade: sl.lead.applyingForGrade || '—',
        status: sl.lead.status || 'new',
        sentById: sl.addedBy?.id || sl.lead.assignedManager?.id || null,
        assignedManagerId: sl.lead.assignedManager?.id || null,
        assignedCounsellorId: sl.lead.assignedCounsellor?.id || null,
        sentBy: sl.addedBy?.fullName || sl.lead.assignedManager?.fullName || 'Manager',
        assignedCounsellor: sl.lead.assignedCounsellor?.fullName || '—',
        channel: 'Shortlisted',
        notes: sl.notes || 'Shortlisted for parent',
        sentAt: sl.createdAt,
        isToday: ts >= startOfTodayMs,
        isYesterday: ts >= startOfYesterdayMs && ts < startOfTodayMs,
        lead: sl.lead,
      });
    });
    const allLeadsSent = Array.from(leadsMap.values()).sort(
      (a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime(),
    );

    // If Manager / Counsellor (not Admin), scope strictly to leads THEY sent or own
    const leadsSent = isAdmin
      ? allLeadsSent
      : allLeadsSent.filter((row) => {
          if (actorId && (row.sentById === actorId || row.assignedManagerId === actorId || row.assignedCounsellorId === actorId)) {
            return true;
          }
          if (actorNameLower && String(row.sentBy || '').trim().toLowerCase() === actorNameLower) {
            return true;
          }
          return false;
        });

    // Build Manager & Counsellor Dispatch Tracker (Today vs Yesterday)
    const staffMap = new Map<string, { name: string; role: string; todayCount: number; yesterdayCount: number; totalCount: number }>();
    const bumpStaff = (name: string, role: string, isToday: boolean, isYesterday: boolean) => {
      const clean = String(name || '').trim();
      if (!clean || clean === '—') return;
      const key = `${role}:${clean.toLowerCase()}`;
      const existing = staffMap.get(key) || { name: clean, role, todayCount: 0, yesterdayCount: 0, totalCount: 0 };
      existing.totalCount += 1;
      if (isToday) existing.todayCount += 1;
      if (isYesterday) existing.yesterdayCount += 1;
      staffMap.set(key, existing);
    };
    leadsSent.forEach((row) => {
      bumpStaff(row.sentBy, 'Manager', row.isToday, row.isYesterday);
      bumpStaff(row.assignedCounsellor, 'Counsellor', row.isToday, row.isYesterday);
    });
    const staffPerformance = Array.from(staffMap.values()).sort((a, b) => b.totalCount - a.totalCount);

    const parseConCallFeedback = (raw?: string | null) => {
      if (!raw) return null;
      const str = String(raw).trim();
      try {
        if (str.startsWith('CONCALL_JSON:')) {
          return JSON.parse(str.slice('CONCALL_JSON:'.length));
        }
        if (str.startsWith('{') && str.endsWith('}')) {
          return JSON.parse(str);
        }
      } catch {}
      return { notes: str, parentFeedback: str, schoolFeedback: '' };
    };

    const allFormattedVisits = tours.map((t: any) => {
      const ts = new Date(t.scheduledAt || t.createdAt).getTime();
      const isConCall = t.tourType === 'CONFERENCE_CALL';
      const ccMeta = isConCall ? parseConCallFeedback(t.postTourFeedback) : null;
      return {
        id: t.id,
        leadId: t.leadId,
        leadNumber: t.lead?.leadNumber || '—',
        studentName: t.lead?.studentName || 'Student',
        parentName: t.lead?.fatherName || t.lead?.parentName || 'Parent',
        mobile: t.lead?.parentPhone || '—',
        rawTourType: t.tourType,
        tourType: isConCall
          ? 'Conference Call (Con Call)'
          : t.tourType === 'VISIT_PHYSICAL'
          ? 'Offline Campus Visit'
          : t.tourType === 'RESCHEDULED'
          ? 'Revisit / Reschedule'
          : 'Online Zoom Tour',
        scheduledAt: t.scheduledAt,
        status: t.status || 'SCHEDULED',
        managerId: t.lead?.assignedManager?.id || null,
        managerName: t.lead?.assignedManager?.fullName || 'Manager',
        feedback: t.postTourFeedback || '',
        conCallMode: ccMeta?.conCallMode || null,
        parentFeedback: ccMeta?.parentFeedback || '',
        schoolFeedback: ccMeta?.schoolFeedback || '',
        outcome: ccMeta?.outcome || null,
        inlineVisit: ccMeta?.visit || null,
        isToday: ts >= startOfTodayMs || new Date(t.createdAt).getTime() >= startOfTodayMs,
      };
    });
    const myLeadIds = new Set(leadsSent.map((l) => l.leadId));
    const formattedVisits = isAdmin
      ? allFormattedVisits
      : allFormattedVisits.filter(
          (v) =>
            (actorId && v.managerId === actorId) ||
            (v.leadId && myLeadIds.has(v.leadId)) ||
            (actorNameLower && String(v.managerName || '').trim().toLowerCase() === actorNameLower),
        );
    const conCalls = formattedVisits.filter((v) => v.rawTourType === 'CONFERENCE_CALL');
    const uniqueConCallParents = new Set(conCalls.map((c) => c.leadId || c.mobile || c.studentName)).size;

    const scopedAdmissions = isAdmin
      ? admissions
      : admissions.filter(
          (adm: any) =>
            (actorId &&
              (adm.manager?.id === actorId ||
                adm.counsellor?.id === actorId ||
                adm.lead?.assignedManager?.id === actorId ||
                adm.lead?.assignedCounsellor?.id === actorId)) ||
            (adm.leadId && myLeadIds.has(adm.leadId)),
        );

    const feePayments: any[] = [];
    const paidLeadIds = new Set<string>();
    let totalFeePaidAmount = 0;

    scopedAdmissions.forEach((adm: any) => {
      const sName = adm.studentName || adm.lead?.studentName || 'Student';
      const pName = adm.parentName || adm.lead?.fatherName || adm.lead?.parentName || 'Parent';
      const phone = adm.lead?.parentPhone || '—';
      const lNum = adm.lead?.leadNumber || adm.admissionNumber || '—';
      const mgr = adm.manager?.fullName || adm.counsellor?.fullName || 'Manager';

      if (Array.isArray(adm.installments) && adm.installments.length > 0) {
        adm.installments.forEach((inst: any) => {
          const isPaid = String(inst.status || '').toUpperCase() === 'PAID';
          const amt = Number(inst.amount || 0);
          if (isPaid) {
            totalFeePaidAmount += amt;
            if (adm.leadId) paidLeadIds.add(adm.leadId);
          }
          feePayments.push({
            id: inst.id,
            leadNumber: lNum,
            studentName: sName,
            parentName: pName,
            mobile: phone,
            title: inst.title || `Installment #${inst.installmentNumber}`,
            amount: amt,
            status: String(inst.status || 'PENDING').toUpperCase(),
            paymentMode: inst.paymentMode || '—',
            utrNumber: inst.utrNumber || '—',
            paidAt: inst.paidAt || inst.dueDate,
            managerName: mgr,
          });
        });
      } else {
        const isPaid = ['admitted', 'enrolled', 'fee_paid', 'confirmed'].includes(
          String(adm.stage || adm.status || '').toLowerCase(),
        );
        const amt = Number(adm.feeAgreed || 0);
        if (isPaid && amt > 0) {
          totalFeePaidAmount += amt;
          if (adm.leadId) paidLeadIds.add(adm.leadId);
        }
        feePayments.push({
          id: adm.id,
          leadNumber: lNum,
          studentName: sName,
          parentName: pName,
          mobile: phone,
          title: `Admission (${adm.admissionClass || 'Class'})`,
          amount: amt,
          status: isPaid ? 'PAID' : String(adm.stage || 'APPLIED').toUpperCase(),
          paymentMode: '—',
          utrNumber: adm.receiptNumber || '—',
          paidAt: adm.updatedAt || adm.createdAt,
          managerName: mgr,
        });
      }
    });

    const visitsCompleted = formattedVisits.filter((v) => String(v.status).toUpperCase() === 'COMPLETED').length;
    const visitsUpcoming = formattedVisits.filter((v) => String(v.status).toUpperCase() === 'SCHEDULED').length;
    const confirmedAdmissions = Math.max(paidLeadIds.size, scopedAdmissions.filter((a: any) => ['admitted', 'enrolled', 'confirmed'].includes(String(a.stage || a.status || '').toLowerCase())).length);
    const expectedCommission = confirmedAdmissions * Number(school.defaultCommission || 35000);

    return {
      school,
      scopedToManager: !isAdmin,
      summary: {
        leadsToday: leadsSent.filter((l) => l.isToday).length,
        leadsYesterday: leadsSent.filter((l) => l.isYesterday).length,
        totalLeadsSent: leadsSent.length,
        visitsToday: formattedVisits.filter((v) => v.isToday).length,
        visitsCompleted,
        visitsUpcoming,
        totalVisits: formattedVisits.length,
        totalConCalls: conCalls.length,
        completedConCalls: conCalls.filter((c) => String(c.status).toUpperCase() === 'COMPLETED').length,
        uniqueConCallParents,
        paidParentsCount: paidLeadIds.size,
        confirmedAdmissions,
        totalFeePaidAmount,
        totalAdmissions: scopedAdmissions.length,
        expectedCommission,
      },
      staffPerformance,
      leadsSent,
      visits: formattedVisits,
      conCalls,
      feePayments,
    };
  }

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private async nextSchoolCode(): Promise<string> {
    const rows: any[] = await this.prisma.$queryRawUnsafe(`SELECT nextval('seq_school_code')::bigint AS n`);
    return `SC${String(Number(rows[0]?.n || 501)).padStart(3, '0')}`;
  }

  async findAll(query: {
    city?: string;
    state?: string;
    board?: string;
    category?: string;
    status?: string;
    search?: string;
    page?: any;
    limit?: any;
  }) {
    const cacheKey = JSON.stringify({
      city: query.city || '',
      state: query.state || '',
      board: query.board || '',
      category: query.category || '',
      status: query.status || '',
      search: query.search || '',
      page: query.page || 1,
      limit: query.limit || 1500,
    });
    const cached = this.listCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    const where: any = { deletedAt: null };
    if (query.city) where.city = { contains: query.city, mode: 'insensitive' };
    if (query.state) where.state = { contains: query.state, mode: 'insensitive' };
    if (query.board) where.board = query.board;
    if (query.category) where.category = query.category;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { schoolCode: { contains: query.search, mode: 'insensitive' } },
        { city: { contains: query.search, mode: 'insensitive' } },
        { state: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(2000, Math.max(1, Number(query.limit || 1500)));
    const skip = (page - 1) * limit;

    const [schools, total, detailSummaries] = await Promise.all([
      this.prisma.school.findMany({
        where,
        orderBy: [{ rank: 'asc' }, { name: 'asc' }],
        skip,
        take: limit,
        select: {
          id: true,
          schoolCode: true,
          name: true,
          board: true,
          genderType: true,
          category: true,
          state: true,
          city: true,
          rank: true,
          rating: true,
          minFeeAnnual: true,
          maxFeeAnnual: true,
          feesDisplay: true,
          defaultCommission: true,
          jrCommission: true,
          srCommission: true,
          netProfit: true,
          paymentTermsDays: true,
          whatsappGroupId: true,
          phone: true,
          sports: true,
          hostelQuality: true,
          website: true,
          admissionsEmail: true,
          isPartner: true,
          status: true,
          classesOffered: true,
          version: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.school.count({ where }),
      this.prisma.$queryRawUnsafe<any[]>(`
        SELECT
          id,
          details->>'logo' AS logo,
          details->>'address' AS address,
          details->>'area' AS area,
          details->>'locality' AS locality,
          details->>'pincode' AS pincode,
          details->>'boarding_type' AS "boardingType",
          details->'boards' AS boards,
          details->>'classes' AS classes,
          details->>'gender' AS gender,
          details->>'founded' AS founded,
          details->>'campus_size' AS "campusSize",
          details->>'student_teacher_ratio' AS "studentTeacherRatio",
          details->>'medium' AS medium,
          details->>'reviews' AS reviews,
          details->>'verified' AS verified,
          details->>'latest_fee_session' AS "latestFeeSession",
          jsonb_array_length(COALESCE(details->'class_fees', '[]'::jsonb))::int AS "classFeesCount",
          jsonb_array_length(COALESCE(details->'images', '[]'::jsonb))::int AS "imagesCount"
        FROM "schools"
        WHERE "deleted_at" IS NULL
      `).catch(() => []),
    ]);

    const summaryMap = new Map<string, any>();
    for (const row of detailSummaries || []) {
      summaryMap.set(row.id, row);
    }

    const result = {
      schools: schools.map((s) => {
        const meta = summaryMap.get(s.id) || {};
        return {
          ...s,
          type: s.genderType,
          netProfit: Number(s.defaultCommission || 0) - Number(s.jrCommission || 0) - Number(s.srCommission || 0),
          logo: meta.logo || null,
          address: meta.address || `${s.city}, ${s.state}`,
          area: meta.area || null,
          locality: meta.locality || null,
          pincode: meta.pincode || null,
          boardingType: meta.boardingType || s.hostelQuality || 'Full Boarding',
          boards: Array.isArray(meta.boards) ? meta.boards : [s.board],
          classes: meta.classes || s.classesOffered || '1 - 12',
          gender: meta.gender || (s.genderType === 'boys' ? 'Boys' : s.genderType === 'girls' ? 'Girls' : 'Co-ed'),
          founded: meta.founded ? Number(meta.founded) : null,
          campusSize: meta.campusSize || null,
          studentTeacherRatio: meta.studentTeacherRatio || null,
          medium: meta.medium || 'English',
          reviews: meta.reviews ? Number(meta.reviews) : 0,
          verified: meta.verified !== 'false',
          latestFeeSession: meta.latestFeeSession || '2026-2027',
          classFeesCount: Number(meta.classFeesCount || 0),
          imagesCount: Number(meta.imagesCount || 0),
        };
      }),
      total,
      page,
      limit,
    };

    if (this.listCache.size > 30) {
      this.listCache.clear();
    }
    this.listCache.set(cacheKey, { data: result, expiresAt: Date.now() + 10 * 60 * 1000 });
    return result;
  }

  async findOne(idOrCode: string) {
    const school = await this.prisma.school.findFirst({
      where: { OR: [{ id: idOrCode }, { schoolCode: idOrCode }], deletedAt: null },
    });
    if (!school) throw new NotFoundException('School not found.');
    let details: any = {};
    try {
      const rows: any[] = await this.prisma.$queryRawUnsafe(
        `SELECT details FROM "schools" WHERE id = $1 LIMIT 1`,
        school.id,
      );
      details = rows[0]?.details || {};
    } catch {}
    return {
      ...school,
      type: school.genderType,
      details,
      logo: details.logo || null,
      address: details.address || `${school.city}, ${school.state}`,
      area: details.area || null,
      locality: details.locality || null,
      pincode: details.pincode || null,
      boardingType: details.boarding_type || school.hostelQuality || 'Full Boarding',
      boards: Array.isArray(details.boards) ? details.boards : [school.board],
      classes: details.classes || school.classesOffered || '1 - 12',
      gender: details.gender || (school.genderType === 'boys' ? 'Boys' : school.genderType === 'girls' ? 'Girls' : 'Co-ed'),
      founded: details.founded || null,
      campusSize: details.campus_size || null,
      studentTeacherRatio: details.student_teacher_ratio || null,
      medium: details.medium || 'English',
      academicSession: details.academic_session || 'April to March',
      reviews: Number(details.reviews || 0),
      verified: details.verified !== false,
      affiliationNo: details.affiliation_no || null,
      schoolTiming: details.school_timing || null,
      studentCount: details.student_count || null,
      teacherCount: details.teacher_count || null,
      languages: Array.isArray(details.languages) ? details.languages : ['English'],
      foodOptions: details.food_options || null,
      sourceUrl: details.source_url || null,
      latestFeeSession: details.latest_fee_session || '2026-2027',
      currentAdmissionSession: details.current_admission_session || '2026-2027',
      images: Array.isArray(details.images) ? details.images : [],
      localImages: Array.isArray(details.local_images) ? details.local_images : [],
      facilities: Array.isArray(details.facilities) ? details.facilities : school.sports || [],
      facilityGroups: details.facility_groups || {},
      classFees: Array.isArray(details.class_fees) ? details.class_fees : [],
      admissions: Array.isArray(details.admissions) ? details.admissions : [],
      about: details.about || school.description || null,
      lat: details.lat || null,
      lng: details.lng || null,
      social: details.social || {},
    };
  }

  async create(body: any, actor: any) {
    if (!body.name) throw new BadRequestException('School name is required.');
    const schoolCode = body.schoolCode || body.school_code || (await this.nextSchoolCode());
    const companyComm = Number(body.company_commission ?? body.defaultCommission ?? 35000);
    const jrComm = Number(body.jr_commission ?? body.jrCommission ?? 5000);
    const srComm = Number(body.sr_commission ?? body.srCommission ?? 7000);
    const netProfit = Math.max(0, companyComm - jrComm - srComm);
    const minFee = Number(body.fees_min ?? body.minFeeAnnual ?? 300000);
    const maxFee = Number(body.fees_max ?? body.maxFeeAnnual ?? 550000);

    const created = await this.prisma.school.create({
      data: {
        schoolCode,
        name: body.name,
        city: body.city || 'Dehradun',
        state: body.state || 'Uttarakhand',
        board: body.board || 'CBSE',
        genderType: body.type || body.genderType || 'co_ed',
        category: body.category || 'boarding',
        rank: Number(body.ranking ?? body.rank ?? 100),
        minFeeAnnual: minFee,
        maxFeeAnnual: maxFee,
        feesDisplay:
          body.feesDisplay || `₹${(minFee / 100000).toFixed(1)}L - ₹${(maxFee / 100000).toFixed(1)}L`,
        defaultCommission: companyComm,
        jrCommission: jrComm,
        srCommission: srComm,
        netProfit,
        paymentTermsDays: Number(body.payment_terms_days ?? body.paymentTermsDays ?? 30),
        whatsappGroupId: body.whatsapp_group_id || body.whatsappGroupId || `GRP-${schoolCode}`,
        phone: body.contact_person || body.phone || null,
        admissionsEmail: body.email || body.admissionsEmail || body.admissions_email || null,
        website: body.website || null,
        description: body.description || null,
        hostelQuality: body.hostelQuality || body.hostel_quality || 'Premium',
        details: body.details || (body.address || body.location || body.contactPersonName
          ? {
              address: body.address || body.location || `${body.city || ''}, ${body.state || ''}`.replace(/^,\s*|,\s*$/g, ''),
              contact_person_name: body.contactPersonName || undefined,
              phone: body.phone || undefined,
              email: body.email || body.admissionsEmail || undefined,
              website: body.website || undefined,
            }
          : undefined),
        sports: Array.isArray(body.facilities || body.sports) ? body.facilities || body.sports : ['Sports', 'Hostel'],
        classesOffered: body.classes_offered || body.classesOffered || '1-12',
        status: 'active',
        isPartner: true,
      },
    });
    this.listCache.clear();

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'CREATE',
        module: 'schools',
        entity: 'School',
        entityId: created.id,
        newValue: created,
      },
    });
    this.clearCache();
    return created;
  }

  async update(idOrCode: string, body: any, actor: any) {
    const existing = await this.findOne(idOrCode);
    const companyComm = Number(body.company_commission ?? body.defaultCommission ?? existing.defaultCommission);
    const jrComm = Number(body.jr_commission ?? body.jrCommission ?? existing.jrCommission);
    const srComm = Number(body.sr_commission ?? body.srCommission ?? existing.srCommission);
    const netProfit = Math.max(0, companyComm - jrComm - srComm);

    const normalizedBoards = Array.isArray(body.boards)
      ? body.boards.map((b: any) => String(b || '').trim()).filter(Boolean)
      : null;
    const updateData: any = {
      name: body.name ?? existing.name,
      city: body.city ?? existing.city,
      state: body.state ?? existing.state,
      board: normalizedBoards && normalizedBoards.length > 0 ? normalizedBoards.join(', ') : (body.board ?? existing.board),
      genderType: body.type ?? body.genderType ?? existing.genderType,
      category: body.category ?? existing.category,
      rank: Number(body.ranking ?? body.rank ?? existing.rank),
      rating:
        body.rating !== undefined && body.rating !== '' && !Number.isNaN(Number(body.rating))
          ? Math.min(5, Math.max(0, Number(body.rating)))
          : existing.rating,
      minFeeAnnual: Number(body.fees_min ?? body.minFeeAnnual ?? existing.minFeeAnnual),
      maxFeeAnnual: Number(body.fees_max ?? body.maxFeeAnnual ?? existing.maxFeeAnnual),
      feesDisplay: body.feesDisplay ?? body.fees_display ?? existing.feesDisplay,
      defaultCommission: companyComm,
      jrCommission: jrComm,
      srCommission: srComm,
      netProfit,
      paymentTermsDays: Number(body.payment_terms_days ?? body.paymentTermsDays ?? existing.paymentTermsDays),
      whatsappGroupId: body.whatsapp_group_id ?? body.whatsappGroupId ?? existing.whatsappGroupId,
      phone: body.contact_person ?? body.phone ?? existing.phone,
      admissionsEmail:
        body.admissionsEmail !== undefined
          ? body.admissionsEmail || null
          : body.email !== undefined
            ? body.email || null
            : existing.admissionsEmail,
      website: body.website !== undefined ? body.website || null : existing.website,
      description: body.description !== undefined ? body.description || null : existing.description,
      hostelQuality: body.hostelQuality ?? body.hostel_quality ?? existing.hostelQuality,
      sports: Array.isArray(body.facilities || body.sports)
        ? body.facilities || body.sports
        : existing.sports,
      status: body.status ?? existing.status,
      classesOffered: body.classes_offered ?? body.classesOffered ?? existing.classesOffered,
      version: { increment: 1 },
    };

    const incomingClassFees = Array.isArray(body.classFees)
      ? body.classFees
      : Array.isArray(body.class_fees)
        ? body.class_fees
        : null;

    if (
      body.address !== undefined ||
      body.reviewNotes !== undefined ||
      body.contactPerson !== undefined ||
      normalizedBoards !== null ||
      incomingClassFees !== null
    ) {
      const prevDetails =
        existing.details && typeof existing.details === 'object' ? (existing.details as Record<string, any>) : {};
      const sanitizedClassFees = incomingClassFees
        ? incomingClassFees
            .filter((cf: any) => cf && String(cf.class_name || '').trim())
            .map((cf: any) => {
              const annualFee = Math.max(0, Number(cf.annual_fee || 0));
              const oneTimeFee = Math.max(0, Number(cf.one_time_fee || 0));
              const firstYear =
                cf.first_year_total !== undefined && Number(cf.first_year_total) > 0
                  ? Number(cf.first_year_total)
                  : annualFee + oneTimeFee;
              return {
                ...cf,
                class_name: String(cf.class_name).trim(),
                fee_session: String(cf.fee_session || '2026-2027').trim(),
                annual_fee: annualFee,
                one_time_fee: oneTimeFee,
                first_year_total: firstYear,
              };
            })
        : undefined;

      updateData.details = {
        ...prevDetails,
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.contactPerson !== undefined ? { contactPerson: body.contactPerson } : {}),
        ...(normalizedBoards !== null ? { boards: normalizedBoards } : {}),
        ...(body.reviewNotes !== undefined ? { review_notes: body.reviewNotes } : {}),
        ...(sanitizedClassFees !== undefined
          ? {
              class_fees: sanitizedClassFees,
              latest_fee_session: sanitizedClassFees[0]?.fee_session || prevDetails.latest_fee_session || '2026-2027',
            }
          : {}),
      };
    }

    if (body.version !== undefined) {
      const res = await this.prisma.school.updateMany({
        where: { id: existing.id, version: Number(body.version), deletedAt: null },
        data: updateData,
      });
      if (res.count === 0) {
        throw new ConflictException('School record modified concurrently. Refresh and retry.');
      }
    } else {
      await this.prisma.school.update({ where: { id: existing.id }, data: updateData });
    }
    this.listCache.clear();

    const updated = await this.findOne(existing.id);

    if (existing.status === 'active' && updated.status === 'inactive') {
      await this.notifications.notifyRoles(['SENIOR_MANAGER', 'SUPER_ADMIN'], {
        type: 'school_deactivated',
        title: `School Deactivated: ${updated.name}`,
        message: `${updated.name} (${updated.schoolCode}) was marked inactive. New applications are blocked.`,
        relatedEntityId: updated.id,
        relatedEntityType: 'school',
      });

      // Evaluate affected leads with active applications at this deactivated school
      const affectedApps = await this.prisma.admission.findMany({
        where: { schoolId: updated.id, deletedAt: null, stage: { notIn: ['closed'] } },
        include: { lead: true },
      });
      const handledLeads = new Set<string>();
      for (const app of affectedApps) {
        if (!app.leadId || handledLeads.has(app.leadId)) continue;
        handledLeads.add(app.leadId);
        const otherActive = await this.prisma.admission.count({
          where: {
            leadId: app.leadId,
            schoolId: { not: updated.id },
            deletedAt: null,
            stage: { notIn: ['closed'] },
          },
        });
        if (otherActive > 0) continue; // Other active applications exist -> continue

        // No other active applications -> Reopen lead for alternative school & notify Manager
        await this.prisma.lead.update({
          where: { id: app.leadId },
          data: { status: 'reopened', expiryStatus: 'ACTIVE', version: { increment: 1 } },
        });
        await this.prisma.leadRemark.create({
          data: {
            leadId: app.leadId,
            userId: actor?.id || null,
            userName: actor?.fullName || 'System',
            userRole: normalizeCanonicalRole(actor?.role || 'SUPER_ADMIN'),
            content: `Reopened on ${new Date().toLocaleDateString('en-IN')} — School "${updated.name}" deactivated and no other active applications exist.`,
          },
        });
        await this.notifications.notifyRoles(['SENIOR_MANAGER', 'SUPER_ADMIN'], {
          type: 'lead_reopened',
          title: `Lead ${app.lead?.leadNumber || app.leadId} — School Deactivated, Reopened`,
          message: `Lead [${app.lead?.leadNumber || app.leadId}] (${app.lead?.studentName || 'Student'}) – school "${updated.name}" deactivated with no other active applications; marked reopened.`,
          relatedEntityId: app.leadId,
          relatedEntityType: 'lead',
          link: `/leads/${app.leadId}`,
        });
      }
    }

    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'UPDATE',
        module: 'schools',
        entity: 'School',
        entityId: existing.id,
        oldValue: existing,
        newValue: updated,
      },
    });
    this.clearCache();
    return updated;
  }

  async checkActiveApplications(idOrCode: string) {
    const school = await this.findOne(idOrCode);
    const activeCount = await this.prisma.admission.count({
      where: {
        schoolId: school.id,
        deletedAt: null,
        stage: { notIn: ['closed'] },
      },
    });
    return {
      active_applications: activeCount,
      warning:
        activeCount > 0
          ? `This school has ${activeCount} active applications. Deactivation will not affect them, but new applications will be blocked.`
          : 'No active applications found. Safe to deactivate.',
      requires_confirmation: activeCount > 0,
    };
  }

  async softDelete(idOrCode: string, actor: any) {
    const existing = await this.findOne(idOrCode);
    const updated = await this.prisma.school.update({
      where: { id: existing.id },
      data: { deletedAt: new Date(), status: 'inactive', version: { increment: 1 } },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actor.id,
        userName: actor.fullName,
        userRole: normalizeCanonicalRole(actor.role),
        action: 'DELETE',
        module: 'schools',
        entity: 'School',
        entityId: existing.id,
      },
    });
    this.clearCache();
    return updated;
  }

  async exportSchools(format = 'csv') {
    const { schools } = await this.findAll({ limit: 600 });
    const rows = schools.map((s) => ({
      Code: s.schoolCode,
      Name: s.name,
      Board: s.board,
      Type: s.genderType,
      Category: s.category,
      City: s.city,
      State: s.state,
      Rank: s.rank,
      'Min Fee': s.minFeeAnnual,
      'Max Fee': s.maxFeeAnnual,
      'Company Commission': s.defaultCommission,
      'Jr Commission': s.jrCommission,
      'Sr Commission': s.srCommission,
      'Net Profit': s.netProfit,
      Status: s.status,
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Schools');
    return XLSX.write(wb, { type: 'buffer', bookType: format === 'csv' ? 'csv' : 'xlsx' }) as Buffer;
  }
}
