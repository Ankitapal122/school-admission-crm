import {
  Injectable,
  Inject,
  Optional,
  forwardRef,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueEngineService } from '../queues/queue-engine.service';
import { WhatsappBotService } from '../communications/whatsapp-bot.service';
import {
  KANBAN_STAGES,
  matchingRoleVariants,
  normalizeCanonicalRole,
  normalizeIndianPhone,
  parseClassGrade,
  sanitizeSpreadsheetCell,
  toBlueprintLeadStatus,
  validateRealEmail,
} from '../../common/utils/crm.utils';
import {
  BLUEPRINT_MATCHING_KEYS,
  BLUEPRINT_SCORING_KEYS,
  parseAndValidateSum100Criteria,
} from './dto/weights-validation.dto';
import * as XLSX from 'xlsx';

@Injectable()
export class LeadsService implements OnModuleInit {
  private cachedScoringWeights: { map: Record<string, number>; expiresAt: number } | null = null;

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private queueEngine: QueueEngineService,
    @Optional()
    @Inject(forwardRef(() => WhatsappBotService))
    private whatsappBot?: WhatsappBotService,
  ) {}

  onModuleInit() {
    this.queueEngine.registerHandler('RECALCULATE_LEAD_SCORES', async (payload) => {
      return this.recalculateAllLeadScoresSync(payload?.requestedBy);
    });
    this.queueEngine.registerHandler('DAILY_LIFECYCLE_CHECK', async () => {
      return this.runLifecycleCycleSweep();
    });
  }

  private async nextSeqCode(seqName: string, prefix: string, pad = 6): Promise<string> {
    const rows: any[] = await this.prisma.$queryRawUnsafe(`SELECT nextval('${seqName}')::bigint AS n`);
    const num = Number(rows[0]?.n || 1);
    return `${prefix}${String(num).padStart(pad, '0')}`;
  }

  private async resolveLead(idOrNumber: string, includeDeleted = false) {
    const lead = await this.prisma.lead.findFirst({
      where: {
        OR: [{ id: idOrNumber }, { leadNumber: idOrNumber }],
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
    });
    if (!lead) {
      throw new NotFoundException(`Lead "${idOrNumber}" not found.`);
    }
    return lead;
  }

  private async buildScopeWhere(user: any): Promise<any> {
    const canon = normalizeCanonicalRole(user.role);
    if (canon === 'SUPER_ADMIN') {
      return { deletedAt: null };
    }
    if (canon === 'SENIOR_MANAGER') {
      let actorTeamId = user.teamId || null;
      if (!actorTeamId && user.id) {
        const selfRec = await this.prisma.user.findUnique({
          where: { id: user.id },
          select: { teamId: true },
        });
        actorTeamId = selfRec?.teamId || null;
      }
      const memberOr: any[] = [
        { managerId: user.id },
        { team: { managerId: user.id } },
      ];
      if (actorTeamId) memberOr.push({ teamId: actorTeamId });
      const [teamMembers, managedTeams] = await Promise.all([
        this.prisma.user.findMany({
          where: { deletedAt: null, OR: memberOr },
          select: { id: true },
        }),
        this.prisma.team.findMany({
          where: { managerId: user.id },
          select: { id: true },
        }),
      ]);
      const memberIds = Array.from(new Set([user.id, ...teamMembers.map((u) => u.id)]));
      const managedTeamIds = Array.from(
        new Set([...managedTeams.map((t) => t.id), ...(actorTeamId ? [actorTeamId] : [])]),
      );
      return {
        deletedAt: null,
        OR: [
          { assignedManagerId: user.id },
          { assignedManagerId: null },
          ...(managedTeamIds.length > 0 ? [{ teamId: { in: managedTeamIds } }] : []),
          { assignedCounsellorId: { in: memberIds } },
          { createdById: { in: memberIds } },
        ],
      };
    }
    return {
      deletedAt: null,
      OR: [{ assignedCounsellorId: user.id }, { createdById: user.id }],
    };
  }

  private parseBudgetMax(budgetRange?: string | null, min?: number | null, max?: number | null): number {
    if (max && Number.isFinite(max)) return max;
    if (min && Number.isFinite(min)) return min * 1.3;
    const raw = String(budgetRange || '').replace(/,/g, '');
    const tokens = Array.from(raw.matchAll(/(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)?/gi));
    if (tokens.length === 0) return 500000;
    const values = tokens
      .map((m) => {
        const num = parseFloat(m[1]);
        if (Number.isNaN(num)) return 0;
        return m[2] || num < 1000 ? num * 100000 : num;
      })
      .filter((v) => v > 0);
    return values.length > 0 ? Math.max(...values) : 500000;
  }

  private async getScoringWeights(): Promise<Record<string, number>> {
    if (this.cachedScoringWeights && Date.now() < this.cachedScoringWeights.expiresAt) {
      return this.cachedScoringWeights.map;
    }
    const rows = await this.prisma.leadScoringConfig.findMany().catch(() => []);
    const map: Record<string, number> = {
      budget_match: 25,
      engagement: 25,
      source_quality: 20,
      timeline_urgency: 15,
      class_demand: 15,
    };
    for (const r of rows) {
      map[r.criteriaKey] = r.weight;
    }
    this.cachedScoringWeights = { map, expiresAt: Date.now() + 300_000 };
    return map;
  }

  private parseLeadLocationFilters(lead: any): {
    cities: string[];
    states: string[];
    displayLabel: string;
    cityOnlyMode: boolean;
  } {
    const rawPref = String(lead?.preferredLocation || lead?.city_preferred || '').trim();
    const rawState = String(lead?.state || lead?.remarksJson?.state || '').trim();

    let citiesPart = rawPref;
    let parenStatePart = '';
    const parenMatch = rawPref.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
      citiesPart = parenMatch[1].trim();
      parenStatePart = parenMatch[2].trim();
    }

    // Prefer explicit state inside preferredLocation parentheses (e.g. "Patna, Gaya (Bihar)")
    // so stale remarksJson.state from a previous deleted state NEVER resurfaces!
    const stateSource = parenStatePart || rawState;
    const states = Array.from(
      new Set(
        stateSource
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );

    const lowerStates = new Set(states.map((s) => s.toLowerCase()));
    const cities = Array.from(
      new Set(
        citiesPart
          .split(',')
          .map((c) => c.trim())
          .filter((c) => Boolean(c) && !lowerStates.has(c.toLowerCase())),
      ),
    );

    // If parent specifically picked 1–3 cities (e.g. "Mumbai (Maharashtra)"), match ONLY those specific cities.
    // If they selected a full state (4+ cities or state-only), match ALL schools in that state!
    const cityOnlyMode = cities.length > 0 && cities.length <= 3;
    const displayLabel = rawPref || rawState || '';
    return { cities, states, displayLabel, cityOnlyMode };
  }

  private schoolMatchesLeadLocation(
    school: { city?: string | null; state?: string | null },
    filters: { cities: string[]; states: string[]; cityOnlyMode: boolean },
  ): boolean {
    const { cities, states, cityOnlyMode } = filters;
    if (cities.length === 0 && states.length === 0) return true;

    const sCity = String(school.city || '').toLowerCase().trim();
    const sState = String(school.state || '').toLowerCase().trim();

    const cityAliases: Record<string, string[]> = {
      bangalore: ['bangalore', 'bengaluru'],
      bengaluru: ['bangalore', 'bengaluru'],
      gurgaon: ['gurgaon', 'gurugram'],
      gurugram: ['gurgaon', 'gurugram'],
      delhi: ['delhi', 'new delhi'],
      'new delhi': ['delhi', 'new delhi'],
      mysore: ['mysore', 'mysuru'],
      mysuru: ['mysore', 'mysuru'],
      mangalore: ['mangalore', 'mangaluru'],
      mangaluru: ['mangalore', 'mangaluru'],
      pondicherry: ['pondicherry', 'puducherry'],
      puducherry: ['pondicherry', 'puducherry'],
      allahabad: ['allahabad', 'prayagraj'],
      prayagraj: ['allahabad', 'prayagraj'],
      ooty: ['ooty', 'udhagamandalam'],
      udhagamandalam: ['ooty', 'udhagamandalam'],
      belgaum: ['belgaum', 'belagavi'],
      belagavi: ['belgaum', 'belagavi'],
      mumbai: ['mumbai', 'navi mumbai', 'thane'],
    };

    const escapeRe = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cityMatches = (targetCity: string) => {
      const tc = targetCity.toLowerCase().trim();
      if (!tc) return false;
      const variants = cityAliases[tc] || [tc];
      return variants.some((v) => {
        if (sCity === v) return true;
        return new RegExp(`\\b${escapeRe(v)}\\b`, 'i').test(sCity);
      });
    };

    const stateMatches = (targetState: string) => {
      const ts = targetState.toLowerCase().trim();
      if (!ts) return false;
      if (ts === 'delhi' || ts === 'delhi ncr') {
        return (
          sState.includes('delhi') ||
          ['delhi', 'new delhi', 'noida', 'greater noida', 'gurgaon', 'gurugram', 'faridabad', 'ghaziabad', 'sonipat'].some(
            (c) => new RegExp(`\\b${escapeRe(c)}\\b`, 'i').test(sCity),
          )
        );
      }
      return sState === ts || new RegExp(`\\b${escapeRe(ts)}\\b`, 'i').test(sState);
    };

    // Strict same-state guard: when state(s) are selected, school MUST belong to one of those states!
    if (states.length > 0 && !states.some(stateMatches)) {
      return false;
    }

    if (cityOnlyMode) {
      return cities.some(cityMatches);
    }

    return states.length > 0 ? states.some(stateMatches) : cities.some(cityMatches);
  }

  async computeLeadScore(lead: any): Promise<{ score: number; breakdown: Record<string, any> }> {
    // Strict location + budget availability check:
    // 1) If 0 schools exist in the requested city/state -> Score = 0
    // 2) If schools exist in that city/state, but 0 schools fit the parent's budget -> Score = 0
    const locFilters = this.parseLeadLocationFilters(lead);
    const maxBudgetCheck = this.parseBudgetMax(lead.annualBudget, lead.budgetMin, lead.budgetMax);
    if (locFilters.cities.length > 0 || locFilters.states.length > 0) {
      const allActiveSchools = await this.prisma.school.findMany({
        where: { deletedAt: null, status: 'active' },
        select: { city: true, state: true, minFeeAnnual: true, maxFeeAnnual: true },
      });
      const locSchools = allActiveSchools.filter((s) =>
        this.schoolMatchesLeadLocation(s, locFilters),
      );
      if (locSchools.length === 0) {
        return {
          score: 0,
          breakdown: {
            budget_match: 0,
            engagement: 0,
            source_quality: 0,
            timeline_urgency: 0,
            class_demand: 0,
            location_valid: 0,
            invalid_reason: `Lead Not Valid — No schools available in School Management for ${locFilters.displayLabel}.`,
          },
        };
      }
      if (maxBudgetCheck > 0) {
        const budgetMatchesInLoc = locSchools.filter((s) => {
          const minF = Number(s.minFeeAnnual || s.maxFeeAnnual || 0);
          return minF === 0 || minF <= maxBudgetCheck * 1.15;
        });
        if (budgetMatchesInLoc.length === 0) {
          const budgetTxt = lead.annualBudget || `₹${(maxBudgetCheck / 100000).toFixed(1)}L`;
          return {
            score: 0,
            breakdown: {
              budget_match: 0,
              engagement: 0,
              source_quality: 0,
              timeline_urgency: 0,
              class_demand: 0,
              location_valid: 0,
              invalid_reason: `Lead Not Valid — No schools available in ${locFilters.displayLabel} within ${budgetTxt} budget.`,
            },
          };
        }
      }
    }

    const w = await this.getScoringWeights();
    const maxBudget = this.parseBudgetMax(lead.annualBudget, lead.budgetMin, lead.budgetMax);
    const budgetFactor = maxBudget >= 600000 ? 1 : maxBudget >= 350000 ? 0.8 : 0.55;

    const waCount = Number(lead.waSentCount || 0);
    const callCount = Number(lead.callAttempts || 0);
    const outcomeBonus = lead.lastCallOutcome === 'interested' ? 0.4 : 0;
    const engagementFactor = Math.min(1, 0.35 + (waCount + callCount) * 0.15 + outcomeBonus);

    const src = String(lead.leadSource || 'call').toLowerCase();
    const sourceFactor =
      src === 'referral' || src === 'walk_in'
        ? 1
        : src === 'website' || src === 'call'
          ? 0.8
          : 0.6;

    const session = String(lead.academicYear || lead.admissionSession || '2026-27');
    const timelineFactor = session.includes('2026') || session.includes('2025') ? 0.95 : 0.65;

    const cls = parseClassGrade(lead.classGrade || lead.applyingForGrade, 6);
    const classFactor = cls >= 5 && cls <= 11 ? 0.9 : 0.7;

    const breakdown = {
      budget_match: Math.round(w.budget_match * budgetFactor),
      engagement: Math.round(w.engagement * engagementFactor),
      source_quality: Math.round(w.source_quality * sourceFactor),
      timeline_urgency: Math.round(w.timeline_urgency * timelineFactor),
      class_demand: Math.round(w.class_demand * classFactor),
    };
    const score = Math.min(
      100,
      Object.values(breakdown).reduce((a, b) => a + b, 0),
    );
    return { score, breakdown };
  }

  private async pickAssignee(
    methodInput?: string,
    explicitAssigneeId?: string,
    context?: { source?: string | null; preferredSchoolId?: string | null; preferredLocation?: string | null },
  ): Promise<string | null> {
    if (explicitAssigneeId) return explicitAssigneeId;
    const setting = await this.prisma.systemSetting.findUnique({ where: { key: 'assignment_default' } });
    const cfg = (setting?.value as any) || { method: 'round_robin', auto_assign_on_create: false };
    const method = methodInput || (cfg.auto_assign_on_create ? cfg.method : null);
    if (!method || method === 'manual') return null;

    const counsellors = await this.prisma.user.findMany({
      where: {
        role: { in: matchingRoleVariants('COUNSELLOR') as any },
        isActive: true,
        status: 'active',
        deletedAt: null,
      },
      include: { team: { select: { id: true, name: true } } },
      orderBy: { employeeId: 'asc' },
    });
    if (counsellors.length === 0) return null;

    // Source-Based Assignment (e.g. Website -> Website Team, WhatsApp -> WhatsApp Team, Referral -> Referral Team)
    if (method === 'source_based' && context?.source) {
      const srcKey = String(context.source).toLowerCase().trim();
      const sourceMap = (cfg.source_map || {}) as Record<string, string>;
      const mappedId = sourceMap[srcKey] || sourceMap[context.source];
      if (mappedId && counsellors.some((c) => c.id === mappedId)) {
        return mappedId;
      }
      const teamMatched = counsellors.filter((c) =>
        String(c.team?.name || '').toLowerCase().includes(srcKey),
      );
      if (teamMatched.length > 0) {
        return teamMatched[0].id;
      }
    }

    // School-Based Assignment (maps preferred school or region to specialist counsellor/team)
    if (method === 'school_based' && (context?.preferredSchoolId || context?.preferredLocation)) {
      const schoolMap = (cfg.school_map || {}) as Record<string, string>;
      if (context.preferredSchoolId && schoolMap[context.preferredSchoolId]) {
        const mappedId = schoolMap[context.preferredSchoolId];
        if (counsellors.some((c) => c.id === mappedId)) return mappedId;
      }
      if (context.preferredLocation) {
        const loc = String(context.preferredLocation).toLowerCase().trim();
        const locMatched = counsellors.filter((c) =>
          String(c.team?.name || '').toLowerCase().includes(loc),
        );
        if (locMatched.length > 0) return locMatched[0].id;
      }
    }

    if (method === 'overload_balance') {
      const counts = await Promise.all(
        counsellors.map(async (c) => ({
          id: c.id,
          count: await this.prisma.lead.count({
            where: {
              assignedCounsellorId: c.id,
              deletedAt: null,
              status: { notIn: ['closed', 'merged', 'expired', 'disqualified'] },
            },
          }),
        })),
      );
      counts.sort((a, b) => a.count - b.count);
      return counts[0]?.id || counsellors[0].id;
    }

    // Default: round_robin
    const idx = Number(cfg.round_robin_pointer || 0) % counsellors.length;
    const chosen = counsellors[idx];
    await this.prisma.systemSetting.upsert({
      where: { key: 'assignment_default' },
      update: { value: { ...cfg, round_robin_pointer: idx + 1 } },
      create: { key: 'assignment_default', value: { ...cfg, round_robin_pointer: idx + 1 }, category: 'assignment' },
    });
    return chosen.id;
  }

  async findAll(query: any, user: any) {
    const baseScope = await this.buildScopeWhere(user);
    const where: any = { ...baseScope };

    if (query.status) {
      const rawStatuses = String(query.status).split(',').map((s) => s.trim());
      where.status = { in: rawStatuses };
    }
    if (query.classGrade || query.class) {
      where.classGrade = parseClassGrade(query.classGrade || query.class);
    }
    if (query.source) where.leadSource = query.source;
    if (query.board) where.preferredBoard = query.board;
    if (query.counsellor_id || query.assignedCounsellorId) {
      where.assignedCounsellorId = query.counsellor_id || query.assignedCounsellorId;
    }
    if (query.minScore || query.maxScore) {
      where.score = {};
      if (query.minScore) where.score.gte = Number(query.minScore);
      if (query.maxScore) where.score.lte = Number(query.maxScore);
    }
    if (query.date_from || query.date_to || query.old_leads_only === 'true') {
      where.createdAt = {};
      if (query.date_from) where.createdAt.gte = new Date(query.date_from);
      if (query.date_to) where.createdAt.lte = new Date(query.date_to + (query.date_to.length === 10 ? 'T23:59:59.999Z' : ''));
      if (query.old_leads_only === 'true' && !query.date_to) {
        const yesterdayEnd = new Date();
        yesterdayEnd.setHours(0, 0, 0, 0);
        where.createdAt.lt = yesterdayEnd;
      }
    }
    if (query.search) {
      const term = String(query.search).trim();
      where.AND = [
        {
          OR: [
            { leadNumber: { contains: term, mode: 'insensitive' } },
            { studentName: { contains: term, mode: 'insensitive' } },
            { parentName: { contains: term, mode: 'insensitive' } },
            { fatherName: { contains: term, mode: 'insensitive' } },
            { parentPhone: { contains: term, mode: 'insensitive' } },
            { city: { contains: term, mode: 'insensitive' } },
            { preferredLocation: { contains: term, mode: 'insensitive' } },
          ],
        },
      ];
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit || 50)));
    const skip = (page - 1) * limit;

    const [leads, total] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        include: {
          assignedCounsellor: { select: { id: true, fullName: true, employeeId: true, role: true } },
          assignedManager: { select: { id: true, fullName: true, role: true } },
          createdBy: { select: { id: true, fullName: true, role: true } },
          followUpHistory: {
            select: { id: true, changedBy: true, newDate: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: query.format === 'excel' || query.format === 'csv' ? 0 : skip,
        take: query.format === 'excel' || query.format === 'csv' ? 5000 : limit,
      }),
      this.prisma.lead.count({ where }),
    ]);

    return {
      leads,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(idOrNumber: string, user: any) {
    const lead = await this.resolveLead(idOrNumber);
    const canon = normalizeCanonicalRole(user.role);
    if (
      canon === 'COUNSELLOR' &&
      lead.assignedCounsellorId !== user.id &&
      lead.createdById !== user.id
    ) {
      throw new ForbiddenException('You can only view leads assigned to or created by you.');
    }

    const detail = await this.prisma.lead.findUnique({
      where: { id: lead.id },
      include: {
        assignedCounsellor: { select: { id: true, fullName: true, email: true, phone: true, role: true } },
        assignedManager: { select: { id: true, fullName: true, email: true, role: true } },
        createdBy: { select: { id: true, fullName: true, email: true, role: true } },
        verifiedBy: { select: { id: true, fullName: true, email: true, role: true } },
        team: { select: { id: true, name: true } },
        remarks: { orderBy: { createdAt: 'desc' } },
        shortlists: {
          where: { deletedAt: null },
          include: { school: true },
          orderBy: { priorityOrder: 'asc' },
        },
        tours: {
          include: {
            school: { select: { id: true, name: true, city: true, state: true } },
          },
          orderBy: { scheduledAt: 'desc' },
        },
        applications: {
          where: { deletedAt: null },
          include: {
            school: true,
            commissions: true,
            installments: { orderBy: { createdAt: 'asc' } },
          },
          orderBy: { createdAt: 'desc' },
        },
        commissions: {
          orderBy: { createdAt: 'desc' },
        },
        whatsappLogs: {
          include: { sender: { select: { id: true, fullName: true, role: true } } },
          orderBy: { sentAt: 'desc' },
          take: 50,
        },
        callLogs: {
          include: { caller: { select: { id: true, fullName: true, role: true } } },
          orderBy: { calledAt: 'desc' },
          take: 30,
        },
        followUpHistory: {
          include: { user: { select: { fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
        lifecycleHistory: { orderBy: { eventDate: 'desc' } },
        reopenedHistory: { orderBy: { reopenedAt: 'desc' } },
      },
    });

    const computed = await this.computeLeadScore(detail);
    return {
      ...detail,
      scoreBreakdown: computed.breakdown,
    };
  }

  async checkDuplicate(body: {
    mobile?: string;
    parentPhone?: string;
    mobile_primary?: string;
    email?: string;
    parentEmail?: string;
    studentName?: string;
    student_name?: string;
    admissionClass?: string;
    classGrade?: number;
    class?: any;
    excludeLeadId?: string;
  }) {
    const phoneInput = body.mobile || body.parentPhone || body.mobile_primary || '';
    const rawDigits = phoneInput.replace(/\D/g, '');
    const tenDigits = rawDigits.length >= 10 ? rawDigits.slice(-10) : '';
    const phoneCandidates = tenDigits
      ? [`+91${tenDigits}`, `91${tenDigits}`, tenDigits]
      : [];
    const emailInput = String(body.email || body.parentEmail || '').trim().toLowerCase();
    const studentName = (body.studentName || body.student_name || '').trim();
    const classGrade = parseClassGrade(body.classGrade ?? body.class ?? body.admissionClass, 0);

    if (!tenDigits && !emailInput && !studentName) {
      return {
        isDuplicate: false,
        is_duplicate: false,
        phoneAlreadyExists: false,
        emailAlreadyExists: false,
        matches: [],
      };
    }

    const matches = await this.prisma.lead.findMany({
      where: {
        deletedAt: null,
        status: { notIn: ['merged', 'MERGED', 'disqualified', 'LOST'] },
        ...(body.excludeLeadId ? { id: { not: body.excludeLeadId } } : {}),
        OR: [
          ...(phoneCandidates.length > 0
            ? [{ parentPhone: { in: phoneCandidates } }]
            : []),
          ...(emailInput
            ? [{ parentEmail: { equals: emailInput, mode: 'insensitive' as const } }]
            : []),
          ...(studentName
            ? [{ studentName: { equals: studentName, mode: 'insensitive' as const } }]
            : []),
        ],
      },
      select: {
        id: true,
        leadNumber: true,
        studentName: true,
        parentPhone: true,
        alternateMobile: true,
        whatsappNumber: true,
        guardianMobile: true,
        parentEmail: true,
        applyingForGrade: true,
        classGrade: true,
        status: true,
        forceExpired: true,
        createdAt: true,
        assignedCounsellor: { select: { fullName: true } },
      },
      take: 10,
    });

    const phoneMatch = matches.find((m) => {
      if (!tenDigits || !m.parentPhone) return false;
      return String(m.parentPhone).replace(/\D/g, '').slice(-10) === tenDigits;
    });

    const emailMatch = matches.find((m) => {
      if (!emailInput || !m.parentEmail) return false;
      return m.parentEmail.trim().toLowerCase() === emailInput;
    });

    return {
      isDuplicate: matches.length > 0,
      is_duplicate: matches.length > 0,
      phoneAlreadyExists: !!phoneMatch,
      phoneMatchedLead: phoneMatch
        ? {
            id: phoneMatch.id,
            leadNumber: phoneMatch.leadNumber,
            studentName: phoneMatch.studentName,
            parentPhone: phoneMatch.parentPhone,
            status: phoneMatch.status,
            counsellor: phoneMatch.assignedCounsellor?.fullName || 'Unassigned',
          }
        : null,
      emailAlreadyExists: !!emailMatch,
      emailMatchedLead: emailMatch
        ? {
            id: emailMatch.id,
            leadNumber: emailMatch.leadNumber,
            studentName: emailMatch.studentName,
            parentEmail: emailMatch.parentEmail,
            status: emailMatch.status,
            counsellor: emailMatch.assignedCounsellor?.fullName || 'Unassigned',
          }
        : null,
      matches: matches.map((m) => ({
        ...m,
        lead_id: m.leadNumber,
        match_score: 100,
      })),
    };
  }

  async checkExpiredMatch(body: any) {
    const phoneInput = body.mobile || body.mobile_primary || body.parentPhone || '';
    const normPhone = phoneInput ? normalizeIndianPhone(phoneInput, false) : null;
    const studentName = (body.studentName || body.student_name || '').trim();
    const classGrade = parseClassGrade(body.class ?? body.classGrade ?? body.admissionClass, 0);

    if (!normPhone) {
      return { has_expired_match: false, expired_lead: null };
    }

    const match = await this.prisma.lead.findFirst({
      where: {
        deletedAt: null,
        status: { in: ['expired', 'suspended'] },
        parentPhone: normPhone,
        ...(studentName ? { studentName: { contains: studentName, mode: 'insensitive' } } : {}),
        ...(classGrade > 0 ? { classGrade } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (!match) {
      return { has_expired_match: false, expired_lead: null };
    }

    const daysAgo = Math.max(
      1,
      Math.floor((Date.now() - new Date(match.updatedAt).getTime()) / 86_400_000),
    );
    const expiredSummary = {
      id: match.id,
      lead_id: match.leadNumber,
      leadNumber: match.leadNumber,
      student_name: match.studentName,
      studentName: match.studentName,
      status: match.status,
      expired_at: match.updatedAt,
      expiredAt: match.updatedAt,
      days_ago: daysAgo,
      daysAgo,
      force_expired: match.forceExpired,
      forceExpired: match.forceExpired,
    };
    return {
      has_expired_match: true,
      hasExpiredMatch: true,
      expired_lead: expiredSummary,
      expiredLead: expiredSummary,
      action_required: match.forceExpired ? 'create_new_only' : 'reopen_or_create_new',
    };
  }

  async createLead(body: any, user: any) {
    const rawPrimary =
      body.mobile_primary ||
      body.parentPhone ||
      body.fatherPhone ||
      body.mobile ||
      body.motherPhone;
    const parentPhone = normalizeIndianPhone(rawPrimary, true)!;
    const alternateMobile = normalizeIndianPhone(
      body.mobile_alternate || body.alternateMobile || body.motherPhone,
      false,
    );
    const whatsappNumber =
      normalizeIndianPhone(body.whatsapp_number || body.whatsappNumber, false) || parentPhone;
    const guardianMobile = normalizeIndianPhone(
      body.guardian_mobile || body.guardianMobile,
      false,
    );
    const parentEmail = validateRealEmail(body.email || body.parentEmail, false);

    const studentName = String(body.student_name || body.studentName || '').trim();
    if (!studentName) throw new BadRequestException('student_name is required.');

    const classGrade = parseClassGrade(
      body.class_grade ?? body.classGrade ?? body.applyingForGrade ?? body.admissionClass,
      6,
    );
    const applyingForGrade = String(
      body.applyingForGrade || body.admissionClass || `Class ${classGrade}`,
    );

    const parentName =
      String(
        body.parentName ||
          body.parent_name ||
          [body.father_name || body.fatherName, body.mother_name || body.motherName]
            .filter(Boolean)
            .join(' & ') ||
          body.guardian_name ||
          body.guardianName ||
          'Parent',
      ).trim();

    const allInputTenDigits = [parentPhone, alternateMobile, whatsappNumber, guardianMobile]
      .filter(Boolean)
      .map((p) => String(p).replace(/\D/g, '').slice(-10))
      .filter((d) => d.length === 10);

    const phoneCandidates = Array.from(
      new Set(
        allInputTenDigits.flatMap((d) => [`+91${d}`, `91${d}`, d]),
      ),
    );

    const allowAfterExpiry = Boolean(
      body.allowCreateNewAfterExpiry || body.allow_create_new_after_expiry || body.forceCreateNew,
    );

    // Parallelize phone & email uniqueness check for high-speed lead creation
    const [existingPhoneLead, existingEmailLead] = await Promise.all([
      this.prisma.lead.findFirst({
        where: {
          deletedAt: null,
          status: {
            notIn: allowAfterExpiry
              ? ['merged', 'MERGED', 'disqualified', 'LOST', 'expired']
              : ['merged', 'MERGED', 'disqualified', 'LOST'],
          },
          parentPhone: { in: phoneCandidates },
        },
        select: {
          id: true,
          leadNumber: true,
          studentName: true,
          parentPhone: true,
          status: true,
          createdAt: true,
          assignedCounsellor: { select: { fullName: true } },
        },
      }),
      parentEmail
        ? this.prisma.lead.findFirst({
            where: {
              deletedAt: null,
              status: {
                notIn: allowAfterExpiry
                  ? ['merged', 'MERGED', 'disqualified', 'LOST', 'expired']
                  : ['merged', 'MERGED', 'disqualified', 'LOST'],
              },
              parentEmail: { equals: parentEmail, mode: 'insensitive' },
            },
            select: {
              id: true,
              leadNumber: true,
              studentName: true,
              parentEmail: true,
              assignedCounsellor: { select: { fullName: true } },
            },
          })
        : Promise.resolve(null),
    ]);

    if (existingPhoneLead) {
      const counsellor = existingPhoneLead.assignedCounsellor?.fullName
        ? ` (Counsellor: ${existingPhoneLead.assignedCounsellor.fullName})`
        : '';
      throw new ConflictException(
        `This mobile number is already registered! (Lead ID: ${
          existingPhoneLead.leadNumber || existingPhoneLead.id
        }, Student: "${existingPhoneLead.studentName}"${counsellor}). Duplicate leads with the same phone number are not permitted.`
      );
    }

    if (existingEmailLead) {
      const counsellor = existingEmailLead.assignedCounsellor?.fullName
        ? ` (Counsellor: ${existingEmailLead.assignedCounsellor.fullName})`
        : '';
      throw new ConflictException(
        `This email address (${parentEmail}) is already registered! (Lead ID: ${
          existingEmailLead.leadNumber || existingEmailLead.id
        }, Student: "${existingEmailLead.studentName}"${counsellor}). Please use a unique email address.`
      );
    }

    const canonRole = normalizeCanonicalRole(user.role);
    let assignedCounsellorId = body.assigned_to || body.assignedCounsellorId || null;
    if (!assignedCounsellorId && canonRole === 'COUNSELLOR') {
      assignedCounsellorId = user.id;
    }

    // Parallelize sequence generator, duplicate check, and counsellor auto-assign
    const [leadNumber, pickedAssigneeId, dup] = await Promise.all([
      this.nextSeqCode('seq_lead_id', 'LD', 6),
      !assignedCounsellorId ? this.pickAssignee(body.assignment_method) : Promise.resolve(null),
      this.checkDuplicate({
        mobile: parentPhone,
        studentName,
        classGrade,
      }),
    ]);

    if (!assignedCounsellorId && pickedAssigneeId) {
      assignedCounsellorId = pickedAssigneeId;
    }

    const followUpDate = body.follow_up_date || body.nextFollowUpDate
      ? new Date(body.follow_up_date || body.nextFollowUpDate)
      : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    const assignedManagerId =
      body.assignedManagerId ||
      (canonRole === 'SENIOR_MANAGER' ? user.id : user.managerId || null);

    const tempLeadObj = {
      annualBudget: body.budget_range || body.annualBudget || '4L-6L',
      budgetMin: body.budgetMin ? Number(body.budgetMin) : null,
      budgetMax: body.budgetMax ? Number(body.budgetMax) : null,
      leadSource: body.source || body.leadSource || 'call',
      academicYear: body.academic_year || body.academicYear || body.admissionSession || '2026-27',
      classGrade,
      preferredLocation: body.city_preferred || body.preferredLocation || null,
      state: body.state || null,
      waSentCount: 0,
      callAttempts: 0,
    };
    const { score, breakdown } = await this.computeLeadScore(tempLeadObj);

    const created = await this.prisma.lead.create({
      data: {
        leadNumber,
        academicYear: tempLeadObj.academicYear,
        admissionSession: tempLeadObj.academicYear,
        studentName,
        studentGender: body.gender || body.studentGender || 'co_ed',
        currentGrade: body.currentGrade || body.current_grade || null,
        applyingForGrade,
        classGrade,
        previousClassPercentage: body.previous_class_percentage || body.previousClassPercentage || null,
        parentName,
        fatherName: body.father_name || body.fatherName || null,
        fatherOccupation: body.father_occupation || body.fatherOccupation || null,
        motherName: body.mother_name || body.motherName || null,
        motherOccupation: body.mother_occupation || body.motherOccupation || null,
        guardianName: body.guardian_name || body.guardianName || null,
        guardianMobile,
        parentPhone,
        alternateMobile,
        whatsappNumber,
        parentEmail,
        preferredContactTime: body.preferred_contact_time || body.preferredContactTime || 'anytime',
        city: body.city_resident || body.city || null,
        preferredLocation: body.city_preferred || body.preferredLocation || null,
        boardingPreference: body.school_type || body.boardingPreference || 'boarding',
        annualBudget: tempLeadObj.annualBudget,
        budgetMin: tempLeadObj.budgetMin,
        budgetMax: tempLeadObj.budgetMax,
        preferredBoard: body.board || body.preferredBoard || 'CBSE',
        leadSource: tempLeadObj.leadSource,
        sourceDetail: body.source_detail || body.sourceDetail || null,
        status: 'new',
        verificationStatus: 'DRAFT',
        score,
        scoreBreakdown: breakdown,
        dpdpConsent: Boolean(body.consent_given ?? body.dpdpConsent),
        dpdpConsentAt: body.consent_given || body.dpdpConsent ? new Date() : null,
        notes: body.initial_remark || body.remarks || body.notes || null,
        remarksJson: {
          motherName: body.mother_name || body.motherName || '',
          parentEmail: body.email || body.parentEmail || '',
          schoolGenderPref: body.schoolGenderPref || body.school_gender_pref || 'co_ed',
          state: body.state || 'Uttarakhand',
        },
        overrideReason: body.overrideReason || body.override_reason || null,
        nextFollowUpDate: followUpDate,
        createdById: user.id,
        assignedCounsellorId,
        assignedManagerId,
        teamId: user.teamId || null,
        version: 1,
      },
    });

    const initialRemark = body.initial_remark || body.remarks || body.notes;

    // Asynchronous background execution: Remarks, Audit Log, and Notifications do NOT block the UI response
    (async () => {
      try {
        if (initialRemark) {
          await this.prisma.leadRemark.create({
            data: {
              leadId: created.id,
              userId: user.id,
              userName: user.fullName || 'System',
              userRole: canonRole,
              content: String(initialRemark),
            },
          }).catch(() => {});
        }

        // Stage 1 Automated WhatsApp Confirmation (ONLY fires automatically when Counsellor's / CRM WhatsApp is connected)
        if (this.whatsappBot?.isBotConnected()) {
          const waConn = await this.whatsappBot.getCounsellorWhatsapp(user.id).catch(() => null);
          if (waConn?.isConnected) {
            await this.whatsappBot
              .triggerStage1WelcomeOutreach(created.id, { submittedByUserId: user.id })
              .catch(() => {});
          }
        }

        await Promise.allSettled([
          this.prisma.auditLog.create({
            data: {
              userId: user.id,
              userName: user.fullName,
              userRole: canonRole,
              action: 'CREATE',
              module: 'leads',
              entity: 'Lead',
              entityId: created.id,
              newValue: { leadNumber, studentName, parentPhone, isDuplicate: dup.isDuplicate },
            },
          }),
          assignedCounsellorId && assignedCounsellorId !== user.id
            ? this.notifications.notifyUser({
                userId: assignedCounsellorId,
                type: 'lead_assigned',
                title: `New Lead Assigned: ${leadNumber}`,
                message: `${studentName} (${applyingForGrade}) has been assigned to you.`,
                relatedEntityId: created.id,
                relatedEntityType: 'lead',
                link: `/leads/${created.id}`,
              })
            : Promise.resolve(),
          this.notifications.notifyRoles(['SENIOR_MANAGER', 'SUPER_ADMIN'], {
            type: 'lead_assigned',
            title: `New Lead Added by ${user.fullName || 'Counsellor'}`,
            message: `${studentName} (${applyingForGrade}, Budget: ₹${Number(created.budgetMax || 0).toLocaleString('en-IN')})`,
            relatedEntityId: created.id,
            relatedEntityType: 'lead',
            link: `/leads/${created.id}`,
          }),
          assignedManagerId
            ? this.notifications.notifyUser({
                userId: assignedManagerId,
                type: 'lead_assigned',
                title: `New Lead Added by ${user.fullName || 'Counsellor'}`,
                message: `${studentName} (${applyingForGrade}, Budget: ₹${Number(created.budgetMax || 0).toLocaleString('en-IN')})`,
                relatedEntityId: created.id,
                relatedEntityType: 'lead',
                link: `/leads/${created.id}`,
              })
            : Promise.resolve(),
        ]);

        // Real-time Socket.IO broadcast so Admin & Manager Leads table auto-prepends the new lead immediately
        try {
          (this.notifications as any)?.gateway?.broadcastAll?.('lead_created', {
            lead: created,
            createdBy: user.fullName || 'Counsellor',
          });
        } catch {}
      } catch (bgErr: any) {
        // Safe detached background handler
      }
    })();

    return {
      lead: created,
      lead_id: created.leadNumber,
      is_duplicate: dup.isDuplicate,
      duplicateMatches: dup.matches,
      lead_score: created.score,
      follow_up_date: created.nextFollowUpDate,
      version: created.version,
    };
  }

  async updateLead(idOrNumber: string, body: any, user: any) {
    const existing = await this.resolveLead(idOrNumber);
    const canonRole = normalizeCanonicalRole(user.role);

    if (
      canonRole === 'COUNSELLOR' &&
      existing.assignedCounsellorId !== user.id &&
      existing.createdById !== user.id
    ) {
      throw new ForbiddenException('You can only edit your own leads.');
    }

    if (body.version === undefined || body.version === null) {
      throw new BadRequestException('Optimistic locking version is required on update.');
    }
    const expectedVersion = Number(body.version);

    // Role restriction: Jr. Counsellor can only edit basic parent/student info
    if (
      canonRole === 'COUNSELLOR' &&
      (body.status !== undefined ||
        body.assignedCounsellorId !== undefined ||
        body.assigned_to !== undefined ||
        body.verificationStatus !== undefined ||
        body.forceExpired !== undefined)
    ) {
      throw new ForbiddenException(
        'Jr. Counsellors may only update basic parent/student fields. Status and assignment require Manager approval.',
      );
    }

    const updateData: any = { version: { increment: 1 } };
    if (body.studentName !== undefined || body.student_name !== undefined) {
      updateData.studentName = body.student_name ?? body.studentName;
    }
    if (body.parentName !== undefined || body.parent_name !== undefined) {
      updateData.parentName = body.parent_name ?? body.parentName;
    }
    if (body.fatherName !== undefined || body.father_name !== undefined) {
      updateData.fatherName = body.father_name ?? body.fatherName;
    }
    if (body.fatherOccupation !== undefined || body.father_occupation !== undefined) {
      updateData.fatherOccupation = body.father_occupation ?? body.fatherOccupation;
    }
    if (body.motherName !== undefined || body.mother_name !== undefined) {
      updateData.motherName = body.mother_name ?? body.motherName;
    }
    if (body.motherOccupation !== undefined || body.mother_occupation !== undefined) {
      updateData.motherOccupation = body.mother_occupation ?? body.motherOccupation;
    }
    if (body.guardianName !== undefined || body.guardian_name !== undefined) {
      updateData.guardianName = body.guardian_name ?? body.guardianName;
    }
    if (body.guardianMobile !== undefined || body.guardian_mobile !== undefined) {
      updateData.guardianMobile = normalizeIndianPhone(body.guardian_mobile ?? body.guardianMobile, false);
    }
    const rawPrimaryPhone =
      body.mobile_primary ?? body.parentPhone ?? body.fatherPhone ?? body.mobile;
    if (rawPrimaryPhone !== undefined) {
      updateData.parentPhone = normalizeIndianPhone(rawPrimaryPhone, true);
      if (updateData.parentPhone && updateData.parentPhone !== existing.parentPhone) {
        const tenDigitPhone = updateData.parentPhone.replace(/\D/g, '').slice(-10);
        const phoneCandidates = [
          updateData.parentPhone,
          `+91${tenDigitPhone}`,
          `91${tenDigitPhone}`,
          tenDigitPhone,
        ];
        const otherLead = await this.prisma.lead.findFirst({
          where: {
            id: { not: existing.id },
            deletedAt: null,
            status: { notIn: ['merged', 'MERGED', 'disqualified', 'LOST'] },
            parentPhone: { in: phoneCandidates },
          },
          select: { id: true, leadNumber: true, studentName: true },
        });
        if (otherLead) {
          throw new ConflictException(
            `A lead with this mobile number is already registered (Lead ID: ${
              otherLead.leadNumber || otherLead.id
            }, Student: "${otherLead.studentName}"). Updating to a duplicate phone number is not permitted.`
          );
        }

        // Keep WhatsApp & Guardian numbers synced with the corrected primary phone if they previously matched the old primary phone
        const oldPrimaryDigits = String(existing.parentPhone || '').replace(/\D/g, '').slice(-10);
        const existingWaDigits = String(existing.whatsappNumber || '').replace(/\D/g, '').slice(-10);
        const incomingWa = body.whatsapp_number ?? body.whatsappNumber;
        const incomingWaDigits = String(incomingWa || '').replace(/\D/g, '').slice(-10);
        if (!incomingWa || !existingWaDigits || existingWaDigits === oldPrimaryDigits || incomingWaDigits === oldPrimaryDigits) {
          updateData.whatsappNumber = updateData.parentPhone;
        }

        const existingGuardDigits = String(existing.guardianMobile || '').replace(/\D/g, '').slice(-10);
        const incomingGuard = body.guardian_mobile ?? body.guardianMobile;
        const incomingGuardDigits = String(incomingGuard || '').replace(/\D/g, '').slice(-10);
        if (existingGuardDigits && existingGuardDigits === oldPrimaryDigits && (!incomingGuard || incomingGuardDigits === oldPrimaryDigits)) {
          updateData.guardianMobile = updateData.parentPhone;
        }
      }
    }
    if (body.alternateMobile !== undefined || body.mobile_alternate !== undefined) {
      updateData.alternateMobile = normalizeIndianPhone(body.mobile_alternate ?? body.alternateMobile, false);
    }
    if ((body.whatsappNumber !== undefined || body.whatsapp_number !== undefined) && updateData.whatsappNumber === undefined) {
      updateData.whatsappNumber = normalizeIndianPhone(body.whatsapp_number ?? body.whatsappNumber, false);
    }
    if (body.parentEmail !== undefined || body.email !== undefined) {
      const validatedEmail = validateRealEmail(body.email ?? body.parentEmail, false);
      updateData.parentEmail = validatedEmail;
      if (validatedEmail && validatedEmail !== (existing.parentEmail || '').toLowerCase()) {
        const otherEmailLead = await this.prisma.lead.findFirst({
          where: {
            id: { not: existing.id },
            deletedAt: null,
            status: { notIn: ['merged', 'MERGED'] },
            parentEmail: { equals: validatedEmail, mode: 'insensitive' },
          },
          select: { id: true, leadNumber: true, studentName: true },
        });
        if (otherEmailLead) {
          throw new ConflictException(
            `This email address (${validatedEmail}) is already registered (Lead ID: ${
              otherEmailLead.leadNumber || otherEmailLead.id
            }, Student: "${otherEmailLead.studentName}"). Updating to a duplicate email is not permitted.`
          );
        }
      }
    }
    if (body.preferredContactTime !== undefined || body.preferred_contact_time !== undefined) {
      updateData.preferredContactTime = body.preferred_contact_time ?? body.preferredContactTime;
    }
    if (body.city !== undefined || body.city_resident !== undefined) {
      updateData.city = body.city_resident ?? body.city;
    }
    if (body.preferredLocation !== undefined || body.city_preferred !== undefined) {
      updateData.preferredLocation = body.city_preferred ?? body.preferredLocation;
    }
    if (body.state !== undefined || body.preferredLocation !== undefined) {
      const prevRemarks =
        existing.remarksJson && typeof existing.remarksJson === 'object'
          ? (existing.remarksJson as Record<string, any>)
          : {};
      updateData.remarksJson = {
        ...prevRemarks,
        state: body.state !== undefined ? String(body.state || '').trim() : prevRemarks.state,
      };
    }
    if (body.annualBudget !== undefined || body.budget_range !== undefined) {
      updateData.annualBudget = body.budget_range ?? body.annualBudget;
    }
    if (body.preferredBoard !== undefined || body.board !== undefined) {
      updateData.preferredBoard = body.board ?? body.preferredBoard;
    }
    if (body.boardingPreference !== undefined || body.school_type !== undefined) {
      updateData.boardingPreference = body.school_type ?? body.boardingPreference;
    }
    if (body.classGrade !== undefined || body.class_grade !== undefined || body.applyingForGrade !== undefined) {
      const g = parseClassGrade(body.class_grade ?? body.classGrade ?? body.applyingForGrade, existing.classGrade);
      updateData.classGrade = g;
      updateData.applyingForGrade = body.applyingForGrade || `Class ${g}`;
    }
    if (body.previousClassPercentage !== undefined || body.previous_class_percentage !== undefined) {
      const rawPct = body.previous_class_percentage ?? body.previousClassPercentage;
      updateData.previousClassPercentage =
        rawPct !== null && rawPct !== undefined && String(rawPct).trim() !== ''
          ? String(rawPct).trim()
          : null;
    }
    if (body.academicYear !== undefined || body.academic_year !== undefined) {
      updateData.academicYear = body.academic_year ?? body.academicYear;
    }
    if (body.studentGender !== undefined || body.gender !== undefined) {
      updateData.studentGender = body.gender ?? body.studentGender;
    }
    if (body.studentDob !== undefined || body.student_dob !== undefined) {
      const dobVal = body.student_dob ?? body.studentDob;
      if (dobVal) {
        const parsedDob = new Date(dobVal);
        updateData.studentDob = Number.isNaN(parsedDob.getTime()) ? null : parsedDob;
      } else {
        updateData.studentDob = null;
      }
    }
    if (body.currentGrade !== undefined || body.current_grade !== undefined) {
      updateData.currentGrade = body.current_grade ?? body.currentGrade;
    }
    if (body.parentRequirements !== undefined || body.parent_requirements !== undefined) {
      updateData.parentRequirements = body.parent_requirements ?? body.parentRequirements;
    }
    if (body.budgetMin !== undefined || body.budget_min !== undefined) {
      const rawMin = Number(body.budget_min ?? body.budgetMin);
      if (Number.isFinite(rawMin) && rawMin >= 0) {
        updateData.budgetMin = rawMin;
      }
    }
    if (body.budgetMax !== undefined || body.budget_max !== undefined) {
      const rawBudget = Number(body.budget_max ?? body.budgetMax);
      if (Number.isFinite(rawBudget) && rawBudget >= 0) {
        updateData.budgetMax = rawBudget;
      }
    }
    if (body.notes !== undefined) updateData.notes = body.notes;
    if (body.status !== undefined && canonRole !== 'COUNSELLOR') {
      updateData.status = body.status;
    }

    const res = await this.prisma.lead.updateMany({
      where: { id: existing.id, version: expectedVersion, deletedAt: null },
      data: updateData,
    });

    if (res.count === 0) {
      throw new ConflictException(
        'Optimistic locking conflict: record was modified by another user. Please refresh and retry.',
      );
    }

    const updated = await this.prisma.lead.findUnique({ where: { id: existing.id } });
    const scoreData = await this.computeLeadScore(updated);
    const finalLead = await this.prisma.lead.update({
      where: { id: existing.id },
      data: { score: scoreData.score, scoreBreakdown: scoreData.breakdown },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: canonRole,
        action: 'UPDATE',
        module: 'leads',
        entity: 'Lead',
        entityId: existing.id,
        oldValue: existing,
        newValue: finalLead,
      },
    });

    // If parent mobile number was corrected, log a unified timeline note
    if (updateData.parentPhone && updateData.parentPhone !== existing.parentPhone) {
      await this.prisma.leadRemark
        .create({
          data: {
            leadId: existing.id,
            userId: user.id,
            userName: user.fullName || 'CRM User',
            userRole: canonRole,
            content: `📞 Parent mobile number updated from ${existing.parentPhone || 'N/A'} to ${finalLead.parentPhone} by ${user.fullName || canonRole}. Synced across Admin, Manager & Counsellor.`,
          },
        })
        .catch(() => {});
    }

    // Real-time broadcast for ALL lead updates so Admin, Manager & Counsellor stay 100% in sync
    try {
      (this.notifications as any)?.gateway?.broadcastAll?.('lead_updated', {
        leadId: existing.id,
        leadNumber: existing.leadNumber,
        parentPhone: finalLead.parentPhone,
        whatsappNumber: finalLead.whatsappNumber,
        version: finalLead.version,
        updatedBy: user.fullName || canonRole,
      });
    } catch {}

    return finalLead;
  }

  async addRemark(idOrNumber: string, note: string, user: any) {
    if (!note || !String(note).trim()) {
      throw new BadRequestException('Remark note cannot be empty.');
    }
    const lead = await this.resolveLead(idOrNumber);
    const remark = await this.prisma.leadRemark.create({
      data: {
        leadId: lead.id,
        userId: user.id,
        userName: user.fullName || 'CRM User',
        userRole: normalizeCanonicalRole(user.role),
        content: String(note).trim(),
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'CREATE',
        module: 'lead_remarks',
        entity: 'LeadRemark',
        entityId: remark.id,
        newValue: { leadId: lead.id, content: remark.content },
      },
    });
    return remark;
  }

  async getRemarks(idOrNumber: string) {
    const lead = await this.resolveLead(idOrNumber);
    return this.prisma.leadRemark.findMany({
      where: { leadId: lead.id },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getFullHistory(idOrNumber: string) {
    const lead = await this.resolveLead(idOrNumber);
    const [remarks, audit, lifecycle, reopened, followUpChanges, calls, wa] = await Promise.all([
      this.prisma.leadRemark.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.auditLog.findMany({ where: { entityId: lead.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.leadExpiryLog.findMany({ where: { leadId: lead.id }, orderBy: { eventDate: 'desc' } }),
      this.prisma.reopenedLeadHistory.findMany({ where: { leadId: lead.id }, orderBy: { reopenedAt: 'desc' } }),
      this.prisma.followUpHistory.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.callLog.findMany({ where: { leadId: lead.id }, orderBy: { calledAt: 'desc' } }),
      this.prisma.whatsappLog.findMany({ where: { leadId: lead.id }, orderBy: { sentAt: 'desc' } }),
    ]);
    return { remarks, audit, lifecycle, reopened, followUpChanges, calls, whatsapp: wa };
  }

  async updateStatusStage(idOrNumber: string, newStage: string, user: any, expectedVersion?: number) {
    const lead = await this.resolveLead(idOrNumber);
    const canon = toBlueprintLeadStatus(newStage);
    const valid = new Set([...KANBAN_STAGES, 'expired', 'suspended', 'reopened', 'disqualified']);
    if (!valid.has(canon)) {
      throw new BadRequestException(`Invalid pipeline stage "${newStage}".`);
    }

    if (expectedVersion !== undefined) {
      const res = await this.prisma.lead.updateMany({
        where: { id: lead.id, version: Number(expectedVersion), deletedAt: null },
        data: { status: canon as any, version: { increment: 1 } },
      });
      if (res.count === 0) {
        throw new ConflictException('Optimistic locking conflict on stage update. Refresh and retry.');
      }
    } else {
      await this.prisma.lead.update({
        where: { id: lead.id },
        data: { status: canon as any, version: { increment: 1 } },
      });
    }

    const updated = await this.prisma.lead.findUnique({ where: { id: lead.id } });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'UPDATE',
        module: 'leads',
        entity: 'Lead',
        entityId: lead.id,
        oldValue: { status: lead.status },
        newValue: { status: canon },
      },
    });
    return updated;
  }

  async assignLead(idOrNumber: string, body: any, user: any) {
    const lead = await this.resolveLead(idOrNumber);
    const assigneeId = await this.pickAssignee(
      body.method,
      body.assigned_to || body.assignedTo || body.counsellorId,
      {
        source: lead.leadSource,
        preferredSchoolId: lead.preferredSchoolId,
        preferredLocation: lead.preferredLocation || lead.city,
      },
    );
    if (!assigneeId) {
      throw new BadRequestException('No active counsellor available for assignment.');
    }

    const reason = String(body.reason || '').trim() || `Assigned via ${body.method || 'manual'}`;
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        assignedCounsellorId: assigneeId,
        assignedManagerId: body.manager_id || body.managerId || lead.assignedManagerId || user.id,
        version: { increment: 1 },
      },
      include: { assignedCounsellor: { select: { id: true, fullName: true } } },
    });

    await this.notifications.notifyUser({
      userId: assigneeId,
      type: 'lead_assigned',
      title: `Lead Assigned: ${lead.leadNumber}`,
      message: `${lead.studentName} assigned via ${body.method || 'manual'} by ${user.fullName} (${reason}).`,
      relatedEntityId: lead.id,
      relatedEntityType: 'lead',
      link: `/leads/${lead.id}`,
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'UPDATE',
        module: 'leads',
        entity: 'Lead',
        entityId: lead.id,
        oldValue: { assignedTo: lead.assignedCounsellorId },
        newValue: { assignedTo: assigneeId, method: body.method || 'manual', reason },
      },
    });

    return updated;
  }

  async updateFollowUpWithReason(
    idOrNumber: string,
    newDateRaw: string,
    reason: string,
    user: any,
  ) {
    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException('A mandatory reason is required to change a follow-up date.');
    }
    const lead = await this.resolveLead(idOrNumber);
    const newDate = new Date(newDateRaw);
    if (Number.isNaN(newDate.getTime())) {
      throw new BadRequestException('Invalid follow-up date.');
    }

    await this.prisma.followUpHistory.create({
      data: {
        leadId: lead.id,
        oldDate: lead.nextFollowUpDate,
        newDate,
        reason: reason.trim(),
        changedBy: user.id,
      },
    });

    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        nextFollowUpDate: newDate,
        version: { increment: 1 },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'UPDATE',
        module: 'follow_ups',
        entity: 'Lead',
        entityId: lead.id,
        oldValue: { nextFollowUpDate: lead.nextFollowUpDate },
        newValue: { nextFollowUpDate: newDate, reason },
      },
    });

    return updated;
  }

  /**
   * ACID Duplicate Lead Merge via Prisma $transaction.
   */
  async mergeLeads(body: any, user: any) {
    const primaryRef = body.target_lead_id || body.primaryLeadId;
    const secondaryRef = body.source_lead_id || body.secondaryLeadId;
    const reason = body.reason || 'Confirmed duplicate applicant merge';
    if (!primaryRef || !secondaryRef || primaryRef === secondaryRef) {
      throw new BadRequestException('Distinct primaryLeadId/target_lead_id and secondaryLeadId/source_lead_id are required.');
    }

    const primary = await this.resolveLead(primaryRef);
    const secondary = await this.resolveLead(secondaryRef);

    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Copy/transfer remarks
      await tx.leadRemark.updateMany({
        where: { leadId: secondary.id },
        data: { leadId: primary.id },
      });
      if (secondary.notes) {
        await tx.leadRemark.create({
          data: {
            leadId: primary.id,
            userId: user.id,
            userName: user.fullName,
            userRole: normalizeCanonicalRole(user.role),
            content: `[Merged Note from ${secondary.leadNumber}]: ${secondary.notes}`,
          },
        });
      }

      // 2. Re-link applications carefully avoiding (leadId, schoolId) conflicts
      const secApps = await tx.admission.findMany({ where: { leadId: secondary.id } });
      for (const app of secApps) {
        const collision = await tx.admission.findFirst({
          where: { leadId: primary.id, schoolId: app.schoolId, deletedAt: null },
        });
        if (!collision) {
          await tx.admission.update({
            where: { id: app.id },
            data: { leadId: primary.id, version: { increment: 1 } },
          });
        } else {
          await tx.admission.update({
            where: { id: app.id },
            data: { deletedAt: new Date(), cancellationReason: `Merged into ${primary.leadNumber}` },
          });
        }
      }

      // 3. Re-link commissions, shortlists (skipping dupes), followUps, logs in parallel
      await Promise.all([
        tx.commission.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.followUp.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.followUpHistory.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.whatsappLog.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.callLog.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.pendingLoggingQueue.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.leadExpiryLog.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
        tx.reopenedLeadHistory.updateMany({ where: { leadId: secondary.id }, data: { leadId: primary.id } }),
      ]);

      const secShortlists = await tx.shortlist.findMany({ where: { leadId: secondary.id, deletedAt: null } });
      for (const sl of secShortlists) {
        const exists = await tx.shortlist.findFirst({ where: { leadId: primary.id, schoolId: sl.schoolId } });
        if (!exists) {
          await tx.shortlist.update({ where: { id: sl.id }, data: { leadId: primary.id } });
        } else {
          await tx.shortlist.update({ where: { id: sl.id }, data: { deletedAt: new Date() } });
        }
      }

      // 4. Mark secondary lead merged & increment primary version
      const mergedSecondary = await tx.lead.update({
        where: { id: secondary.id },
        data: {
          status: 'merged',
          isMerged: true,
          mergedIntoId: primary.id,
          version: { increment: 1 },
        },
      });
      const updatedPrimary = await tx.lead.update({
        where: { id: primary.id },
        data: { version: { increment: 1 } },
      });

      // 5. Audit log inside transaction
      await tx.auditLog.create({
        data: {
          userId: user.id,
          userName: user.fullName,
          userRole: normalizeCanonicalRole(user.role),
          action: 'MERGE',
          module: 'leads',
          entity: 'Lead',
          entityId: primary.id,
          isSpecialFlag: true,
          oldValue: { secondaryLeadId: secondary.id, secondaryLeadNumber: secondary.leadNumber },
          newValue: { primaryLeadId: primary.id, primaryLeadNumber: primary.leadNumber, reason },
        },
      });

      return { primary: updatedPrimary, secondary: mergedSecondary };
    }, { maxWait: 15000, timeout: 45000 });

    await this.notifications.notifyRoles(['SUPER_ADMIN', 'SENIOR_MANAGER'], {
      type: 'merge_alert',
      title: `Duplicate Leads Merged: ${secondary.leadNumber} → ${primary.leadNumber}`,
      message: `${user.fullName} merged ${secondary.studentName} into ${primary.leadNumber}.`,
      relatedEntityId: primary.id,
      relatedEntityType: 'lead',
      link: `/leads/${primary.id}`,
    });

    return {
      ...result,
      message: `Successfully merged ${secondary.leadNumber} into ${primary.leadNumber} cleanly.`,
    };
  }

  // =========================================================================
  // 90-90-90-360 EXPIRY LIFECYCLE, SUSPEND, EXTEND, DISQUALIFY & REOPEN
  // =========================================================================

  async getLifecycleStatus(idOrNumber: string) {
    const lead = await this.resolveLead(idOrNumber);
    const ageDays = Math.floor((Date.now() - new Date(lead.createdAt).getTime()) / 86_400_000);
    const cycle =
      lead.forceExpired || ageDays >= 360
        ? 'DAY_360_FORCE_EXPIRED'
        : ageDays >= 270
          ? 'DAY_270_LAST_CHANCE'
          : ageDays >= 180
            ? 'DAY_180_URGENT'
            : ageDays >= 90
              ? 'DAY_90_REVIEW'
              : 'ACTIVE_0_90';

    const history = await this.prisma.leadExpiryLog.findMany({
      where: { leadId: lead.id },
      orderBy: { eventDate: 'desc' },
    });

    return {
      leadId: lead.id,
      leadNumber: lead.leadNumber,
      ageDays,
      cycle,
      status: lead.status,
      forceExpired: lead.forceExpired,
      expiryStatus: lead.expiryStatus,
      expiryExtendedUntil: lead.expiryExtendedUntil,
      history,
    };
  }

  async listLifecycleBucket(bucket: 'expired' | 'suspended' | 'reopened', user: any) {
    const scope = await this.buildScopeWhere(user);
    return this.prisma.lead.findMany({
      where: { ...scope, status: bucket },
      include: {
        assignedCounsellor: { select: { id: true, fullName: true } },
        lifecycleHistory: { orderBy: { eventDate: 'desc' }, take: 3 },
        reopenedHistory: { orderBy: { reopenedAt: 'desc' }, take: 3 },
      },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
  }

  async suspendLead(idOrNumber: string, body: any, user: any) {
    const lead = await this.resolveLead(idOrNumber);
    const reason = body.reason || body.notes || 'parent_requested';
    const suspendDays = Number(body.suspend_days || body.suspendDays || 90);
    const suspendedUntil = new Date(Date.now() + suspendDays * 86_400_000);

    const logId = await this.nextSeqCode('seq_lifecycle_log_id', 'LC', 3);
    const daysInPrevious = Math.floor((Date.now() - new Date(lead.updatedAt).getTime()) / 86_400_000);

    await this.prisma.$transaction([
      this.prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: 'suspended',
          suspendedUntil,
          expiryStatus: 'SUSPENDED',
          version: { increment: 1 },
        },
      }),
      this.prisma.leadExpiryLog.create({
        data: {
          logId,
          leadId: lead.id,
          eventType: 'suspended',
          reason: `${reason} (${body.notes || `${suspendDays} days`})`,
          previousStatus: lead.status,
          daysInPrevious,
          newStatus: 'suspended',
          actionBy: user.id,
          notificationSentTo: ['manager', 'jr_counsellor'],
        },
      }),
    ]);

    // Notify both Jr. Counsellor and Manager when a lead is suspended
    const suspendRecipients = new Set<string>();
    if (lead.assignedCounsellorId) suspendRecipients.add(lead.assignedCounsellorId);
    if (lead.assignedManagerId) suspendRecipients.add(lead.assignedManagerId);
    if (user?.id) suspendRecipients.add(user.id);
    for (const uid of suspendRecipients) {
      await this.notifications
        .notifyUser({
          userId: uid,
          type: 'lead_suspended',
          title: `Lead Suspended: ${lead.leadNumber}`,
          message: `${lead.studentName} has been suspended for ${suspendDays} days (${reason}). Review scheduled for ${suspendedUntil.toLocaleDateString('en-IN')}.`,
          relatedEntityId: lead.id,
          relatedEntityType: 'lead',
          link: `/leads/${lead.id}`,
        })
        .catch(() => {});
    }

    return { suspended: true, leadId: lead.id, suspendedUntil };
  }

  async expireLeadOrDecide(
    idOrNumber: string,
    body: { action?: string; reason?: string; force?: boolean },
    user: any,
  ) {
    const lead = await this.resolveLead(idOrNumber);
    const action = String(body?.action || 'EXPIRE').toUpperCase();
    const logId = await this.nextSeqCode('seq_lifecycle_log_id', 'LC', 3);
    const daysInPrevious = Math.floor((Date.now() - new Date(lead.updatedAt).getTime()) / 86_400_000);

    if (action === 'EXTEND') {
      const extendedUntil = new Date(Date.now() + 90 * 86_400_000);
      await this.prisma.$transaction([
        this.prisma.lead.update({
          where: { id: lead.id },
          data: {
            expiryStatus: 'ACTIVE',
            expiryDay90Action: 'EXTENDED_90',
            expiryExtendedUntil: extendedUntil,
            version: { increment: 1 },
          },
        }),
        this.prisma.leadExpiryLog.create({
          data: {
            logId,
            leadId: lead.id,
            eventType: 'extended',
            reason: body.reason || 'Manager approved +90 day cycle extension',
            previousStatus: lead.status,
            daysInPrevious,
            newStatus: lead.status,
            actionBy: user.id,
            notificationSentTo: ['manager'],
          },
        }),
      ]);
      return { extended: true, extendedUntil };
    }

    const forceExpired = body.force !== false;
    await this.prisma.$transaction([
      this.prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: 'expired',
          expiryStatus: 'EXPIRED',
          expiryDay90Action: 'EXPIRED',
          forceExpired,
          version: { increment: 1 },
        },
      }),
      this.prisma.leadExpiryLog.create({
        data: {
          logId,
          leadId: lead.id,
          eventType: forceExpired ? 'force_expired' : 'expired',
          reason: body.reason || (forceExpired ? 'Force-expired at Day 360 / Manager EXPIRE decision' : '90-day inactivity expiry'),
          previousStatus: lead.status,
          daysInPrevious,
          newStatus: 'expired',
          actionBy: user.id,
          notificationSentTo: ['manager', 'super_admin'],
        },
      }),
    ]);

    return { expired: true, forceExpired, leadId: lead.id };
  }

  /**
   * Reopen expired or suspended lead — strictly blocks ONLY force_expired === true!
   */
  async reopenLead(idOrNumber: string, body: any, user: any) {
    const lead = await this.resolveLead(idOrNumber);

    if (lead.forceExpired) {
      throw new BadRequestException({
        success: false,
        message: 'This lead was force-expired at Day 360 and cannot be reopened. Please create a new lead.',
        error: {
          code: 'FORCE_EXPIRED_LEAD',
          details: 'This lead was force-expired at Day 360 and cannot be reopened. Please create a new lead.',
        },
      });
    }

    const reason = String(body?.reason || 'Parent re-engaged').trim();
    const assignTo = body?.assign_to || body?.assignTo || lead.assignedCounsellorId || user.id;
    const { score, breakdown } = await this.computeLeadScore(lead);
    const nextFollowUp = new Date(Date.now() + 3 * 86_400_000);
    const logId = await this.nextSeqCode('seq_lifecycle_log_id', 'LC', 3);

    await this.prisma.$transaction([
      this.prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: 'reopened',
          expiryStatus: 'ACTIVE',
          score,
          scoreBreakdown: breakdown,
          assignedCounsellorId: assignTo,
          nextFollowUpDate: nextFollowUp,
          suspendedUntil: null,
          version: { increment: 1 },
        },
      }),
      this.prisma.reopenedLeadHistory.create({
        data: {
          leadId: lead.id,
          previousStatus: lead.status,
          reopenedBy: user.id,
          reason,
          assignedTo: assignTo,
          recalculatedScore: score,
        },
      }),
      this.prisma.leadRemark.create({
        data: {
          leadId: lead.id,
          userId: user.id,
          userName: user.fullName || 'Manager',
          userRole: normalizeCanonicalRole(user.role),
          content: `Reopened on ${new Date().toLocaleDateString('en-IN')} — Reason: ${reason}. Score recalculated to ${score}. Next follow-up set to ${nextFollowUp.toLocaleDateString('en-IN')}.`,
        },
      }),
      this.prisma.leadExpiryLog.create({
        data: {
          logId,
          leadId: lead.id,
          eventType: 'reopened',
          reason,
          previousStatus: lead.status,
          daysInPrevious: Math.floor((Date.now() - new Date(lead.updatedAt).getTime()) / 86_400_000),
          newStatus: 'reopened',
          actionBy: user.id,
          notificationSentTo: ['manager', 'jr_counsellor'],
        },
      }),
      this.prisma.auditLog.create({
        data: {
          userId: user.id,
          userName: user.fullName,
          userRole: normalizeCanonicalRole(user.role),
          action: 'REOPEN',
          module: 'leads',
          entity: 'Lead',
          entityId: lead.id,
          oldValue: { status: lead.status },
          newValue: { status: 'reopened', reason, assignedTo: assignTo, score },
        },
      }),
    ]);

    // Notify both Jr. Counsellor and Manager on lead reopen
    const reopenRecipients = new Set<string>();
    if (assignTo) reopenRecipients.add(assignTo);
    if (lead.assignedManagerId) reopenRecipients.add(lead.assignedManagerId);
    if (assignTo) {
      const assignedUser = await this.prisma.user
        .findUnique({
          where: { id: assignTo },
          select: { managerId: true, team: { select: { managerId: true } } },
        })
        .catch(() => null);
      if (assignedUser?.managerId) reopenRecipients.add(assignedUser.managerId);
      if (assignedUser?.team?.managerId) reopenRecipients.add(assignedUser.team.managerId);
    }
    for (const uid of reopenRecipients) {
      await this.notifications
        .notifyUser({
          userId: uid,
          type: 'lead_reopened',
          title: `Lead Reopened: ${lead.leadNumber}`,
          message: `${lead.studentName} was reopened (${reason}). Recalculated score: ${score}.`,
          relatedEntityId: lead.id,
          relatedEntityType: 'lead',
          link: `/leads/${lead.id}`,
        })
        .catch(() => {});
    }

    return {
      lead_id: lead.leadNumber,
      leadId: lead.id,
      new_status: 'reopened',
      recalculated_score: score,
      follow_up_date: nextFollowUp,
    };
  }

  async disqualifyLead(idOrNumber: string, reason: string, user: any) {
    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException('Disqualification reason is mandatory.');
    }
    const lead = await this.resolveLead(idOrNumber);
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        status: 'disqualified',
        disqualifyReason: reason.trim(),
        version: { increment: 1 },
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'UPDATE',
        module: 'leads',
        entity: 'Lead',
        entityId: lead.id,
        oldValue: { status: lead.status },
        newValue: { status: 'disqualified', reason },
      },
    });
    return updated;
  }

  async softDeleteLead(idOrNumber: string, user: any) {
    const lead = await this.resolveLead(idOrNumber);
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'DELETE',
        module: 'leads',
        entity: 'Lead',
        entityId: lead.id,
        oldValue: { deletedAt: null },
        newValue: { deletedAt: updated.deletedAt },
      },
    });
    return updated;
  }

  async permanentDeleteLead(idOrNumber: string, user: any) {
    const lead = await this.resolveLead(idOrNumber, true);
    const leadId = lead.id;

    await this.prisma.$transaction(async (tx) => {
      // 1. Delete payments tied to commissions of this lead
      const commissions = await tx.commission.findMany({
        where: { leadId },
        select: { id: true },
      });
      const commissionIds = commissions.map((c) => c.id);
      if (commissionIds.length > 0) {
        await tx.payment.deleteMany({
          where: { commissionId: { in: commissionIds } },
        });
      }

      // 2. Delete commissions
      await tx.commission.deleteMany({ where: { leadId } });

      // 3. Delete admission installments and admission records
      const admissions = await tx.admission.findMany({
        where: { leadId },
        select: { id: true },
      });
      const admissionIds = admissions.map((a) => a.id);
      if (admissionIds.length > 0) {
        await tx.admissionInstallment.deleteMany({
          where: { admissionId: { in: admissionIds } },
        });
      }
      await tx.admission.deleteMany({ where: { leadId } });

      // 4. Delete related activity & communication logs
      await tx.schoolTour.deleteMany({ where: { leadId } });
      await tx.task.deleteMany({ where: { leadId } });
      await tx.communicationLog.deleteMany({ where: { leadId } });
      await tx.activityConfirmation.deleteMany({ where: { leadId } });
      await tx.whatsappLog.deleteMany({ where: { leadId } });
      await tx.callRecording.deleteMany({ where: { leadId } });
      await tx.callLog.deleteMany({ where: { leadId } });
      await tx.pendingLoggingQueue.deleteMany({ where: { leadId } });
      await tx.followUpHistory.deleteMany({ where: { leadId } });
      await tx.followUp.deleteMany({ where: { leadId } });
      await tx.leadExpiryLog.deleteMany({ where: { leadId } });
      await tx.reopenedLeadHistory.deleteMany({ where: { leadId } });
      await tx.leadRemark.deleteMany({ where: { leadId } });
      await tx.shortlist.deleteMany({ where: { leadId } });

      // 5. Unlink any leads merged into this lead
      await tx.lead.updateMany({
        where: { mergedIntoId: leadId },
        data: { mergedIntoId: null },
      });

      // 6. Permanently delete the lead record itself
      await tx.lead.delete({
        where: { id: leadId },
      });
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'DELETE',
        module: 'leads',
        entity: 'Lead',
        entityId: leadId,
        oldValue: { id: lead.id, leadNumber: lead.leadNumber, studentName: lead.studentName },
        newValue: { permanentlyDeleted: true },
      },
    }).catch(() => {});

    return { id: leadId, leadNumber: lead.leadNumber, permanentlyDeleted: true };
  }

  async restoreLead(idOrNumber: string, user: any) {
    const lead = await this.resolveLead(idOrNumber, true);
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: { deletedAt: null, version: { increment: 1 } },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.fullName,
        userRole: normalizeCanonicalRole(user.role),
        action: 'RESTORE',
        module: 'leads',
        entity: 'Lead',
        entityId: lead.id,
        newValue: { restored: true },
      },
    });
    return updated;
  }

  async runLifecycleCycleSweep() {
    const leads = await this.prisma.lead.findMany({
      where: {
        deletedAt: null,
        forceExpired: false,
        status: { notIn: ['closed', 'merged', 'admission_done', 'commission_received', 'disqualified'] },
      },
      include: {
        assignedCounsellor: {
          select: { id: true, managerId: true, team: { select: { managerId: true } } },
        },
      },
    });
    const now = Date.now();
    let flagged = 0;

    const sendCycleWarning = async (
      l: any,
      cycleNum: 1 | 2 | 3 | 4,
      title: string,
      message: string,
      includeAdmins = false,
    ) => {
      const recipients = new Set<string>();
      if (l.assignedCounsellorId) recipients.add(l.assignedCounsellorId);
      const mgrId =
        l.assignedManagerId ||
        l.assignedCounsellor?.managerId ||
        l.assignedCounsellor?.team?.managerId;
      if (mgrId) recipients.add(mgrId);

      for (const uid of recipients) {
        const exists = await this.prisma.notification.findFirst({
          where: {
            userId: uid,
            type: 'lead_expiry_warning',
            relatedEntityId: l.id,
            title: { contains: `Cycle ${cycleNum}` },
          },
          select: { id: true },
        });
        if (!exists) {
          await this.notifications
            .notifyUser({
              userId: uid,
              type: 'lead_expiry_warning',
              title,
              message,
              relatedEntityId: l.id,
              relatedEntityType: 'lead',
              link: `/leads/${l.id}`,
            })
            .catch(() => {});
        }
      }

      if (includeAdmins) {
        await this.notifications
          .notifyRoles(['SUPER_ADMIN'], {
            type: 'lead_expiry_warning',
            title,
            message,
            relatedEntityId: l.id,
            relatedEntityType: 'lead',
            link: `/leads/${l.id}`,
          })
          .catch(() => {});
      }
    };

    for (const l of leads) {
      const days = Math.floor((now - new Date(l.updatedAt).getTime()) / 86_400_000);
      if (days >= 360) {
        const logId = await this.nextSeqCode('seq_lifecycle_log_id', 'LC', 3);
        await this.prisma.lead.update({
          where: { id: l.id },
          data: { status: 'expired', forceExpired: true, expiryStatus: 'EXPIRED' },
        });
        await this.prisma.leadExpiryLog.create({
          data: {
            logId,
            leadId: l.id,
            eventType: 'force_expired',
            reason: 'Auto force-expired at Day 360 limit (Cycle 4)',
            previousStatus: l.status,
            daysInPrevious: days,
            newStatus: 'expired',
            notificationSentTo: ['manager', 'super_admin'],
          },
        });
        await sendCycleWarning(
          l,
          4,
          `Cycle 4 (Day 360 — Force Expire): ${l.leadNumber}`,
          `${l.studentName} reached 360 days of inactivity and has been permanently force-expired.`,
          true,
        );
        flagged++;
      } else if (days >= 270) {
        if (l.expiryStatus !== 'DAY_90_PENDING_REVIEW') {
          await this.prisma.lead.update({
            where: { id: l.id },
            data: { expiryStatus: 'DAY_90_PENDING_REVIEW' },
          });
        }
        await sendCycleWarning(
          l,
          3,
          `Cycle 3 (Day 270 — Last Chance): ${l.leadNumber}`,
          `Final warning! ${l.studentName} has been inactive for ${days} days. Force expiry triggers at Day 360.`,
          true,
        );
        flagged++;
      } else if (days >= 180) {
        if (l.expiryStatus !== 'DAY_90_PENDING_REVIEW') {
          await this.prisma.lead.update({
            where: { id: l.id },
            data: { expiryStatus: 'DAY_90_PENDING_REVIEW' },
          });
        }
        await sendCycleWarning(
          l,
          2,
          `Cycle 2 (Day 180 — Urgent): ${l.leadNumber}`,
          `Urgent action required: ${l.studentName} has been inactive for ${days} days. Extend, suspend, or follow up now.`,
          false,
        );
        flagged++;
      } else if (days >= 90) {
        if (l.expiryStatus === 'ACTIVE') {
          await this.prisma.lead.update({
            where: { id: l.id },
            data: { expiryStatus: 'DAY_90_PENDING_REVIEW' },
          });
        }
        await sendCycleWarning(
          l,
          1,
          `Cycle 1 (Day 90): ${l.leadNumber}`,
          `${l.studentName} has reached 90 days of inactivity. Manager review required (Extend / Suspend / Expire).`,
          false,
        );
        flagged++;
      }
    }
    return { scanned: leads.length, flagged };
  }

  // =========================================================================
  // LEAD SCORING (5 FACTORS = 100) & RECALCULATION
  // =========================================================================

  async getScoringCriteria() {
    const criteria = await this.prisma.leadScoringConfig.findMany({
      orderBy: { criteriaKey: 'asc' },
    });
    const total = criteria.reduce((s, c) => s + c.weight, 0);
    const map: Record<string, number> = {};
    criteria.forEach((c) => (map[c.criteriaKey] = c.weight));
    const weights = {
      budgetFit: map.budget_match ?? 25,
      parentEngagement: map.engagement ?? 25,
      locationPreference: map.source_quality ?? 20,
      academicReadiness: map.class_demand ?? 15,
      decisionTimeline: map.timeline_urgency ?? 15,
      ...map,
    };
    return { success: true, criteria, weights, total, isValid: total === 100 };
  }

  async updateScoringCriteria(body: any, user: any) {
    const normalized = parseAndValidateSum100Criteria(body, BLUEPRINT_SCORING_KEYS, 'Lead Scoring');
    await this.prisma.$transaction(async (tx) => {
      for (const item of normalized) {
        await tx.leadScoringConfig.upsert({
          where: { criteriaKey: item.criteriaKey },
          update: {
            criteriaName: item.criteriaName,
            weight: item.weight,
            updatedBy: user.id,
          },
          create: {
            criteriaKey: item.criteriaKey,
            criteriaName: item.criteriaName,
            weight: item.weight,
            updatedBy: user.id,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          userName: user.fullName,
          userRole: normalizeCanonicalRole(user.role),
          action: 'UPDATE',
          module: 'scoring',
          entity: 'LeadScoringConfig',
          newValue: normalized,
        },
      });
    });

    const refreshed = await this.getScoringCriteria();
    return {
      ...refreshed,
      message: 'Lead scoring weights saved successfully! Total: 100 ✓',
    };
  }

  async recalculateSingleScore(idOrNumber: string) {
    const lead = await this.resolveLead(idOrNumber);
    const { score, breakdown } = await this.computeLeadScore(lead);
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: { score, scoreBreakdown: breakdown },
    });
    return { lead_id: updated.leadNumber, leadId: updated.id, score, breakdown };
  }

  async triggerRecalculateAllScores(user: any) {
    return this.queueEngine.enqueueJob({
      queueName: 'scoring',
      jobType: 'RECALCULATE_LEAD_SCORES',
      payload: { requestedBy: user.id },
      userId: user.id,
    });
  }

  async recalculateAllLeadScoresSync(requestedBy?: string) {
    const leads = await this.prisma.lead.findMany({ where: { deletedAt: null } });
    for (const l of leads) {
      const { score, breakdown } = await this.computeLeadScore(l);
      await this.prisma.lead.update({
        where: { id: l.id },
        data: { score, scoreBreakdown: breakdown },
      });
    }
    if (requestedBy) {
      await this.notifications.notifyUser({
        userId: requestedBy,
        type: 'recalculate_complete',
        title: 'Lead Scores Recalculated',
        message: `Successfully recalculated scores for ${leads.length} leads using current 100-point weights.`,
      });
    }
    return { recalculated: leads.length };
  }

  // =========================================================================
  // 8-CRITERIA MATCHING WEIGHTS (= 100), AUTO-SUGGEST & SHORTLISTS
  // =========================================================================

  async getMatchingCriteria() {
    const criteria = await this.prisma.matchingCriteriaWeight.findMany({
      orderBy: { criteriaKey: 'asc' },
    });
    const total = criteria.reduce((s, c) => s + c.weight, 0);
    const map: Record<string, number> = {};
    criteria.forEach((c) => (map[c.criteriaKey] = c.weight));
    const weights = {
      feeBudget: map.fees_range ?? 15,
      boardCurriculum: map.board ?? 15,
      locationDistance: map.state ?? 10,
      academicScore: map.ranking ?? 10,
      sportsFacility: map.facilities ?? 10,
      hostelRating: map.school_type ?? 10,
      entranceExamScore: map.class ?? 15,
      parentIncomeRatio: map.gender ?? 15,
      ...map,
    };
    return { success: true, criteria, items: criteria, weights, total, isValid: total === 100 };
  }

  async updateMatchingCriteria(body: any, user: any) {
    const normalized = parseAndValidateSum100Criteria(
      body,
      BLUEPRINT_MATCHING_KEYS,
      'Matching Criteria',
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.matchingCriteriaWeight.deleteMany({
        where: { criteriaKey: { notIn: normalized.map((x) => x.criteriaKey) } },
      });
      for (const item of normalized) {
        await tx.matchingCriteriaWeight.upsert({
          where: { criteriaKey: item.criteriaKey },
          update: {
            criteriaName: item.criteriaName,
            weight: item.weight,
            updatedBy: user.id,
          },
          create: {
            criteriaKey: item.criteriaKey,
            criteriaName: item.criteriaName,
            weight: item.weight,
            updatedBy: user.id,
          },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          userName: user.fullName,
          userRole: normalizeCanonicalRole(user.role),
          action: 'UPDATE',
          module: 'matching',
          entity: 'MatchingCriteriaWeight',
          newValue: normalized,
        },
      });
    });

    const refreshed = await this.getMatchingCriteria();
    return {
      ...refreshed,
      message: 'School matching criteria weights saved successfully! Total: 100 ✓',
    };
  }

  async suggestSchools(leadOrSample: any, sortBy = 'match_score', limit = 15) {
    const lead =
      leadOrSample.lead_id || leadOrSample.leadId || typeof leadOrSample === 'string'
        ? await this.resolveLead(
            typeof leadOrSample === 'string'
              ? leadOrSample
              : leadOrSample.lead_id || leadOrSample.leadId,
          )
        : leadOrSample;

    const { criteria } = await this.getMatchingCriteria();
    const weights: Record<string, number> = {
      class: 15,
      board: 15,
      fees_range: 15,
      state: 10,
      gender: 15,
      school_type: 10,
      facilities: 10,
      ranking: 10,
    };
    for (const c of criteria) weights[c.criteriaKey] = c.weight;

    const allActiveSchools = await this.prisma.school.findMany({
      where: { deletedAt: null, status: 'active' },
      orderBy: { rank: 'asc' },
    });

    const locFilters = this.parseLeadLocationFilters(lead);
    const locationMatchedSchools = allActiveSchools.filter((s) => this.schoolMatchesLeadLocation(s, locFilters));

    if ((locFilters.cities.length > 0 || locFilters.states.length > 0) && locationMatchedSchools.length === 0) {
      return {
        weights_used: weights,
        total_matched: 0,
        location_valid: false,
        invalid_reason: `Lead Not Valid — No schools available in School Management for ${locFilters.displayLabel}.`,
        schools: [],
      };
    }

    const leadBoardTokens = String(lead.preferredBoard || lead.board || '')
      .split(/[,/&+]/)
      .map((b) => b.trim().toLowerCase())
      .filter((b) => b && !['any', 'all', 'open'].includes(b));

    const schoolMatchesLeadBoard = (s: any): boolean => {
      if (leadBoardTokens.length === 0) return true;
      const primaryBoardStr = String(s?.board || '').trim();
      const sBoards = (
        primaryBoardStr
          ? primaryBoardStr.split(/[,/&+]/)
          : Array.isArray((s?.details as any)?.boards)
            ? (s.details as any).boards
            : []
      )
        .map((b: any) => String(b || '').trim().toLowerCase())
        .filter(Boolean);
      if (sBoards.length === 0) return false;
      return leadBoardTokens.some((lb) =>
        sBoards.some((sb: string) => {
          if (sb === lb) return true;
          if ((lb.includes('igcse') || lb.includes('cambridge')) && (sb.includes('igcse') || sb.includes('cambridge'))) return true;
          if (lb === 'icse' && (sb === 'icse' || sb === 'isc')) return true;
          if (lb.includes('state') && sb.includes('state')) return true;
          if (lb === 'ib' && (sb === 'ib' || sb === 'ibdp')) return true;
          return false;
        }),
      );
    };

    // Strictly filter auto-suggested schools to the lead's selected board(s)
    const schools = locationMatchedSchools.filter((s) => schoolMatchesLeadBoard(s));

    const targetClass = parseClassGrade(lead.classGrade || lead.applyingForGrade, 6);
    const targetBoard = String(lead.preferredBoard || lead.board || 'CBSE').toLowerCase();
    const targetBudgetMax = this.parseBudgetMax(lead.annualBudget || lead.budget_range, lead.budgetMin, lead.budgetMax);
    const targetLoc = String(lead.preferredLocation || lead.city_preferred || lead.city || '').toLowerCase();
    const targetGender = String(lead.studentGender || lead.gender || 'co_ed').toLowerCase();
    const targetType = String(lead.boardingPreference || lead.school_type || 'boarding').toLowerCase();

    const scored = schools.map((s) => {
      // 1. class
      let classPts = weights.class;
      const range = String(s.classesOffered || '1-12').match(/(\d+)\s*-\s*(\d+)/);
      if (range) {
        const minC = Number(range[1]);
        const maxC = Number(range[2]);
        classPts = targetClass >= minC && targetClass <= maxC ? weights.class : 0;
      }

      // 2. board
      const boardPts =
        String(s.board || '').toLowerCase() === targetBoard
          ? weights.board
          : Math.round(weights.board * 0.25);

      // 3. fees_range
      const feesPts =
        s.minFeeAnnual <= targetBudgetMax * 1.1
          ? weights.fees_range
          : s.minFeeAnnual <= targetBudgetMax * 1.35
            ? Math.round(weights.fees_range * 0.5)
            : 0;

      // 4. state / location
      const schoolLoc = `${s.state} ${s.city}`.toLowerCase();
      const statePts =
        !targetLoc || schoolLoc.includes(targetLoc)
          ? weights.state
          : s.state.toLowerCase().includes('uttarakhand')
            ? Math.round(weights.state * 0.5)
            : 0;

      // 5. gender
      const sg = String(s.genderType || 'co_ed').toLowerCase();
      const genderMatch =
        sg === 'co_ed' ||
        (targetGender === 'male' && sg === 'boys') ||
        (targetGender === 'female' && sg === 'girls') ||
        targetGender === 'co_ed';
      const genderPts = genderMatch ? weights.gender : 0;

      // 6. school_type
      const schoolTypePts =
        String(s.category || 'boarding').toLowerCase() === targetType
          ? weights.school_type
          : Math.round(weights.school_type * 0.4);

      // 7. facilities
      const facilitiesPts =
        (s.sports?.length || 0) >= 4
          ? weights.facilities
          : Math.round(weights.facilities * 0.6);

      // 8. ranking
      const rankPts =
        s.rank <= 25
          ? weights.ranking
          : s.rank <= 100
            ? Math.round(weights.ranking * 0.8)
            : Math.round(weights.ranking * 0.5);

      const matchScore = Math.min(
        100,
        classPts + boardPts + feesPts + statePts + genderPts + schoolTypePts + facilitiesPts + rankPts,
      );

      return {
        id: s.id,
        _id: s.id,
        school_id: s.id,
        schoolId: s.id,
        schoolCode: s.schoolCode,
        name: s.name,
        city: s.city,
        state: s.state,
        board: s.board,
        type: s.genderType,
        category: s.category,
        feesDisplay: s.feesDisplay,
        minFeeAnnual: s.minFeeAnnual,
        maxFeeAnnual: s.maxFeeAnnual,
        phone: s.phone,
        admissionsEmail: s.admissionsEmail,
        isPartner: s.isPartner,
        details: s.details,
        rank: s.rank,
        match_score: matchScore,
        matchScore,
        criteria_breakdown: {
          class: classPts,
          board: boardPts,
          fees_range: feesPts,
          state: statePts,
          gender: genderPts,
          school_type: schoolTypePts,
          facilities: facilitiesPts,
          ranking: rankPts,
        },
      };
    });

    if (sortBy === 'fees_asc') {
      scored.sort((a, b) => a.minFeeAnnual - b.minFeeAnnual);
    } else if (sortBy === 'ranking') {
      scored.sort((a, b) => a.rank - b.rank);
    } else {
      scored.sort((a, b) => b.match_score - a.match_score);
    }

    return {
      weights_used: weights,
      suggested_schools: scored.slice(0, limit),
    };
  }

  async getShortlist(idOrNumber: string) {
    const lead = await this.resolveLead(idOrNumber);
    return this.prisma.shortlist.findMany({
      where: { leadId: lead.id, deletedAt: null },
      include: { school: true },
      orderBy: { priorityOrder: 'asc' },
    });
  }

  async addToShortlist(idOrNumber: string, body: any, user: any) {
    const lead = await this.resolveLead(idOrNumber);
    const schoolRef = body.schoolId || body.school_id;
    const school = await this.prisma.school.findFirst({
      where: { OR: [{ id: schoolRef }, { schoolCode: schoolRef }], deletedAt: null },
    });
    if (!school) throw new NotFoundException('School not found.');
    if (school.status === 'inactive') {
      throw new BadRequestException('Cannot shortlist an inactive school.');
    }

    // Strict Board-Matching Validation: block shortlisting a school whose board is not in the lead's saved board(s)
    const leadBoardTokens = String(lead.preferredBoard || '')
      .split(/[,/&+]/)
      .map((b) => b.trim().toLowerCase())
      .filter((b) => b && !['any', 'all', 'open'].includes(b));
    if (leadBoardTokens.length > 0) {
      const primaryBoardStr = String(school.board || '').trim();
      const sBoards = (
        primaryBoardStr
          ? primaryBoardStr.split(/[,/&+]/)
          : Array.isArray((school.details as any)?.boards)
            ? (school.details as any).boards
            : []
      )
        .map((b: any) => String(b || '').trim().toLowerCase())
        .filter(Boolean);
      const isBoardMatch =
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
      if (!isBoardMatch) {
        throw new BadRequestException(
          `Board mismatch: Update the lead form with ${school.board || 'this board'} before sending ${school.name}.`,
        );
      }
    }

    const dup = await this.prisma.shortlist.findFirst({
      where: { leadId: lead.id, schoolId: school.id, deletedAt: null },
    });
    if (dup) {
      throw new BadRequestException('School is already shortlisted for this lead.');
    }

    const softDeleted = await this.prisma.shortlist.findFirst({
      where: { leadId: lead.id, schoolId: school.id },
    });

    const shortlistCount = await this.prisma.shortlist.count({
      where: { leadId: lead.id, deletedAt: null },
    });

    const shortlist = softDeleted
      ? await this.prisma.shortlist.update({
          where: { id: softDeleted.id },
          data: {
            deletedAt: null,
            notes: body.notes || body.note || null,
            priorityOrder: body.priority_order || body.priorityOrder || shortlistCount + 1,
            matchScore: Number(body.match_score || body.matchScore || 80),
            addedById: user.id,
          },
          include: { school: true },
        })
      : await this.prisma.shortlist.create({
          data: {
            leadId: lead.id,
            schoolId: school.id,
            notes: body.notes || body.note || null,
            priorityOrder: body.priority_order || body.priorityOrder || shortlistCount + 1,
            matchScore: Number(body.match_score || body.matchScore || 80),
            addedById: user.id,
          },
          include: { school: true },
        });

    if (['new', 'NEW_LEAD', 'contacted', 'CONTACTED', 'qualified'].includes(lead.status)) {
      await this.prisma.lead.update({
        where: { id: lead.id },
        data: { status: 'shortlisted' },
      });
    }

    return shortlist;
  }

  async updateShortlistNote(idOrNumber: string, schoolRef: string, body: any) {
    const lead = await this.resolveLead(idOrNumber);
    const school = await this.prisma.school.findFirst({
      where: { OR: [{ id: schoolRef }, { schoolCode: schoolRef }] },
    });
    const sl = await this.prisma.shortlist.findFirst({
      where: { leadId: lead.id, schoolId: school?.id || schoolRef, deletedAt: null },
    });
    if (!sl) throw new NotFoundException('Shortlist entry not found.');
    return this.prisma.shortlist.update({
      where: { id: sl.id },
      data: {
        notes: body.note ?? body.notes ?? sl.notes,
        priorityOrder: body.priority_order ?? body.priorityOrder ?? sl.priorityOrder,
      },
      include: { school: true },
    });
  }

  async removeFromShortlist(idOrNumber: string, schoolRef: string) {
    const lead = await this.resolveLead(idOrNumber);
    const school = await this.prisma.school.findFirst({
      where: { OR: [{ id: schoolRef }, { schoolCode: schoolRef }] },
    });
    const sl = await this.prisma.shortlist.findFirst({
      where: { leadId: lead.id, schoolId: school?.id || schoolRef, deletedAt: null },
    });
    if (!sl) throw new NotFoundException('Shortlist entry not found.');
    await this.prisma.shortlist.update({
      where: { id: sl.id },
      data: { deletedAt: new Date() },
    });
    return { removed: true };
  }

  // Legacy Verification & Activity Confirmation Bridge for test_25_features.js
  async submitForVerification(id: string, user: any) {
    const lead = await this.resolveLead(id);
    const updated = await this.prisma.lead.update({
      where: { id: lead.id },
      data: { verificationStatus: 'PENDING_VERIFICATION', version: { increment: 1 } },
    });
    await this.notifications.notifyRoles(['SENIOR_MANAGER', 'SUPER_ADMIN'], {
      type: 'lead_assigned',
      title: `Lead Submitted for Verification: ${lead.leadNumber}`,
      message: `${user.fullName} submitted ${lead.studentName} for Manager verification.`,
      relatedEntityId: lead.id,
      relatedEntityType: 'lead',
    });
    return updated;
  }

  async verifyLead(id: string, decision: string, returnRemarks: string, user: any) {
    const lead = await this.resolveLead(id);
    const upper = String(decision || 'APPROVE').toUpperCase();
    if (upper === 'PENDING_FOLLOWUP' || upper === 'NO_ANSWER') {
      return this.prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: 'contacted',
          verificationStatus: 'PENDING_VERIFICATION',
          returnRemarks: returnRemarks || 'Parent did not pick call — kept in Pending Follow-up (Not Fake)',
          nextFollowUpDate: new Date(Date.now() + 2 * 86_400_000),
          version: { increment: 1 },
        },
      });
    }
    const approved = upper === 'APPROVE' || upper === 'GENUINE';
    return this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        status: approved ? 'qualified' : lead.status,
        verificationStatus: approved ? 'APPROVED' : 'RETURNED',
        verifiedById: user.id,
        verifiedAt: new Date(),
        returnRemarks: approved ? null : returnRemarks || 'Correction required by Manager',
        version: { increment: 1 },
      },
    });
  }

  async logActivityConfirmation(id: string, body: any, user: any) {
    const lead = await this.resolveLead(id);
    const activity = await this.prisma.activityConfirmation.create({
      data: {
        leadId: lead.id,
        counsellorId: user.id,
        activityType: body.type || 'PHONE_CALL',
        notes: body.notes || 'Contact attempt logged',
        status: 'PENDING',
      },
    });
    return activity;
  }

  async confirmActivity(activityId: string, body: any, user: any) {
    const existing = await this.prisma.activityConfirmation.findUnique({
      where: { id: activityId },
    });
    if (!existing) throw new NotFoundException('Activity confirmation record not found.');
    return this.prisma.activityConfirmation.update({
      where: { id: activityId },
      data: {
        status: 'CONFIRMED',
        outcome: body.outcome || 'CONNECTED',
        notes: body.notes || existing.notes,
        confirmedAt: new Date(),
        confirmedById: user.id,
      },
    });
  }

  private formatLeadExcelDate(d: any): string {
    if (!d) return '—';
    const date = new Date(d);
    if (isNaN(date.getTime())) return '—';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(date.getDate()).padStart(2, '0');
    const month = months[date.getMonth()];
    const year = date.getFullYear();
    return `${day} ${month} ${year}`;
  }

  private autoFitLeadColumns(rows: any[]) {
    if (!rows || !rows.length) return [];
    const colWidths: Record<string, number> = {};
    const keys = Object.keys(rows[0]);
    for (const key of keys) {
      colWidths[key] = key.length;
    }
    for (const row of rows) {
      for (const key of keys) {
        const val = row[key];
        const len = val !== null && val !== undefined ? String(val).length : 0;
        if (len > colWidths[key]) {
          colWidths[key] = Math.min(len, 45);
        }
      }
    }
    return keys.map((k) => ({ wch: Math.max(colWidths[k] + 3, 12) }));
  }

  buildLeadsExcelBuffer(leads: any[]): Buffer {
    // Deduplicate leads by unique leadNumber / id
    const seen = new Set<string>();
    const uniqueLeads: any[] = [];
    for (const l of leads) {
      const key = (l.leadNumber || l.id || '').trim().toUpperCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        uniqueLeads.push(l);
      }
    }

    const rows = uniqueLeads.map((l) => {
      let primaryMobile = l.parentPhone || l.mobile || '';
      const digits = primaryMobile.replace(/\D/g, '');
      if (digits.length === 10) primaryMobile = `+91${digits}`;
      else if (digits.length === 12 && digits.startsWith('91')) primaryMobile = `+${digits}`;

      let altMobile = l.alternateMobile || '—';
      if (altMobile !== '—') {
        const altDigits = altMobile.replace(/\D/g, '');
        if (altDigits.length === 10) altMobile = `+91${altDigits}`;
        else if (altDigits.length === 12 && altDigits.startsWith('91')) altMobile = `+${altDigits}`;
      }

      let guardianMobile = l.guardianMobile || '—';
      if (guardianMobile !== '—') {
        const gDigits = guardianMobile.replace(/\D/g, '');
        if (gDigits.length === 10) guardianMobile = `+91${gDigits}`;
        else if (gDigits.length === 12 && gDigits.startsWith('91')) guardianMobile = `+${gDigits}`;
      }

      return {
        'LEAD ID': l.leadNumber,
        'ACADEMIC YEAR': l.academicYear || '2026-27',
        'STUDENT NAME': l.studentName,
        "FATHER'S NAME": l.fatherName || l.parentName || '—',
        "FATHER'S OCCUPATION": l.fatherOccupation || '—',
        "MOTHER'S NAME": l.motherName || '—',
        "MOTHER'S OCCUPATION": l.motherOccupation || '—',
        'GUARDIAN NAME': l.guardianName || '—',
        'GUARDIAN MOBILE': guardianMobile,
        'MOBILE PRIMARY': primaryMobile,
        'MOBILE ALT': altMobile,
        'WHATSAPP NUMBER': l.whatsappNumber || primaryMobile,
        'PARENT EMAIL': l.parentEmail || '—',
        'GENDER': l.studentGender || '—',
        'DOB': this.formatLeadExcelDate(l.studentDob),
        'CURRENT GRADE': l.currentGrade || '—',
        'APPLYING CLASS': l.applyingForGrade || (l.classGrade ? `Class ${l.classGrade}` : '—'),
        'RESIDENT CITY': l.city || '—',
        'PREFERRED LOCATION': l.preferredLocation || '—',
        'PREFERRED BOARD': l.preferredBoard || '—',
        'SCHOOL TYPE PREFERENCE': l.boardingPreference || 'Boarding',
        'ANNUAL BUDGET': l.annualBudget || (l.budgetMax ? `₹${(l.budgetMax / 100000).toFixed(1)} Lakhs` : '—'),
        'GENUINE LEAD?': l.isGenuine ? 'Yes (Genuine)' : 'No (Junk)',
        'PARENT REQUIREMENTS': l.parentRequirements || '—',
        'STATUS': l.status,
        'PRIORITY': l.priority || 'MEDIUM',
        'LEAD SCORE': l.score || 0,
        'ASSIGNED COUNSELLOR': l.assignedCounsellor?.fullName || 'Unassigned',
        'ASSIGNED MANAGER': l.assignedManager?.fullName || 'Unassigned',
        'APPLICATIONS': Array.isArray(l.applications) ? l.applications.map((a: any) => `${a.admissionNumber} (${a.schoolName || 'School'})`).join('; ') : (l.applications || 'None'),
        'DPDP CONSENT': l.dpdpConsent ? 'Consented' : 'Pending',
        'CREATED AT': this.formatLeadExcelDate(l.createdAt),
      };
    });

    const cleanRows = (rows.length ? rows : [{ Status: 'No leads available' }]).map((r: any) => {
      const obj: Record<string, any> = {};
      for (const [k, v] of Object.entries(r)) {
        obj[k] = typeof v === 'string' ? sanitizeSpreadsheetCell(v) : v;
      }
      return obj;
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(cleanRows);
    ws['!cols'] = this.autoFitLeadColumns(cleanRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet 1 - Leads');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  }
}
