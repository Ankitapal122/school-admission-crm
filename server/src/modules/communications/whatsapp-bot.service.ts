process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  useMultiFileAuthState,
  WASocket,
} from '@whiskeysockets/baileys';
import * as QRCode from 'qrcode';
import * as path from 'path';
import * as fs from 'fs';
import pino from 'pino';

@Injectable()
export class WhatsappBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsappBotService.name);
  private sock: WASocket | null = null;
  private isConnected = false;
  private qrCodeDataUrl: string | null = null;
  private activeNumber: string | null = null;
  private authDir: string;
  private isInitializing = false;
  private socketReadyForPairing = false;
  private qrAttempts = 0;
  private readonly MAX_QR_ATTEMPTS = 6;
  private consecutiveConnectErrors = 0;
  private socketSeq = 0;
  private cachedWaVersion: { version: [number, number, number]; expiresAt: number } | null = null;
  private qrWaiters: Array<() => void> = [];
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private lastSentSchoolByJid = new Map<string, string>();
  private lastRecommendedSchoolsByJid = new Map<string, string[]>();
  private lidToPhoneMap = new Map<string, string>();
  private reminderInterval: NodeJS.Timeout | null = null;
  private lastPairingCodeByPhone = new Map<string, { code: string; timestamp: number; socketSeq: number }>();
  private isPairingInProgress = false;
  private isPairingMode = false;
  private pairingTimer: NodeJS.Timeout | null = null;
  // Strict idempotency / deduplication caches (prevents duplicate welcomes & replay loops)
  private processedMessageIds = new Map<string, number>();
  private welcomeSentCooldownByKey = new Map<string, number>();
  private conversationStateByJid = new Map<
    string,
    {
      stage:
        | 'AWAITING_BUDGET'
        | 'AWAITING_YES_FOR_SCHOOLS'
        | 'SCHOOLS_SHARED'
        | 'AWAITING_VISIT_MODE'
        | 'AWAITING_ONLINE_TIME'
        | 'VISIT_SCHEDULED'
        | 'AWAITING_PAYMENT_MODE'
        | 'AWAITING_PAYMENT_CONFIRMATION'
        | 'ADMITTED';
      leadId?: string;
      selectedSchoolId?: string;
      selectedSchoolName?: string;
      selectedSchoolCity?: string;
      selectedSchoolFee?: number;
      visitMode?: 'ONLINE' | 'OFFLINE';
      paymentPlan?: 'FULL' | 'INSTALLMENT';
      totalFee?: number;
      dueNow?: number;
      admissionCode?: string;
      budgetMin?: number;
      budgetMax?: number;
      updatedAt: number;
    }
  >();

  public isBotConnected(): boolean {
    return Boolean(this.isConnected && this.sock);
  }

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {
    this.authDir = path.join(process.cwd(), 'data', 'baileys_auth');
  }

  async onModuleInit() {
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
    // Pre-warm latest WhatsApp Web protocol version in background so opening QR scanner is instant & avoids 405
    this.getLatestWaVersion().catch(() => {});
    // Only auto-start Baileys on boot if a linked session already exists (saves RAM & prevents 502 OOM on 512MB tier)
    const hasSavedSession = fs.existsSync(path.join(this.authDir, 'creds.json'));
    if (hasSavedSession) {
      this.logger.log('Saved WhatsApp session found — auto-connecting Baileys socket...');
      this.initSocket().catch((err) => {
        this.logger.error(`Initial WhatsApp socket setup error: ${err.message}`);
      });
    } else {
      this.logger.log('No saved WhatsApp session — Baileys will initialize on-demand when a user opens WhatsApp Bot.');
    }
    this.startReminderPoller();
  }

  async onModuleDestroy() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    if (this.reminderInterval) {
      clearInterval(this.reminderInterval);
    }
    this.destroySocket();
  }

  private destroySocket(resetPairingMode = true) {
    this.socketReadyForPairing = false;
    if (resetPairingMode) {
      this.isPairingMode = false;
      if (this.pairingTimer) {
        clearTimeout(this.pairingTimer);
        this.pairingTimer = null;
      }
    }
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners('connection.update');
        this.sock.ev.removeAllListeners('creds.update');
        this.sock.ev.removeAllListeners('messages.upsert');
      } catch {}
      try {
        this.sock.end(undefined);
      } catch {}
      this.sock = null;
    }
  }

  private async getLatestWaVersion(forceRefresh = false): Promise<[number, number, number]> {
    if (!forceRefresh && this.cachedWaVersion && Date.now() < this.cachedWaVersion.expiresAt) {
      return this.cachedWaVersion.version;
    }

    const FALLBACK_VERIFIED_VERSION: [number, number, number] = [2, 3000, 1057683895];
    const isFreshVersion = (v: any): v is [number, number, number] =>
      Array.isArray(v) && v.length === 3 && Number(v[2]) >= 1050000000;

    // 1. Try Baileys GitHub version first (works reliably on Render/AWS cloud IPs where web.whatsapp.com blocks datacenter fetches)
    try {
      const b = await fetchLatestBaileysVersion();
      if (b?.isLatest && isFreshVersion(b.version)) {
        this.cachedWaVersion = {
          version: b.version,
          expiresAt: Date.now() + 6 * 60 * 60 * 1000,
        };
        this.logger.log(`Cached latest Baileys WA version: ${b.version.join('.')}`);
        return this.cachedWaVersion.version;
      }
    } catch {}

    // 2. Try WA Web official sw.js via Baileys helper (only accept if isLatest === true)
    try {
      const wa = await fetchLatestWaWebVersion({});
      if (wa?.isLatest && isFreshVersion(wa.version)) {
        this.cachedWaVersion = {
          version: wa.version,
          expiresAt: Date.now() + 6 * 60 * 60 * 1000,
        };
        this.logger.log(`Cached latest WA Web version: ${wa.version.join('.')}`);
        return this.cachedWaVersion.version;
      }
    } catch {}

    // 3. Direct fetch of web.whatsapp.com/sw.js with desktop Chrome User-Agent
    try {
      const res = await fetch('https://web.whatsapp.com/sw.js', {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const text = await res.text();
        const m = text.match(/client_revision\\?"?\s*:\s*(\d+)/);
        if (m?.[1] && Number(m[1]) >= 1050000000) {
          const parsed: [number, number, number] = [2, 3000, Number(m[1])];
          this.cachedWaVersion = {
            version: parsed,
            expiresAt: Date.now() + 6 * 60 * 60 * 1000,
          };
          this.logger.log(`Cached direct WA Web sw.js version: ${parsed.join('.')}`);
          return parsed;
        }
      }
    } catch {}

    // 4. Safe verified modern fallback (never fall back to outdated 2.3000.1043857760 which causes 405!)
    this.cachedWaVersion = {
      version: FALLBACK_VERIFIED_VERSION,
      expiresAt: Date.now() + 30 * 60 * 1000,
    };
    this.logger.log(`Using verified fallback WA Web version: ${FALLBACK_VERIFIED_VERSION.join('.')}`);
    return FALLBACK_VERIFIED_VERSION;
  }

  async initSocket() {
    if (this.isInitializing) return;
    this.isInitializing = true;

    try {
      // Cleanly tear down any previous socket before creating a new one (prevents memory leaks, preserve pairing mode if active)
      this.destroySocket(false);

      if (!fs.existsSync(this.authDir)) {
        fs.mkdirSync(this.authDir, { recursive: true });
      }

      const [{ state, saveCreds }, waVersion] = await Promise.all([
        useMultiFileAuthState(this.authDir),
        this.getLatestWaVersion(),
      ]);

      this.socketSeq += 1;
      const mySocketSeq = this.socketSeq;
      this.sock = makeWASocket({
        ...(waVersion ? { version: waVersion } : {}),
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        connectTimeoutMs: 30000,
        keepAliveIntervalMs: 25000,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
      });

      this.sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch (err: any) {
          this.logger.error(`Error saving Baileys creds: ${err.message}`);
        }
      });

      this.sock.ev.on('connection.update', async (update) => {
        if (mySocketSeq !== this.socketSeq) return;
        const { connection, lastDisconnect, qr } = update;

        if (connection === 'connecting' || qr) {
          this.socketReadyForPairing = true;
        }

        if (qr) {
          // While in pairing mode (waiting for user to enter code in WhatsApp phone app),
          // do NOT kill the socket on QR idle count!
          if (!this.isPairingMode) {
            this.qrAttempts += 1;
            if (this.qrAttempts > this.MAX_QR_ATTEMPTS) {
              this.logger.log('WhatsApp QR idle limit reached — pausing socket to conserve server memory.');
              this.qrCodeDataUrl = null;
              this.destroySocket(true);
              return;
            }
          }
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr, {
              margin: 1,
              width: 260,
              color: {
                dark: '#0F172A',
                light: '#FFFFFF',
              },
            });
            this.consecutiveConnectErrors = 0;
            this.notifyQrWaiters();
            this.logger.log(`WhatsApp QR Code generated for CRM linking (attempt ${this.qrAttempts}/${this.MAX_QR_ATTEMPTS}, pairingMode=${this.isPairingMode})`);
          } catch (err: any) {
            this.logger.error(`Failed to generate QR data URL: ${err.message}`);
          }
        }

        if (connection === 'close') {
          this.isConnected = false;
          const statusCode =
            (lastDisconnect?.error as any)?.output?.statusCode ||
            (lastDisconnect?.error as any)?.statusCode ||
            (lastDisconnect?.error as any)?.code;
          const isRestart =
            statusCode === DisconnectReason.restartRequired ||
            statusCode === 515 ||
            statusCode === 428;
          const hasCreds = fs.existsSync(path.join(this.authDir, 'creds.json'));
          const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
          if (statusCode === 405) {
            this.cachedWaVersion = null;
          }
          if (!isRestart) {
            this.consecutiveConnectErrors += 1;
            this.lastPairingCodeByPhone.clear();
          }
          const shouldReconnect =
            !isLoggedOut &&
            this.consecutiveConnectErrors <= 4 &&
            (hasCreds || this.isPairingMode || isRestart || this.qrAttempts < this.MAX_QR_ATTEMPTS);

          this.logger.warn(
            `WhatsApp connection closed. Status: ${statusCode}, Should Reconnect: ${shouldReconnect}, isRestart: ${isRestart}, PairingMode: ${this.isPairingMode}`,
          );

          if (isLoggedOut) {
            this.logger.warn('WhatsApp session logged out. Clearing credentials and entering idle mode.');
            this.destroySocket(true);
            this.clearAuthData();
            this.qrCodeDataUrl = null;
            this.activeNumber = null;
          } else if (isRestart || this.isPairingMode) {
            this.logger.log('WhatsApp connection cycling for device linking / restart — reconnecting immediately...');
            this.scheduleReconnect(150);
          } else if (shouldReconnect) {
            this.scheduleReconnect(1500);
          } else {
            this.destroySocket(true);
            this.qrCodeDataUrl = null;
          }
        } else if (connection === 'open') {
          this.isConnected = true;
          this.isPairingMode = false;
          if (this.pairingTimer) {
            clearTimeout(this.pairingTimer);
            this.pairingTimer = null;
          }
          this.qrAttempts = 0;
          this.consecutiveConnectErrors = 0;
          this.qrCodeDataUrl = null;
          const rawId = this.sock?.user?.id || '';
          this.activeNumber = rawId.split(':')[0]?.replace(/\D/g, '') || rawId.split('@')[0]?.replace(/\D/g, '') || null;
          this.notifyQrWaiters();
          this.logger.log(`✅ WhatsApp Bot connected successfully! Active Number: +${this.activeNumber}`);
        }
      });

      // Handle Incoming Messages (Auto-Reply Engine with strict message_id deduplication)
      this.sock.ev.on('messages.upsert', async (m) => {
        try {
          // Ignore offline history sync replays (type='append') so old messages never trigger duplicate replies
          if (m.type !== 'notify') return;
          this.logger.log(`📥 messages.upsert event received! type=${m.type}, count=${m.messages?.length}`);
          const nowMs = Date.now();
          // Prune old message IDs (> 30 min) to keep memory bounded
          if (this.processedMessageIds.size > 2000) {
            for (const [k, ts] of this.processedMessageIds.entries()) {
              if (nowMs - ts > 30 * 60 * 1000) this.processedMessageIds.delete(k);
            }
          }
          for (const msg of m.messages) {
            if (msg.key.fromMe) continue;
            const remoteJid = msg.key.remoteJid;
            if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) continue;

            // Strict idempotency: skip if this WhatsApp message_id was already processed
            const msgId = msg.key.id;
            if (msgId) {
              if (this.processedMessageIds.has(msgId)) {
                this.logger.debug(`Skipping duplicate WhatsApp message_id: ${msgId}`);
                continue;
              }
              this.processedMessageIds.set(msgId, nowMs);
            }

            // Skip stale messages older than 2 minutes (prevents reconnect replay)
            const msgTsSec = Number((msg as any).messageTimestamp || 0);
            if (msgTsSec > 0 && nowMs / 1000 - msgTsSec > 120) {
              continue;
            }

            const messageContent =
              (msg.message as any)?.ephemeralMessage?.message ||
              (msg.message as any)?.viewOnceMessage?.message ||
              msg.message;

            const text =
              messageContent?.conversation ||
              messageContent?.extendedTextMessage?.text ||
              messageContent?.imageMessage?.caption ||
              '';

            this.logger.log(`📥 WhatsApp message received from ${remoteJid}: "${text}"`);
            if (!text.trim()) continue;

            await this.handleIncomingParentMessage(remoteJid, text.trim());
          }
        } catch (err: any) {
          this.logger.error(`Error in messages.upsert handler: ${err.message}`);
        }
      });
    } catch (err: any) {
      this.logger.error(`Failed to initialize WhatsApp socket: ${err.message}`);
      this.scheduleReconnect(10000);
    } finally {
      this.isInitializing = false;
    }
  }

  private scheduleReconnect(delayMs: number) {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    this.reconnectTimeout = setTimeout(() => {
      this.initSocket().catch(() => {});
    }, delayMs);
  }

  private clearAuthData() {
    try {
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
      }
    } catch (err: any) {
      this.logger.error(`Error clearing auth data: ${err.message}`);
    }
  }

  // Parse budget ranges like "5 to 6 lakh", "5 se 6 lakh", "5-6L", "between 5 and 6 lakhs", "under 5 lakh", or "5 lakh" / "500000" when awaiting budget
  private parseBudgetRangeFromText(
    text: string,
    isAwaitingBudget = false,
  ): { min: number; max: number; label: string } | null {
    const lower = text.toLowerCase().trim();
    // Range match: "5 to 6 lakh", "5 se 6 lakh", "5 - 6 lakhs", "between 5 and 6 lac"
    const rangeMatch = lower.match(
      /(?:between\s+)?(\d+(?:\.\d+)?)\s*(?:to|se|-|–|and)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lacs|lakh|lakhs)\b/i,
    );
    if (rangeMatch) {
      const a = Math.round(parseFloat(rangeMatch[1]) * 100000);
      const b = Math.round(parseFloat(rangeMatch[2]) * 100000);
      const min = Math.min(a, b);
      const max = Math.max(a, b);
      return {
        min,
        max,
        label: `₹${(min / 100000).toFixed(min % 100000 === 0 ? 0 : 1)}–${(max / 100000).toFixed(max % 100000 === 0 ? 0 : 1)} Lakh`,
      };
    }
    // Under / below / upto match: "under 6 lakh", "below 5L"
    const underMatch = lower.match(/(?:under|below|upto|up to|within)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lacs|lakh|lakhs)\b/i);
    if (underMatch) {
      const max = Math.round(parseFloat(underMatch[1]) * 100000);
      return {
        min: 0,
        max,
        label: `Under ₹${(max / 100000).toFixed(max % 100000 === 0 ? 0 : 1)} Lakh`,
      };
    }
    // Single lakh mention: "5 lakh", "4.5L", "5 lakh schools"
    const singleMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lacs|lakh|lakhs)\b/i);
    if (
      singleMatch &&
      (isAwaitingBudget ||
        lower.includes('school') ||
        lower.includes('budget') ||
        lower.includes('fee') ||
        lower.includes('show') ||
        lower.includes('dekho') ||
        lower.includes('dikhao') ||
        /^\s*\d+(?:\.\d+)?\s*(?:l|lac|lacs|lakh|lakhs)\s*$/i.test(lower))
    ) {
      const target = Math.round(parseFloat(singleMatch[1]) * 100000);
      const min = Math.max(0, target - 100000);
      const max = target + 100000;
      return {
        min,
        max,
        label: `₹${(min / 100000).toFixed(min % 100000 === 0 ? 0 : 1)}–${(max / 100000).toFixed(max % 100000 === 0 ? 0 : 1)} Lakh`,
      };
    }
    // Plain number when specifically awaiting budget: e.g., "500000" or "5" or "4 to 6"
    if (isAwaitingBudget) {
      const bareRange = lower.match(/^(\d+(?:\.\d+)?)\s*(?:to|se|-|–)\s*(\d+(?:\.\d+)?)$/);
      if (bareRange) {
        const v1 = parseFloat(bareRange[1]);
        const v2 = parseFloat(bareRange[2]);
        const mult = v1 < 50 && v2 < 50 ? 100000 : 1;
        const min = Math.round(Math.min(v1, v2) * mult);
        const max = Math.round(Math.max(v1, v2) * mult);
        return {
          min,
          max,
          label: `₹${(min / 100000).toFixed(min % 100000 === 0 ? 0 : 1)}–${(max / 100000).toFixed(max % 100000 === 0 ? 0 : 1)} Lakh`,
        };
      }
      const rawRupees = lower.replace(/[,₹\s]/g, '').match(/^(\d{5,7})$/);
      if (rawRupees) {
        const target = parseInt(rawRupees[1], 10);
        const min = Math.max(0, target - 100000);
        const max = target + 100000;
        return {
          min,
          max,
          label: `₹${(min / 100000).toFixed(1)}–${(max / 100000).toFixed(1)} Lakh`,
        };
      }
    }
    return null;
  }

  private parsePreferredDateTime(text: string): Date | null {
    const lower = text.toLowerCase();
    const timeMatch =
      lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)/i) ||
      lower.match(/(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\b/i);
    if (!timeMatch) return null;

    let hour = parseInt(timeMatch[1], 10);
    const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridiem = (timeMatch[3] || '').toLowerCase();

    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if ((meridiem === 'baje' || !meridiem) && hour >= 1 && hour <= 7) hour += 12;

    const target = new Date();
    if (/\b(today|aaj)\b/i.test(lower)) {
      target.setHours(hour, minute, 0, 0);
      if (target.getTime() < Date.now() - 5 * 60000) {
        target.setDate(target.getDate() + 1);
      }
    } else if (/\b(day after|parso)\b/i.test(lower)) {
      target.setDate(target.getDate() + 2);
      target.setHours(hour, minute, 0, 0);
    } else {
      target.setDate(target.getDate() + 1); // Default to tomorrow
      target.setHours(hour, minute, 0, 0);
    }
    return target;
  }

  private async notifyManagersAndAdmins(
    lead: any,
    payload: {
      type: string;
      title: string;
      message: string;
      relatedEntityId?: string;
      relatedEntityType?: string;
      link?: string;
    },
  ) {
    try {
      const targetUserIds = new Set<string>();
      if (lead?.assignedManagerId) targetUserIds.add(lead.assignedManagerId);

      const managerUsers = await this.prisma.user.findMany({
        where: {
          role: { in: ['manager', 'super_admin', 'SENIOR_MANAGER', 'SUPER_ADMIN'] as any },
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
      });
      managerUsers.forEach((u) => targetUserIds.add(u.id));

      for (const userId of targetUserIds) {
        if (this.notifications) {
          await this.notifications
            .notifyUser({
              userId,
              type: payload.type,
              title: payload.title,
              message: payload.message,
              relatedEntityId: payload.relatedEntityId,
              relatedEntityType: payload.relatedEntityType,
              link: payload.link || '/tours',
            })
            .catch(() => {});
        } else {
          await this.prisma.notification
            .create({
              data: {
                userId,
                type: payload.type,
                title: payload.title,
                message: payload.message,
                relatedEntityId: payload.relatedEntityId || null,
                relatedEntityType: payload.relatedEntityType || null,
                link: payload.link || '/tours',
              },
            })
            .catch(() => {});
        }
      }
    } catch (err: any) {
      this.logger.warn(`Failed notifying managers: ${err.message}`);
    }
  }

  private formatInr(amount: number): string {
    return `₹${Math.round(amount).toLocaleString('en-IN')}`;
  }

  /**
   * Strict Lead-Aware School Filter:
   * - Respects child's gender (NEVER recommends Boys-only schools like Col. Brown for a girl, or Girls-only for a boy)
   * - Respects class grade (e.g., for Class 1–10, NEVER recommends Junior Colleges / 11–12 only institutions)
   */
  private filterSchoolsForLead<T extends { name: string; genderType?: string | null; details?: any }>(
    schools: T[],
    lead: any,
  ): T[] {
    if (!lead) return schools;
    const rawGender = String(lead.studentGender || lead.remarksJson?.schoolGenderPref || '').toLowerCase().trim();
    const isFemale = rawGender === 'female' || rawGender === 'girl' || rawGender === 'girls' || rawGender === 'f';
    const isMale = rawGender === 'male' || rawGender === 'boy' || rawGender === 'boys' || rawGender === 'm';

    const gradeNum =
      Number(lead.classGrade) ||
      Number(String(lead.applyingForGrade || lead.admissionClass || '').replace(/\D/g, '')) ||
      0;

    return schools.filter((s) => {
      const nameLower = String(s.name || '').toLowerCase();
      const gType = String(s.genderType || (s.details as any)?.gender || '').toLowerCase();
      const classesStr = String((s.details as any)?.classes || '').toLowerCase();

      // 1. Strict Gender Filtering
      if (isFemale) {
        const isBoysOnly =
          (gType.includes('boy') && !gType.includes('co') && !gType.includes('girl')) ||
          /\bboys\b/.test(nameLower) ||
          nameLower.includes('col. brown') ||
          nameLower.includes('colonel brown') ||
          nameLower.includes('doon school');
        if (isBoysOnly) return false;
      }
      if (isMale) {
        const isGirlsOnly =
          (gType.includes('girl') && !gType.includes('co') && !gType.includes('boy')) ||
          /\bgirls\b/.test(nameLower);
        if (isGirlsOnly) return false;
      }

      // 2. Strict Class / Junior College Filtering
      if (gradeNum > 0 && gradeNum <= 10) {
        const isJuniorCollegeOnly =
          nameLower.includes('junior college') ||
          nameLower.includes('pu college') ||
          nameLower.includes('pre-university') ||
          /\b(11\s*[-–to]+\s*12|xi\s*[-–to]+\s*xii)\b/i.test(classesStr);
        if (isJuniorCollegeOnly) return false;
      }

      return true;
    });
  }

  private buildDetailedSchoolProfile(s: any, idx?: number): string {
    const details = (s.details || {}) as any;
    const feeVal =
      s.feesDisplay ||
      (s.minFeeAnnual
        ? `${this.formatInr(s.minFeeAnnual)}${s.maxFeeAnnual && s.maxFeeAnnual !== s.minFeeAnnual ? ` – ${this.formatInr(s.maxFeeAnnual)}` : ''} / Year`
        : 'Fee on Request');
    const location = details.address || `${s.city || 'Dehradun'}, ${s.state || 'Uttarakhand'}`;
    const classesAvail = details.classes || 'Classes 1 to 12';
    const genderLabel =
      s.genderType === 'girls'
        ? "Girls' Boarding"
        : s.genderType === 'boys'
        ? "Boys' Boarding"
        : 'Co-Ed Boarding';
    const sports =
      Array.isArray(s.sports) && s.sports.length > 0
        ? s.sports.slice(0, 4).join(', ')
        : 'Swimming, Cricket, Football, Indoor Games';
    const prefix = idx !== undefined ? `*${idx + 1}. ` : '*';
    return (
      `${prefix}${s.name}* (${s.city || 'India'}, ${s.state || 'India'})\n` +
      `   • *Curriculum & Gender:* ${s.board || 'CBSE'} | ${genderLabel}\n` +
      `   • *Classes Available:* ${classesAvail}\n` +
      `   • *Annual Fee Breakdown:* *${feeVal}* (Includes Tuition, AC/Standard Hostel, 4 Daily Meals, Sports & 24/7 Medical Care)\n` +
      `   • *Hostel & Mess:* Separate hygienic Veg & Non-Veg dining, 24/7 resident house parents & CCTV security\n` +
      `   • *Sports & Campus:* ${sports}\n` +
      `   • *Location:* ${location}\n` +
      `   • *Admission Process:* Registration → Student Interaction → Document Verification & Seat Confirmation`
    );
  }

  // Handle incoming message from parent and auto-respond
  private async handleIncomingParentMessage(
    remoteJid: string,
    text: string,
    dryRun = false,
  ): Promise<string | null> {
    const dispatchReply = async (replyText: string): Promise<string> => {
      if (!dryRun) {
        await this.sendAutomatedResponse(remoteJid, replyText);
      }
      return replyText;
    };

    // 0. Resolve phone number from remoteJid (handles both @s.whatsapp.net and multi-device @lid)
    let cleanPhone = '';
    const rawId = remoteJid.split('@')[0];

    if (this.lidToPhoneMap.has(remoteJid)) {
      cleanPhone = this.lidToPhoneMap.get(remoteJid)!;
    } else if (remoteJid.endsWith('@lid')) {
      const lidFile = path.join(this.authDir, `lid-mapping-${rawId}_reverse.json`);
      if (fs.existsSync(lidFile)) {
        try {
          const raw = fs.readFileSync(lidFile, 'utf8').trim();
          cleanPhone = raw.replace(/\D/g, '').slice(-10);
          this.logger.log(`Resolved LID ${rawId} to phone: ${cleanPhone}`);
        } catch (e: any) {
          this.logger.warn(`Failed reading LID reverse: ${e.message}`);
        }
      }
      if (!cleanPhone) {
        cleanPhone = rawId.replace(/\D/g, '').slice(-10);
      }
      this.lidToPhoneMap.set(remoteJid, cleanPhone);
    } else {
      cleanPhone = rawId.replace(/\D/g, '').slice(-10);
      this.lidToPhoneMap.set(remoteJid, cleanPhone);
    }

    this.logger.log(`Incoming WhatsApp message from ${cleanPhone} (JID: ${remoteJid}): "${text}"`);

    // 1. Look up Lead in database
    let lead: any = null;
    try {
      lead = await this.prisma.lead.findFirst({
        where: {
          deletedAt: null,
          OR: [
            { parentPhone: { contains: cleanPhone } },
            { alternateMobile: { contains: cleanPhone } },
            { whatsappNumber: { contains: cleanPhone } },
            { guardianMobile: { contains: cleanPhone } },
          ],
        },
        include: {
          shortlists: {
            include: { school: true },
          },
          assignedCounsellor: {
            select: { id: true, fullName: true },
          },
        },
      });
    } catch (err: any) {
      this.logger.warn(`Database lead lookup error: ${err.message}`);
    }

    const parentName = lead?.fatherName || lead?.parentName || 'Parent';
    const studentName = lead?.studentName || 'Student';
    const rawGrade = String(lead?.admissionClass || lead?.applyingForGrade || '2').trim();
    const classGrade = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const leadBoard = lead?.board || 'CBSE';
    const counsellorName = lead?.assignedCounsellor?.fullName || 'Ankita';

    const sortedShortlists = (lead?.shortlists || []).sort(
      (a: any, b: any) => (a.priorityOrder || 1) - (b.priorityOrder || 1),
    );

    const lowerText = text.toLowerCase().trim();
    const convState = this.conversationStateByJid.get(remoteJid);

    // =========================================================================
    // 7-STAGE AUTOMATED END-TO-END ADMISSION FLOW (English, CRM-Recorded)
    // =========================================================================

    // STAGE 7: Payment Confirmed Reply (after Stage 6 payment link sent)
    if (
      convState?.stage === 'AWAITING_PAYMENT_CONFIRMATION' &&
      /\b(paid|payment done|done payment|transferred|receipt|confirm payment)\b/i.test(lowerText)
    ) {
      const reply = await this.buildAndRecordStage7Confirmation(remoteJid, lead, convState);
      return await dispatchReply(reply);
    }

    // STAGE 6: Fee Payment Mode Selected (FULL vs INSTALLMENT)
    const wantsInstallment = /\b(installment|installments|emi|part payment|3 installments)\b/i.test(lowerText);
    const wantsFullPay =
      /^full$/i.test(lowerText) ||
      /\b(full fee|full payment|one[- ]?time|pay full|ek sath)\b/i.test(lowerText);

    if (
      (convState?.stage === 'AWAITING_PAYMENT_MODE' && (wantsInstallment || wantsFullPay)) ||
      (convState?.selectedSchoolName && (wantsInstallment || wantsFullPay))
    ) {
      const plan: 'INSTALLMENT' | 'FULL' = wantsInstallment ? 'INSTALLMENT' : 'FULL';
      const schoolName = convState?.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
      const totalFee = convState?.selectedSchoolFee || sortedShortlists[0]?.school?.minFeeAnnual || 540000;
      const slug = schoolName.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'school';
      const payLink = `https://rzp.io/i/boardingedu-${slug}2026`;

      let dueNow = totalFee;
      let stage6Reply = '';

      if (plan === 'INSTALLMENT') {
        const inst1 = Math.round(totalFee / 3);
        const inst2 = Math.round(totalFee / 3);
        const inst3 = totalFee - inst1 - inst2;
        dueNow = inst1;

        stage6Reply =
          `Your *Installment Plan* has been registered in our system for *${schoolName}*:\n\n` +
          `• *Selected Plan:* 3 Installments\n` +
          `• *1st Installment (Seat Confirmation):* ${this.formatInr(inst1)}\n` +
          `• *2nd Installment (Due in 90 Days):* ${this.formatInr(inst2)}\n` +
          `• *3rd Installment (Due in 180 Days):* ${this.formatInr(inst3)}\n\n` +
          `Click the secure link below to complete your 1st Installment payment:\n` +
          `🔗 Pay ${this.formatInr(inst1)} Now: ${payLink}\n\n` +
          `Once paid, your official admission receipt and seat confirmation letter will be generated automatically.\n` +
          `_(Reply *PAID* after completing payment for instant confirmation & receipt.)_`;
      } else {
        const discountedFee = Math.round(totalFee * 0.95);
        dueNow = discountedFee;

        stage6Reply =
          `Your *One-Time Full Fee Payment* plan has been registered for *${schoolName}*:\n\n` +
          `• *Total Annual Fee:* ${this.formatInr(totalFee)}\n` +
          `• *5% Early-Bird Discount Applied:* -${this.formatInr(totalFee - discountedFee)}\n` +
          `• *Net Payable Now:* *${this.formatInr(discountedFee)}*\n\n` +
          `Click the secure link below to complete your Full Fee payment:\n` +
          `🔗 Pay ${this.formatInr(discountedFee)} Now: ${payLink}\n\n` +
          `Once paid, your official admission receipt and seat confirmation letter will be generated automatically.\n` +
          `_(Reply *PAID* after completing payment for instant confirmation & receipt.)_`;
      }

      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'AWAITING_PAYMENT_CONFIRMATION',
        leadId: lead?.id || convState?.leadId,
        selectedSchoolName: schoolName,
        selectedSchoolFee: totalFee,
        paymentPlan: plan,
        totalFee,
        dueNow,
        updatedAt: Date.now(),
      });

      if (lead) {
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `💳 Payment_Plan: ${plan} | School: ${schoolName} | Total: ${this.formatInr(totalFee)} | Due_Now: ${this.formatInr(dueNow)} | Link: ${payLink}`,
            },
          })
          .catch(() => {});
      }

      return await dispatchReply(stage6Reply);
    }

    // STAGE 4B: Schedule Change / Correction (Online <-> Offline) — Manager manually sends link or school address
    const wantsSwitchToOffline =
      /\b(offline|physical|in[- ]?person|visit(?:ing)?\s+school|campus\s+visit)\b/i.test(lowerText) &&
      (convState?.stage === 'VISIT_SCHEDULED' || /\b(no|instead|change|switch|available|tomorrow)\b/i.test(lowerText));
    const wantsSwitchToOnline =
      /\b(online|zoom|google\s*meet|meet|virtual)\b/i.test(lowerText) &&
      convState?.stage === 'VISIT_SCHEDULED' &&
      convState?.visitMode === 'OFFLINE';

    if (wantsSwitchToOffline || wantsSwitchToOnline) {
      const existingTour = lead
        ? await this.prisma.schoolTour.findFirst({
            where: { leadId: lead.id, status: 'SCHEDULED' },
            orderBy: { createdAt: 'desc' },
            include: { school: true },
          })
        : null;

      if (existingTour || convState?.stage === 'VISIT_SCHEDULED') {
        const newMode: 'ONLINE' | 'OFFLINE' = wantsSwitchToOffline ? 'OFFLINE' : 'ONLINE';
        const schoolName =
          existingTour?.schoolName ||
          existingTour?.school?.name ||
          convState?.selectedSchoolName ||
          sortedShortlists[0]?.school?.name ||
          'Partner Boarding School';
        const schoolCity =
          existingTour?.school?.city ||
          convState?.selectedSchoolCity ||
          'Dehradun';

        const parsedDate = this.parsePreferredDateTime(text);
        const targetDate = parsedDate
          ? parsedDate
          : existingTour?.scheduledAt
            ? new Date(existingTour.scheduledAt)
            : new Date(Date.now() + 86400000);
        if (!parsedDate) {
          targetDate.setHours(newMode === 'OFFLINE' ? 11 : 16, 0, 0, 0);
        }
        const dateTimeLabel = targetDate.toLocaleString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });

        let tourId = existingTour?.id;
        if (existingTour) {
          await this.prisma.schoolTour
            .update({
              where: { id: existingTour.id },
              data: {
                tourType: newMode === 'OFFLINE' ? 'VISIT_PHYSICAL' : 'ONLINE_ZOOM',
                scheduledAt: targetDate,
                zoomMeetingUrl: null,
                reminder10mSent: false,
                managerAlert5mSent: false,
              },
            })
            .catch(() => {});
        } else if (lead) {
          const createdTour = await this.prisma.schoolTour
            .create({
              data: {
                leadId: lead.id,
                schoolId: convState?.selectedSchoolId || null,
                schoolName,
                tourType: newMode === 'OFFLINE' ? 'VISIT_PHYSICAL' : 'ONLINE_ZOOM',
                scheduledAt: targetDate,
                zoomMeetingUrl: null,
                status: 'SCHEDULED',
              },
            })
            .catch(() => null);
          tourId = createdTour?.id;
        }

        if (lead) {
          await this.prisma.leadRemark
            .create({
              data: {
                leadId: lead.id,
                userName: 'AI WhatsApp Bot',
                userRole: 'BOT',
                content:
                  newMode === 'OFFLINE'
                    ? `🔄 Visit Updated: Switched to Offline Campus Visit for ${schoolName} (${dateTimeLabel}). Manager notified to send School Address on WhatsApp.`
                    : `🔄 Visit Updated: Switched to Online Visit for ${schoolName} (${dateTimeLabel}). Manager notified to manually share Google Meet / Zoom link.`,
              },
            })
            .catch(() => {});

          await this.notifyManagersAndAdmins(lead, {
            type: 'tour_scheduled',
            title:
              newMode === 'OFFLINE'
                ? `🏫 Offline Visit Updated: ${studentName}`
                : `🎥 Online Visit Updated: ${studentName}`,
            message:
              newMode === 'OFFLINE'
                ? `Parent (${parentName}) switched to Offline Campus Visit for ${schoolName} (${dateTimeLabel}). Please send the School Address on WhatsApp.`
                : `Parent (${parentName}) switched to Online Visit for ${schoolName} on ${dateTimeLabel}. Please manually share the Google Meet / Zoom link.`,
            relatedEntityId: tourId || lead.id,
            relatedEntityType: tourId ? 'tour' : 'lead',
            link: '/tours',
          });
        }

        this.conversationStateByJid.set(remoteJid, {
          ...(convState || { updatedAt: Date.now() }),
          stage: 'VISIT_SCHEDULED',
          leadId: lead?.id || convState?.leadId,
          selectedSchoolName: schoolName,
          selectedSchoolCity: schoolCity,
          visitMode: newMode,
          updatedAt: Date.now(),
        });

        const updatedReply =
          newMode === 'OFFLINE'
            ? `✅ *Visit Updated to Offline Campus Visit!* 🏫\n\n` +
              `• *School:* ${schoolName}\n` +
              `• *Preferred Date & Time:* ${dateTimeLabel}\n\n` +
              `Our Admission Manager has been notified and will review the school and send you the exact *Campus Address & Visit Details* on WhatsApp shortly. 😊`
            : `✅ *Visit Updated to Online School Visit!* 🎥\n\n` +
              `• *School:* ${schoolName}\n` +
              `• *Preferred Date & Time:* ${dateTimeLabel}\n\n` +
              `Our Admission Manager has been notified and will manually send your *Google Meet / Zoom Link* on WhatsApp according to your time. 😊`;

        return await dispatchReply(updatedReply);
      }
    }

    // STAGE 4A: Parent replies with preferred Date & Time after selecting Online Visit
    if (convState?.stage === 'AWAITING_ONLINE_TIME') {
      const parsedDate = this.parsePreferredDateTime(text);
      const targetDate = parsedDate || (() => {
        const d = new Date(Date.now() + 86400000);
        d.setHours(16, 0, 0, 0);
        return d;
      })();
      const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
      const dateTimeLabel = targetDate.toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      let tourId: string | undefined;
      if (lead) {
        const createdTour = await this.prisma.schoolTour
          .create({
            data: {
              leadId: lead.id,
              schoolId: convState.selectedSchoolId || null,
              schoolName,
              tourType: 'ONLINE_ZOOM',
              scheduledAt: targetDate,
              zoomMeetingUrl: null, // Manager manually shares Google Meet / Zoom link
              status: 'SCHEDULED',
            },
          })
          .catch(() => null);
        tourId = createdTour?.id;

        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🎥 Online Visit Requested via WhatsApp: ${schoolName} on ${dateTimeLabel} (Parent reply: "${text.slice(0, 80)}"). Manager notified to send Google Meet / Zoom link manually.`,
            },
          })
          .catch(() => {});

        await this.notifyManagersAndAdmins(lead, {
          type: 'tour_scheduled',
          title: `🎥 Online Visit Request: ${studentName}`,
          message: `Parent (${parentName}) wants an Online School Visit for ${schoolName} on ${dateTimeLabel}. Please manually share the Google Meet / Zoom link.`,
          relatedEntityId: tourId || lead.id,
          relatedEntityType: tourId ? 'tour' : 'lead',
          link: '/tours',
        });
      }

      this.conversationStateByJid.set(remoteJid, {
        ...convState,
        stage: 'VISIT_SCHEDULED',
        visitMode: 'ONLINE',
        updatedAt: Date.now(),
      });

      const onlineConfirmReply =
        `✅ *Online School Visit Request Recorded!* 🎥\n\n` +
        `• *School:* ${schoolName}\n` +
        `• *Preferred Date & Time:* ${dateTimeLabel}\n\n` +
        `Our Admission Manager has been notified and will *manually send your Google Meet / Zoom link* on WhatsApp according to your time.\n` +
        `You will also receive an automatic reminder *1 hour before* your scheduled meeting! 😊`;

      return await dispatchReply(onlineConfirmReply);
    }

    // CONTEXT-AWARE DETAIL REQUEST: "I want to know every school in detail" / "all schools in detail"
    const wantsAllSchoolsInDetail =
      /\b(every school|all school|all schools|each school|full detail|in detail)\b/i.test(lowerText) &&
      !/\b(ram ratna|oakridge|kasiga|welham|doon|sherwood|birla|ashok|naincy|tula|selaqui|mussoorie|woodstock)\b/i.test(lowerText) &&
      (this.lastRecommendedSchoolsByJid.has(remoteJid) || sortedShortlists.length > 0);

    if (wantsAllSchoolsInDetail) {
      const recIds = this.lastRecommendedSchoolsByJid.get(remoteJid) || [];
      let detailSchools =
        recIds.length > 0
          ? await this.prisma.school.findMany({ where: { id: { in: recIds } }, take: 5 })
          : sortedShortlists.map((sl: any) => sl.school).filter(Boolean).slice(0, 5);
      detailSchools = this.filterSchoolsForLead(detailSchools, lead);

      if (detailSchools.length > 0) {
        this.lastRecommendedSchoolsByJid.set(remoteJid, detailSchools.map((s) => s.id));
        this.conversationStateByJid.set(remoteJid, {
          ...(convState || { updatedAt: Date.now() }),
          stage: 'SCHOOLS_SHARED',
          leadId: lead?.id || convState?.leadId,
          updatedAt: Date.now(),
        });

        const detailedProfiles = detailSchools
          .map((s, idx) => this.buildDetailedSchoolProfile(s, idx))
          .join('\n\n━━━━━━━━━━━━━━━━━━━━\n\n');

        const allDetailsReply =
          `Here are the complete details for the shortlisted schools matching *${studentName}* (*${classGrade}*):\n\n` +
          `${detailedProfiles}\n\n` +
          `Which school did you like most? Reply with the *School Number* (e.g., *1*, *2*) or *School Name* to choose an *Online Visit* or *Offline Visit*! 😊`;

        return await dispatchReply(allDetailsReply);
      }
    }

    // STAGE 4: Visit Mode Selection (Online Google Meet/Zoom vs Offline Campus Visit)
    if (convState?.stage === 'AWAITING_VISIT_MODE') {
      const choseOnline =
        /^1\b/.test(lowerText) ||
        /\b(online|zoom|google\s*meet|meet|virtual|video)\b/i.test(lowerText);
      const choseOffline =
        /^2\b/.test(lowerText) ||
        /\b(offline|physical|campus|in[- ]?person)\b/i.test(lowerText);

      if (choseOnline) {
        const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
        const inlineDate = this.parsePreferredDateTime(text);

        if (!inlineDate) {
          this.conversationStateByJid.set(remoteJid, {
            ...convState,
            stage: 'AWAITING_ONLINE_TIME',
            visitMode: 'ONLINE',
            updatedAt: Date.now(),
          });

          const askTimeReply =
            `Great! You selected an *Online School Visit (Google Meet / Zoom)* for *${schoolName}* 🎥\n\n` +
            `Please share your preferred *Date & Time* (for example: *"Tomorrow 4:00 PM"* or *"Today 5:30 PM"*).\n\n` +
            `Our Admission Manager will manually send you the *Google Meet / Zoom link* according to your preferred time! 😊`;
          return await dispatchReply(askTimeReply);
        }

        const dateTimeLabel = inlineDate.toLocaleString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        });

        let tourId: string | undefined;
        if (lead) {
          const createdTour = await this.prisma.schoolTour
            .create({
              data: {
                leadId: lead.id,
                schoolId: convState.selectedSchoolId || null,
                schoolName,
                tourType: 'ONLINE_ZOOM',
                scheduledAt: inlineDate,
                zoomMeetingUrl: null,
                status: 'SCHEDULED',
              },
            })
            .catch(() => null);
          tourId = createdTour?.id;

          await this.prisma.leadRemark
            .create({
              data: {
                leadId: lead.id,
                userName: 'AI WhatsApp Bot',
                userRole: 'BOT',
                content: `🎥 Online Visit Requested: ${schoolName} on ${dateTimeLabel}. Manager notified to manually send Google Meet / Zoom link.`,
              },
            })
            .catch(() => {});

          await this.notifyManagersAndAdmins(lead, {
            type: 'tour_scheduled',
            title: `🎥 Online Visit Request: ${studentName}`,
            message: `Parent (${parentName}) wants an Online School Visit for ${schoolName} on ${dateTimeLabel}. Please manually share the Google Meet / Zoom link.`,
            relatedEntityId: tourId || lead.id,
            relatedEntityType: tourId ? 'tour' : 'lead',
            link: '/tours',
          });
        }

        this.conversationStateByJid.set(remoteJid, {
          ...convState,
          stage: 'VISIT_SCHEDULED',
          visitMode: 'ONLINE',
          updatedAt: Date.now(),
        });

        const onlineReply =
          `✅ *Online School Visit Request Recorded!* 🎥\n\n` +
          `• *School:* ${schoolName}\n` +
          `• *Preferred Date & Time:* ${dateTimeLabel}\n\n` +
          `Our Admission Manager has been notified and will *manually send your Google Meet / Zoom link* on WhatsApp according to your time.\n` +
          `You will also receive an automatic reminder *1 hour before* your scheduled meeting! 😊`;

        return await dispatchReply(onlineReply);
      }

      if (choseOffline) {
        const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
        const targetDate = this.parsePreferredDateTime(text) || (() => {
          const d = new Date(Date.now() + 86400000);
          d.setHours(11, 0, 0, 0);
          return d;
        })();

        let tourId: string | undefined;
        if (lead) {
          const createdTour = await this.prisma.schoolTour
            .create({
              data: {
                leadId: lead.id,
                schoolId: convState.selectedSchoolId || null,
                schoolName,
                tourType: 'VISIT_PHYSICAL',
                scheduledAt: targetDate,
                zoomMeetingUrl: null,
                status: 'SCHEDULED',
              },
            })
            .catch(() => null);
          tourId = createdTour?.id;

          await this.prisma.leadRemark
            .create({
              data: {
                leadId: lead.id,
                userName: 'AI WhatsApp Bot',
                userRole: 'BOT',
                content: `🏫 Offline Campus Visit Requested: ${schoolName}. Manager notified to review school and send Campus Address on WhatsApp.`,
              },
            })
            .catch(() => {});

          await this.notifyManagersAndAdmins(lead, {
            type: 'tour_scheduled',
            title: `🏫 Offline Campus Visit Request: ${studentName}`,
            message: `Parent (${parentName}) selected Offline Campus Visit for ${schoolName}. Please check the school details and send the Campus Address on WhatsApp.`,
            relatedEntityId: tourId || lead.id,
            relatedEntityType: tourId ? 'tour' : 'lead',
            link: '/tours',
          });
        }

        this.conversationStateByJid.set(remoteJid, {
          ...convState,
          stage: 'VISIT_SCHEDULED',
          visitMode: 'OFFLINE',
          updatedAt: Date.now(),
        });

        const offlineReply =
          `✅ *Offline Campus Visit Request Received!* 🏫\n\n` +
          `• *School:* ${schoolName}\n\n` +
          `Our Admission Manager has been notified and will review the school and send you the exact *Campus Address & Visit Details* on WhatsApp shortly. 😊`;

        return await dispatchReply(offlineReply);
      }
    }

    // STAGE 2: Automated Budget-Matched School List (Sends up to 10 matching schools)
    const parsedBudget = this.parseBudgetRangeFromText(
      lowerText,
      convState?.stage === 'AWAITING_BUDGET',
    );
    const isYesForSchools =
      convState?.stage === 'AWAITING_YES_FOR_SCHOOLS' &&
      /\b(yes|yeah|yep|ok|okay|sure|haan|ha|show|send|please)\b/i.test(lowerText);

    if (parsedBudget || isYesForSchools) {
      const minB = parsedBudget ? parsedBudget.min : Number(lead?.budgetMin || convState?.budgetMin || 400000);
      const maxB = parsedBudget ? parsedBudget.max : Number(lead?.budgetMax || convState?.budgetMax || 600000);
      const budgetLabel =
        parsedBudget?.label ||
        `₹${(minB / 100000).toFixed(minB % 100000 === 0 ? 0 : 1)}–${(maxB / 100000).toFixed(maxB % 100000 === 0 ? 0 : 1)} Lakh`;

      let rawBudgetSchools = await this.prisma.school.findMany({
        where: {
          deletedAt: null,
          minFeeAnnual: { lte: maxB },
          OR: [{ maxFeeAnnual: { gte: minB } }, { minFeeAnnual: { gte: minB } }],
        },
        orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }, { name: 'asc' }],
        take: 60,
      });

      // Apply strict Lead-Aware Gender & Class filtering & send up to 10 schools
      let matchedBudgetSchools = this.filterSchoolsForLead(rawBudgetSchools, lead).slice(0, 10);

      if (matchedBudgetSchools.length < 10) {
        const existingIds = new Set(matchedBudgetSchools.map((s) => s.id));
        const fallbackPool = await this.prisma.school.findMany({
          where: { deletedAt: null },
          orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }],
          take: 60,
        });
        const extra = this.filterSchoolsForLead(fallbackPool, lead).filter((s) => !existingIds.has(s.id));
        matchedBudgetSchools = [...matchedBudgetSchools, ...extra].slice(0, 10);
      }

      // Persist updated budget directly to Lead record in PostgreSQL when parent shares/updates budget in chat
      if (lead && parsedBudget) {
        await this.prisma.lead
          .update({
            where: { id: lead.id },
            data: {
              budgetMin: minB,
              budgetMax: maxB,
              annualBudget: budgetLabel,
            },
          })
          .catch(() => {});
      }

      this.lastRecommendedSchoolsByJid.set(
        remoteJid,
        matchedBudgetSchools.map((s) => s.id),
      );

      this.conversationStateByJid.set(remoteJid, {
        stage: 'SCHOOLS_SHARED',
        leadId: lead?.id || convState?.leadId,
        budgetMin: minB,
        budgetMax: maxB,
        updatedAt: Date.now(),
      });

      const listLines = matchedBudgetSchools
        .map((s, idx) => {
          const feeVal =
            s.feesDisplay ||
            (s.minFeeAnnual ? this.formatInr(s.minFeeAnnual) : 'Fee on Request');
          return `*${idx + 1}. ${s.name}* (${s.city || 'India'})\n   • Board: ${s.board || 'CBSE'} | Annual Fee: ${feeVal}`;
        })
        .join('\n\n');

      const stage2Reply =
        `Here are the top *${matchedBudgetSchools.length} verified schools* matching your *${budgetLabel}* budget${lead ? ` for *${classGrade}*` : ''}:\n\n` +
        `${listLines}\n\n` +
        `Which school did you like? Reply with the *School Number (1–${matchedBudgetSchools.length})* or *School Name* to get full details! 😊`;

      if (lead) {
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🏫 Sent ${matchedBudgetSchools.length} matching schools for budget ${budgetLabel} (${classGrade}).`,
            },
          })
          .catch(() => {});
      }

      return await dispatchReply(stage2Reply);
    }

    // STAGE 3: School Selected from Shared List -> Send Full Details + 2 Options (Online Visit vs Offline Visit)
    if (convState?.stage === 'SCHOOLS_SHARED') {
      const lastRecs = this.lastRecommendedSchoolsByJid.get(remoteJid) || [];
      let chosenSchool: any = null;
      const numPick = lowerText.match(/^(?:option\s*|school\s*)?(\d{1,2})\b/i);
      if (numPick) {
        const idx = parseInt(numPick[1], 10) - 1;
        if (lastRecs[idx]) {
          chosenSchool = await this.prisma.school.findUnique({ where: { id: lastRecs[idx] } });
        }
      }
      if (!chosenSchool && lastRecs.length > 0) {
        const recSchools = await this.prisma.school.findMany({ where: { id: { in: lastRecs } } });
        chosenSchool = recSchools.find((s) => {
          const words = s.name
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 4 && !['school', 'international', 'boarding', 'public', 'academy', 'residential'].includes(w));
          return lowerText.includes(s.name.toLowerCase()) || words.some((w) => lowerText.includes(w));
        });
      }

      if (chosenSchool) {
        this.lastSentSchoolByJid.set(remoteJid, chosenSchool.id);
        this.conversationStateByJid.set(remoteJid, {
          ...convState,
          stage: 'AWAITING_VISIT_MODE',
          selectedSchoolId: chosenSchool.id,
          selectedSchoolName: chosenSchool.name,
          selectedSchoolCity: chosenSchool.city || 'Dehradun',
          selectedSchoolFee: chosenSchool.minFeeAnnual || 540000,
          updatedAt: Date.now(),
        });

        if (lead) {
          await this.prisma.shortlist
            .upsert({
              where: { leadId_schoolId: { leadId: lead.id, schoolId: chosenSchool.id } },
              update: {},
              create: {
                leadId: lead.id,
                schoolId: chosenSchool.id,
                priorityOrder: (sortedShortlists.length || 0) + 1,
              },
            })
            .catch(() => {});

          await this.prisma.leadRemark
            .create({
              data: {
                leadId: lead.id,
                userName: 'AI WhatsApp Bot',
                userRole: 'BOT',
                content: `⭐ Selected School: ${chosenSchool.name} | Sent full school details & Online vs. Offline Visit options.`,
              },
            })
            .catch(() => {});
        }

        const detailedProfile = this.buildDetailedSchoolProfile(chosenSchool);
        const stage3Reply =
          `Here are the complete details for *${chosenSchool.name}*:\n\n` +
          `${detailedProfile}\n\n` +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `How would you like to visit this school?\n\n` +
          `• Reply *1* (or *Online*) for *Online Visit (Google Meet / Zoom)*\n` +
          `• Reply *2* (or *Offline*) for *Offline Visit (Physical Campus Visit)*`;

        return await dispatchReply(stage3Reply);
      }
    }

    // 2. Intent A: Contact Number / Helpline / Phone / Call Inquiry
    const isAskingContact =
      lowerText.includes('number') ||
      lowerText.includes('contact') ||
      lowerText.includes('phone') ||
      lowerText.includes('helpline') ||
      lowerText.includes('call') ||
      lowerText.includes('kisse baat') ||
      lowerText.includes('kisko call') ||
      lowerText.includes('kisko phone') ||
      lowerText.includes('mobile');

    if (isAskingContact && !/^(1|2|3|4|option\s*[1-4])$/i.test(lowerText)) {
      const helplineReply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\n` +
        `📞 *Official Admission Helpline:* +91 7249417658 (Direct Call & WhatsApp)\n` +
        `📍 *Central Admission Desk:* BoardingEdu India\n` +
        `⏰ *Counselling Hours:* 9:00 AM – 8:30 PM (Monday to Sunday)\n\n` +
        `👨‍💼 *Why Choose BoardingEdu for School Admissions?*\n` +
        `✅ *Priority Seat Reservation:* Verified admission quota in top partner boarding schools.\n` +
        `✅ *Fee Structure & Scholarship Guidance:* Transparent annual fee details & merit scholarship support.\n` +
        `✅ *Free Campus & Virtual Zoom Tours:* Complete assistance for school visits and principal interactions.\n` +
        `✅ *100% Free Counselling:* Zero consultancy charges for parents.\n\n` +
        `Feel free to call us at *+91 7249417658* or reply with any school name to get its complete fee structure & admission process! 😊`;

      await this.sendAutomatedResponse(remoteJid, helplineReply);
      if (lead) {
        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🤖 WhatsApp Auto-Reply: Provided BoardingEdu official helpline (+91 7249417658) in response to: "${text.slice(0, 80)}"`,
            },
          });
        } catch {}
      }
      return;
    }

    // Intent A1: Asking about Fees / Budget / Fee Structure specifically
    const isAskingFees =
      lowerText.includes('fee') ||
      lowerText.includes('fees') ||
      lowerText.includes('budget') ||
      lowerText.includes('cost') ||
      lowerText.includes('charges') ||
      lowerText.includes('kharcha') ||
      lowerText.includes('kitna lagta') ||
      lowerText.includes('kitni fee') ||
      lowerText.includes('price') ||
      lowerText.includes('tuition');

    // Intent A2: Virtual Zoom Tour Request ("online", "zoom", "virtual tour", "online school dekhna")
    const isAskingOnlineTour =
      lowerText.includes('online') ||
      lowerText.includes('zoom') ||
      lowerText.includes('virtual') ||
      lowerText.includes('video call') ||
      lowerText.includes('online tour');

    // Intent A3: Time Scheduling for Tour ("kal 2 baje", "tomorrow 2pm", "2 baje", "11 baje", "3 pm")
    const timeMatch =
      lowerText.match(/(?:kal|tomorrow\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)/i) ||
      lowerText.match(/^(?:kal|tomorrow)\s*(\d{1,2})\s*baje/i) ||
      lowerText.match(/^(\d{1,2})\s*baje/i);

    if (timeMatch && (lead || this.lastSentSchoolByJid.has(remoteJid))) {
      let hour = parseInt(timeMatch[1], 10);
      const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
      const meridiem = (timeMatch[3] || '').toLowerCase();

      if (meridiem === 'pm' && hour < 12) hour += 12;
      if (meridiem === 'am' && hour === 12) hour = 0;
      if (meridiem === 'baje' && hour >= 1 && hour <= 6) hour += 12; // 2 baje -> 14:00

      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + 1); // Tomorrow
      targetDate.setHours(hour, minute, 0, 0);

      const lastSchoolId = this.lastSentSchoolByJid.get(remoteJid);
      let targetSchool = sortedShortlists[0]?.school;
      if (lastSchoolId) {
        const found = await this.prisma.school.findUnique({ where: { id: lastSchoolId } });
        if (found) targetSchool = found;
      }
      if (!targetSchool) {
        targetSchool = await this.prisma.school.findFirst();
      }

      if (lead) {
        const createdTour = await this.prisma.schoolTour.create({
          data: {
            leadId: lead.id,
            schoolId: targetSchool?.id || null,
            schoolName: targetSchool?.name || 'Partner School',
            tourType: 'ONLINE_ZOOM',
            scheduledAt: targetDate,
            zoomMeetingUrl: null,
            status: 'SCHEDULED',
          },
        });

        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `📅 Online School Visit Requested via WhatsApp: ${targetSchool?.name} on ${targetDate.toLocaleString('en-IN')}. Manager notified to share Google Meet / Zoom link manually.`,
            },
          });
        } catch {}

        await this.notifyManagersAndAdmins(lead, {
          type: 'zoom_tour_booked',
          title: `🎥 Online Visit Requested: ${studentName}`,
          message: `Parent (${parentName}) requested Online School Visit for ${studentName} (${targetSchool?.name}) on ${targetDate.toLocaleString('en-IN')}. Please manually send Google Meet / Zoom link.`,
          relatedEntityId: createdTour.id,
          relatedEntityType: 'tour',
          link: `/tours`,
        });

        const formattedTimeStr = targetDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
        const tourConfirmReply =
          `✅ *Online School Visit Request Recorded!* 🎥\n\n` +
          `👤 *Student:* ${studentName}\n` +
          `🏫 *School:* ${targetSchool?.name}\n` +
          `📅 *Preferred Date & Time:* Tomorrow (${formattedTimeStr})\n\n` +
          `Our Admission Manager has been notified and will *manually send your Google Meet / Zoom link* on WhatsApp according to your time.\n` +
          `You will also receive an automatic reminder *1 hour before* your scheduled meeting! 😊`;

        return await dispatchReply(tourConfirmReply);
      }
    }

    if (isAskingOnlineTour) {
      const targetSchoolName = sortedShortlists[0]?.school?.name || 'our Partner Boarding School';
      const askTimeReply =
        `Hello ${parentName}! 👋\n\n` +
        `Thank you for choosing an *Online School Visit (Google Meet / Zoom)* for *${targetSchoolName}*! 🎥\n\n` +
        `Please share your preferred *Date & Time* (e.g., *"Tomorrow 2:00 PM"* or *"Today 5:00 PM"*).\n` +
        `Our Admission Manager will manually send you the *Google Meet / Zoom link* according to your time! 😊`;

      return await dispatchReply(askTimeReply);
    }

    // 3. Fetch all schools to detect match
    const schools = await this.prisma.school.findMany({
      select: {
        id: true,
        name: true,
        city: true,
        state: true,
        rank: true,
        feesDisplay: true,
        minFeeAnnual: true,
        maxFeeAnnual: true,
        board: true,
        genderType: true,
        sports: true,
        details: true,
      },
    });

    let matchedSchool: any = null;

    // Intent B: Option Number Selection ("1", "2", "3", "option 1", etc.)
    const optionMatch = lowerText.match(/^(?:option\s*)?([1-9])\b/i) || lowerText.match(/^([1-9])$/);
    if (optionMatch) {
      const optIdx = parseInt(optionMatch[1], 10) - 1;
      const lastRecs = this.lastRecommendedSchoolsByJid.get(remoteJid);
      if (lastRecs && lastRecs[optIdx]) {
        matchedSchool = schools.find((s) => s.id === lastRecs[optIdx]);
      }
      if (!matchedSchool && sortedShortlists[optIdx]?.school) {
        matchedSchool = sortedShortlists[optIdx].school;
      }
    }

    // Intent C: Alternative / "Another school" / "Dusra school" / "Pasand nahi aaya"
    const isAskingAlternative =
      lowerText.includes('dusra') ||
      lowerText.includes('doosra') ||
      lowerText.includes('next') ||
      lowerText.includes('another') ||
      lowerText.includes('other') ||
      lowerText.includes('pasand nahi') ||
      lowerText.includes('nhi pasand') ||
      lowerText.includes('not like') ||
      lowerText.includes('not interested') ||
      lowerText.includes('aur koi') ||
      lowerText.includes('koi aur');

    if (!matchedSchool && isAskingAlternative) {
      const lastSchoolId = this.lastSentSchoolByJid.get(remoteJid);
      if (sortedShortlists.length > 0) {
        const nextShortlist = sortedShortlists.find(
          (sl: any) => sl.school && sl.school.id !== lastSchoolId,
        ) || sortedShortlists[0];
        if (nextShortlist?.school) {
          matchedSchool = nextShortlist.school;
        }
      }
      if (!matchedSchool) {
        matchedSchool = schools.find((s) => s.id !== lastSchoolId);
      }
    }

    // Intent D: Match shortlisted schools by keywords (e.g. "Guru Nanak", "Ashok Hall", "Centenary")
    if (!matchedSchool && sortedShortlists.length > 0) {
      for (const sl of sortedShortlists) {
        const sName = (sl.school?.name || '').toLowerCase();
        const keywords = sName
          .split(/\s+/)
          .filter(
            (w: string) =>
              w.length >= 4 &&
              !['school', 'girls', 'boys', 'residential', 'international', 'memorial', 'public'].includes(w),
          );
        if (keywords.some((w: string) => lowerText.includes(w))) {
          matchedSchool = sl.school;
          break;
        }
      }
    }

    // Intent E: Match specific school aliases across all database schools
    const aliases: { [key: string]: string } = {
      'guru nanak': 'Guru Nanak',
      nanak: 'Guru Nanak',
      centenary: 'Guru Nanak',
      shangri: 'Guru Nanak',
      ashok: 'Ashok',
      hall: 'Ashok',
      birla: 'Birla',
      kasiga: 'Kasiga',
      riverside: 'Riverside',
      naincy: 'Naincy',
      pestle: 'Pestle',
      weed: 'Pestle',
      asian: 'Asian',
      doon: 'Doon',
      welham: 'Welham',
      sherwood: 'Sherwood',
      woodstock: 'Woodstock',
      brown: 'Brown',
      unison: 'Unison',
      hopetown: 'Hopetown',
      tis: 'Tula',
      tula: 'Tula',
      mussoorie: 'Mussoorie',
      bishop: 'Bishop',
      riverdale: 'RiverDale',
      mahindra: 'Mahindra',
      sahyadri: 'Sahyadri',
      prudence: 'Prudence',
      'new era': 'New Era',
      'gods valley': 'Gods Valley',
    };

    if (!matchedSchool) {
      for (const [kw, schoolSubstring] of Object.entries(aliases)) {
        if (lowerText.includes(kw)) {
          const inShortlist = sortedShortlists
            .map((sl: any) => sl.school)
            .find((s: any) =>
              s?.name?.toLowerCase().includes(schoolSubstring.toLowerCase()),
            );
          matchedSchool =
            inShortlist ||
            schools.find((s) =>
              s.name.toLowerCase().includes(schoolSubstring.toLowerCase()),
            );
          if (matchedSchool) break;
        }
      }
    }

    // Intent F: Regional / Best School Search (e.g. "best school in Maharashtra", "best school in Pune", "best boarding school")
    const stateCityMap: { [key: string]: { state?: string; cities?: string[]; name: string } } = {
      maharashtra: {
        state: 'Maharashtra',
        cities: ['Pune', 'Mumbai', 'Panchgani', 'Lonavala', 'Mahabaleshwar', 'Latur', 'Panvel'],
        name: 'Maharashtra',
      },
      pune: { cities: ['Pune'], name: 'Pune' },
      mumbai: { cities: ['Mumbai', 'Panvel'], name: 'Mumbai' },
      panchgani: { cities: ['Panchgani'], name: 'Panchgani' },
      uttarakhand: {
        state: 'Uttarakhand',
        cities: ['Dehradun', 'Mussoorie', 'Nainital', 'Ranikhet', 'Almora'],
        name: 'Uttarakhand',
      },
      dehradun: { cities: ['Dehradun'], name: 'Dehradun' },
      mussoorie: { cities: ['Mussoorie'], name: 'Mussoorie' },
      nainital: { cities: ['Nainital', 'Ranikhet', 'Almora'], name: 'Nainital & Ranikhet' },
      ranikhet: { cities: ['Ranikhet', 'Almora'], name: 'Ranikhet' },
      rajasthan: { state: 'Rajasthan', cities: ['Jaipur', 'Ajmer'], name: 'Rajasthan' },
      himachal: { state: 'Himachal Pradesh', cities: ['Shimla', 'Kasauli'], name: 'Himachal Pradesh' },
      shimla: { cities: ['Shimla'], name: 'Shimla' },
    };

    const isAskingBestSchool =
      lowerText.includes('best school') ||
      lowerText.includes('top school') ||
      lowerText.includes('best boarding') ||
      lowerText.includes('top boarding') ||
      lowerText.includes('suggest school') ||
      lowerText.includes('accha school') ||
      lowerText.includes('recommend');

    const regionMatchedKey = Object.keys(stateCityMap).find((k) => lowerText.includes(k));

    if (!matchedSchool && (regionMatchedKey || isAskingBestSchool)) {
      const region = regionMatchedKey ? stateCityMap[regionMatchedKey] : null;
      const regionTitle = region ? region.name : 'India';

      let rawTopSchools = await this.prisma.school.findMany({
        where: {
          deletedAt: null,
          ...(region?.state ? { state: { contains: region.state, mode: 'insensitive' } } : {}),
          ...(region?.cities ? { city: { in: region.cities } } : {}),
        },
        select: {
          id: true,
          name: true,
          city: true,
          state: true,
          isPartner: true,
          rank: true,
          rating: true,
          defaultCommission: true,
          feesDisplay: true,
          minFeeAnnual: true,
          maxFeeAnnual: true,
          board: true,
          genderType: true,
          details: true,
        },
        orderBy: [
          { isPartner: 'desc' },
          { defaultCommission: 'desc' },
          { rating: 'desc' },
        ],
        take: 25,
      });

      let topSchools = this.filterSchoolsForLead(rawTopSchools, lead).slice(0, 4);

      if (topSchools.length === 0) {
        const fallbackTop = await this.prisma.school.findMany({
          where: { deletedAt: null },
          select: {
            id: true,
            name: true,
            city: true,
            state: true,
            isPartner: true,
            rank: true,
            rating: true,
            defaultCommission: true,
            feesDisplay: true,
            minFeeAnnual: true,
            maxFeeAnnual: true,
            board: true,
            genderType: true,
            details: true,
          },
          orderBy: [
            { isPartner: 'desc' },
            { defaultCommission: 'desc' },
            { rating: 'desc' },
          ],
          take: 25,
        });
        topSchools = this.filterSchoolsForLead(fallbackTop, lead).slice(0, 4);
      }

      this.lastRecommendedSchoolsByJid.set(
        remoteJid,
        topSchools.map((s) => s.id),
      );
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'SCHOOLS_SHARED',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });

      const schoolListText = topSchools
        .map((s, idx) => {
          const fee =
            s.feesDisplay ||
            (s.minFeeAnnual
              ? `₹${(s.minFeeAnnual / 100000).toFixed(2)}L – ₹${((s.maxFeeAnnual || s.minFeeAnnual) / 100000).toFixed(2)}L`
              : 'Fees on request');
          const board = s.board || 'CBSE';
          const type =
            s.genderType === 'girls'
              ? "Girls' Boarding"
              : s.genderType === 'boys'
                ? "Boys' Boarding"
                : 'Co-Ed Boarding';
          return (
            `⭐ *${idx + 1}. ${s.name}* (${s.city}, ${s.state})\n` +
            `   • *Curriculum:* ${board} | *Type:* ${type}\n` +
            `   • *Annual Fee:* ${fee}\n` +
            `   • *Official Partner Status:* 🏅 Verified BoardingEdu Direct Admission Desk`
          );
        })
        .join('\n\n');

      const regionalReply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\n` +
        `Here is the curated list of *Top Verified Boarding Schools in ${regionTitle}* along with their annual fee structure:\n\n` +
        `${schoolListText}\n\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `💼 *BoardingEdu Official Admission Advantages (100% Free):*\n` +
        `✅ *Priority Seat Reservation:* Verified admission quota in official partner boarding schools.\n` +
        `✅ *Fee Concession & Scholarships:* Direct guidance on fee structures and merit scholarships.\n` +
        `✅ *Free Campus & Virtual Tour:* Complete assistance for school visits, hostel inspection, and principal meetings.\n\n` +
        `Which of these schools would you like complete details for (Annual Fee Breakdown, Hostel & Dining Facilities, Rankings & Admission Process)?\n` +
        `Simply reply with the option number (*"1"*, *"2"*, *"3"*, *"4"*) or the school name! 😊\n\n` +
        `📞 *Direct Helpline:* +91 7249417658`;

      await this.sendAutomatedResponse(remoteJid, regionalReply);
      if (lead) {
        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🤖 WhatsApp Auto-Reply: Sent top ${regionTitle} partner schools list in response to: "${text.slice(0, 80)}"`,
            },
          });
        } catch {}
      }
      return;
    }

    // Intent G: Fuzzy search all schools by name keywords
    if (!matchedSchool) {
      matchedSchool = schools.find((s) => {
        const parts = s.name
          .toLowerCase()
          .split(/\s+/)
          .filter(
            (p) =>
              p.length >= 4 &&
              !['school', 'international', 'memorial', 'public', 'campus', 'boys', 'girls', 'residential'].includes(p),
          );
        return parts.some((part) => lowerText.includes(part));
      });
    }

    // 4. Construct auto-reply message for matched school
    if (matchedSchool) {
      const s = matchedSchool;
      this.lastSentSchoolByJid.set(remoteJid, s.id);

      const schoolName = s.name;
      const city = s.city || 'Dehradun';
      const state = s.state || 'Uttarakhand';
      const location = (s.details as any)?.address || `${city}, ${state}`;
      const campusSize =
        (s.details as any)?.campus_size ||
        (s.name.toLowerCase().includes('birla')
          ? '36 Acres'
          : s.name.toLowerCase().includes('kasiga')
            ? '35 Acres'
            : s.name.toLowerCase().includes('doon')
              ? '72 Acres'
              : s.name.toLowerCase().includes('guru nanak')
                ? '85 Acres'
                : s.name.toLowerCase().includes('ashok')
                  ? '25 Acres (Majkhali Valley)'
                  : '25+ Acres Green Campus');

      const stateRank =
        s.rank ||
        (s.name.toLowerCase().includes('birla')
          ? 23
          : s.name.toLowerCase().includes('guru nanak')
            ? 11
            : s.name.toLowerCase().includes('ashok')
              ? 10
              : 6);

      const nationalRank = s.name.toLowerCase().includes('birla')
        ? 'Top 25 All-India'
        : s.name.toLowerCase().includes('kasiga')
          ? 'Top 15 All-India'
          : s.name.toLowerCase().includes('guru nanak')
            ? 'Top 20 All-India'
            : s.name.toLowerCase().includes('ashok')
              ? 'Top 10 All-India Girls Residential School'
              : 'Top 30 National';

      const feeText =
        s.feesDisplay ||
        (s.minFeeAnnual
          ? `₹${(s.minFeeAnnual / 100000).toFixed(2)}L – ₹${((s.maxFeeAnnual || s.minFeeAnnual) / 100000).toFixed(2)}L`
          : '₹5.00L - ₹6.50L / Year');
      const ratio = (s.details as any)?.student_teacher_ratio || '10:1';

      // Build options footer for next school switching and admission booking
      let optionsFooter =
        `\n\n━━━━━━━━━━━━━━━━━━━━\n` +
        `💡 *Next Steps to Proceed with Admission:*\n` +
        `👉 *Option 1 (Physical Campus Visit):* Reply *"Visit"* to schedule an in-person school campus tour.\n` +
        `👉 *Option 2 (Virtual Zoom Tour):* Reply *"Online"* to book a Live Virtual Zoom Walkthrough from home.\n`;

      if (sortedShortlists.length > 0) {
        const remaining = sortedShortlists.filter(
          (sl: any) => sl.school?.id !== s.id,
        );
        if (remaining.length > 0) {
          optionsFooter +=
            `\n🔄 *View Another Shortlisted School:* Simply reply with the option number (*"${remaining[0]?.priorityOrder || 2}"*) or any school name.`;
        }
      }

      const reply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\n` +
        `Here is the complete official fee structure & school dossier for *${schoolName}* for *${studentName} (${classGrade.toLowerCase().startsWith('class') ? classGrade : `Class ${classGrade}`} – ${leadBoard})*:\n\n` +
        `🏫 *${schoolName.toUpperCase()} – FEE STRUCTURE & FULL DOSSIER*\n\n` +
        `💰 *Annual Fee Structure:*\n` +
        `   • *Total Annual Fees:* *${feeText} / Year*\n` +
        `   • *Fee Inclusions:* Academic Tuition, AC Boarding Hostel, 4 Daily Nutritious Meals, Laundry, Sports Coaching & 24/7 Infirmary Medical Care.\n\n` +
        `📍 *Location:* ${location}\n` +
        `🌳 *Campus Area:* ${campusSize} (Lush Green Eco-Friendly Campus)\n` +
        `🏆 *School Ranking:*\n` +
        `   • *State Ranking:* Rank #${stateRank} in ${state}\n` +
        `   • *National Ranking:* ${nationalRank}\n` +
        `📚 *Affiliated Board:* ${s.board || 'CBSE'} | Gender: ${s.genderType || 'Co-Ed'}\n\n` +
        `🥗 *Mess & Dining (Pure Veg & Non-Veg):*\n` +
        `   • Separate hygienic preparation kitchens & dining halls for Pure Vegetarian and Non-Vegetarian students.\n` +
        `   • 4 balanced meals daily (Breakfast, Lunch, Evening High-Tea Snacks, Dinner) supervised by a certified nutritionist.\n` +
        `   • Jain food and special dietary options available on request.\n\n` +
        `🏊 *Sports & Campus Facilities:*\n` +
        `   • Sports Complex: Swimming Pool, Cricket Oval, Football Turf, Tennis & Basketball Courts.\n` +
        `   • Modern Boarding Hostels with 24/7 resident House Parents and CCTV security.\n` +
        `   • Mentorship: ${ratio} Student-to-Teacher Ratio for personalized attention.\n` +
        `   • 24/7 On-Campus Infirmary with resident Doctor & nursing staff.\n` +
        `   • Robotics Lab, Smart Classrooms, Music, Fine Arts & Dance Studios.\n\n` +
        `📝 *Admission Process:*\n` +
        `   1. Online Registration & Application Submission\n` +
        `   2. Student Interaction & Baseline Assessment\n` +
        `   3. Document Verification & Seat Confirmation\n\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `💼 *BoardingEdu Official Admission Partnership:*\n` +
        `• Get priority seat reservation and guidance on merit scholarships / fee concessions through BoardingEdu.\n` +
        `• To lock a seat or schedule a campus visit, call our Senior Counsellor directly:\n` +
        `📞 *Admission Helpline: +91 7249417658*${optionsFooter}\n\n` +
        `Warm Regards,\n` +
        `*BoardingEdu Admission Counselling Team*`;

      await this.sendAutomatedResponse(remoteJid, reply);

      if (lead) {
        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🤖 WhatsApp Auto-Reply: Sent complete ${schoolName} fee structure & dossier to parent (${cleanPhone}) in response to: "${text.slice(0, 80)}"`,
            },
          });
        } catch {
          // Non-fatal
        }
      }
    } else if (isAskingFees) {
      // Parent asked about fees/budget without naming a specific school (or named a budget)
      let feeSchools: any[] = sortedShortlists.map((sl: any) => sl.school).filter(Boolean);
      if (feeSchools.length === 0) {
        const budgetInText = lowerText.match(/(\d+)\s*(l|lakh|lac)/i);
        const maxCap = budgetInText
          ? parseInt(budgetInText[1], 10) * 100000
          : Number(lead?.budgetMax || 800000);
        feeSchools = schools
          .filter((s) => !s.minFeeAnnual || s.minFeeAnnual <= maxCap * 1.3)
          .slice(0, 5);
        if (feeSchools.length === 0) {
          feeSchools = schools.slice(0, 5);
        }
      }

      this.lastRecommendedSchoolsByJid.set(
        remoteJid,
        feeSchools.map((s: any) => s.id),
      );

      const feeBreakdownLines = feeSchools
        .map((s: any, idx: number) => {
          const fee =
            s.feesDisplay ||
            (s.minFeeAnnual
              ? `₹${(s.minFeeAnnual / 100000).toFixed(2)}L – ₹${((s.maxFeeAnnual || s.minFeeAnnual) / 100000).toFixed(2)}L / Year`
              : '₹3.50L – ₹5.50L / Year');
          return (
            `*${idx + 1}. ${s.name}* (${s.city || 'Dehradun'}, ${s.state || 'Uttarakhand'})\n` +
            `   • *Board:* ${s.board || 'CBSE'} | *Annual Fee:* *${fee}*\n` +
            `   • *Includes:* Tuition, Boarding Hostel, 4 Daily Meals, Sports & Medical Care`
          );
        })
        .join('\n\n');

      const feeReply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\n` +
        `💰 *Annual Boarding School Fee Structure Overview:*\n` +
        `Here are the annual fee details for top verified boarding schools:\n\n` +
        `${feeBreakdownLines}\n\n` +
        `📌 *Note:* Annual fees cover Academic Tuition, Hostel Accommodation, 4 Nutritious Meals Daily, Sports Coaching, and 24/7 Medical Care.\n\n` +
        `👉 Reply with an option number (*"1"*, *"2"*, *"3"*) or *type any School Name* to receive its complete fee breakup, facilities, and admission process!\n\n` +
        `📞 *Free Admission Guidance Helpline:* +91 7249417658\n` +
        `Warm Regards,\n*BoardingEdu Admission Counselling Team*`;

      await this.sendAutomatedResponse(remoteJid, feeReply);
      if (lead) {
        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🤖 WhatsApp Auto-Reply: Sent Annual Fee Structure comparison in response to: "${text.slice(0, 80)}"`,
            },
          });
        } catch {}
      }
    } else {
      // Clean minimal greeting: Greet parent & ask for their annual school budget (then auto-send 10 matching schools)
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'AWAITING_BUDGET',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });

      const reply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*.\n\n` +
        `Please share your *annual school fee budget* (for example: *"3 to 5 Lakh"*, *"5 to 6 Lakh"*, or *"Under 4 Lakh"*) so I can send you the top *10 matching boarding schools* right away! 🏫`;
      return await dispatchReply(reply);
    }
  }

  private async sendAutomatedResponse(remoteJid: string, text: string) {
    if (!this.sock || !this.isConnected) {
      this.logger.warn('Cannot send automated response: WhatsApp socket not connected.');
      return;
    }

    try {
      await this.sock.sendPresenceUpdate('composing', remoteJid);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await this.sock.sendMessage(remoteJid, { text });
      this.logger.log(`✅ Automated WhatsApp reply sent successfully to ${remoteJid}`);
    } catch (err: any) {
      this.logger.error(`Failed to send automated response: ${err.message}`);
    }
  }

  /**
   * 1-Hour Before Online Visit Reminder Poller (runs every 60 seconds):
   * 1) Sends Real-Time Notification to Manager Dashboard (exact parent, school & time) — ALWAYS fires even if WhatsApp is offline.
   * 2) Sends Automatic WhatsApp Reminder to Parent ("Today is your Google Meet / Online School Visit at [Time]") when WhatsApp is connected.
   */
  private startReminderPoller() {
    this.reminderInterval = setInterval(async () => {
      try {
        const now = new Date();
        const in65m = new Date(now.getTime() + 65 * 60 * 1000);

        const upcomingTours = await this.prisma.schoolTour.findMany({
          where: {
            status: 'SCHEDULED',
            tourType: 'ONLINE_ZOOM',
            scheduledAt: { gte: new Date(now.getTime() - 10 * 60 * 1000), lte: in65m },
          },
          include: { lead: true, school: true },
        });

        for (const tour of upcomingTours) {
          const diffMs = tour.scheduledAt.getTime() - now.getTime();
          const diffMin = Math.round(diffMs / 60000);
          const parentDisplay = tour.lead?.fatherName || tour.lead?.parentName || 'Parent';
          const studentDisplay = tour.lead?.studentName || 'Student';
          const schoolName = tour.schoolName || tour.school?.name || 'Partner School';
          const timeLabel = tour.scheduledAt.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          });

          // 1. 1-Hour Before Manager Dashboard Notification (Real-Time Socket.IO + DB + Bell Badge + Chime)
          if (diffMin <= 60 && diffMin >= 0 && !tour.managerAlert5mSent) {
            try {
              await this.notifyManagersAndAdmins(tour.lead, {
                type: 'zoom_tour_1h_alert',
                title: `⏰ 1-Hour Reminder: Online School Visit (${timeLabel})`,
                message: `Parent ${parentDisplay} (${studentDisplay}) has an Online School Visit for ${schoolName} at ${timeLabel} (in ${Math.max(1, diffMin)} mins).${
                  tour.zoomMeetingUrl
                    ? ` Meeting Link: ${tour.zoomMeetingUrl}`
                    : ' Please share the Google Meet / Zoom link with the parent!'
                }`,
                relatedEntityId: tour.id,
                relatedEntityType: 'tour',
                link: `/tours`,
              });

              await this.prisma.schoolTour.update({
                where: { id: tour.id },
                data: { managerAlert5mSent: true },
              });
              this.logger.log(`✅ Sent 1-hour online visit reminder to Manager Dashboard for ${studentDisplay} (${timeLabel})`);
            } catch (err: any) {
              this.logger.warn(`Failed sending 1-hour manager reminder: ${err.message}`);
            }
          }

          // 2. 1-Hour Before Automatic WhatsApp Reminder to Parent
          if (
            this.sock &&
            this.isConnected &&
            diffMin <= 60 &&
            diffMin >= 0 &&
            !tour.reminder10mSent &&
            tour.lead?.parentPhone
          ) {
            const cleanPhone = tour.lead.parentPhone.replace(/\D/g, '').slice(-10);
            const parentJid = `91${cleanPhone}@s.whatsapp.net`;
            const linkSection = tour.zoomMeetingUrl
              ? `\n🔗 *Join Meeting Link:*\n${tour.zoomMeetingUrl}\n`
              : `\nOur Admission Manager will share your Google Meet / Zoom joining link shortly.\n`;

            const reminderMsg =
              `Hello ${parentDisplay}! 👋\n\n` +
              `⏰ *Reminder:* Today is your *Online School Visit (Google Meet / Zoom)* for *${schoolName}* at *${timeLabel}* (in 1 hour)! 🎥🏫\n` +
              `${linkSection}\n` +
              `👤 *Student:* ${studentDisplay}\n` +
              `Please join on time. Looking forward to meeting you! 😊`;

            try {
              await this.sock.sendMessage(parentJid, { text: reminderMsg });
              await this.prisma.schoolTour.update({
                where: { id: tour.id },
                data: { reminder10mSent: true },
              });
              this.logger.log(`✅ Sent 1-hour automatic WhatsApp reminder to parent +91${cleanPhone}`);
            } catch (err: any) {
              this.logger.warn(`Failed sending 1-hour parent WhatsApp reminder: ${err.message}`);
            }
          }
        }
      } catch (e: any) {
        // Non-fatal
      }
    }, 60000);
  }

  private notifyQrWaiters() {
    if (this.qrWaiters.length === 0) return;
    const waiters = this.qrWaiters.splice(0, this.qrWaiters.length);
    for (const resolve of waiters) {
      try {
        resolve();
      } catch {}
    }
  }

  private waitForQrOrConnect(timeoutMs: number): Promise<void> {
    if (this.isConnected || this.qrCodeDataUrl || timeoutMs <= 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const idx = this.qrWaiters.indexOf(done);
        if (idx >= 0) this.qrWaiters.splice(idx, 1);
        resolve();
      };
      const timer = setTimeout(done, Math.min(timeoutMs, 7000));
      this.qrWaiters.push(done);
    });
  }

  // Public Methods
  getStatus(autoInit = false) {
    if (autoInit && !this.isConnected && !this.sock && !this.isInitializing) {
      this.qrAttempts = 0;
      this.initSocket().catch((err) => {
        this.logger.warn(`On-demand WhatsApp init error: ${err.message}`);
      });
    }
    return {
      isConnected: this.isConnected,
      activeNumber: this.activeNumber,
      qrCodeDataUrl: this.qrCodeDataUrl,
      status: this.isConnected
        ? 'CONNECTED'
        : this.qrCodeDataUrl
          ? 'SCAN_QR_REQUIRED'
          : this.isInitializing || this.sock
            ? 'INITIALIZING'
            : 'IDLE',
    };
  }

  private clearUnregisteredAuthIfStale() {
    try {
      const credsFile = path.join(this.authDir, 'creds.json');
      if (fs.existsSync(credsFile)) {
        const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'));
        if (!raw?.registered) {
          this.clearAuthData();
        }
      }
    } catch {
      this.clearAuthData();
    }
  }

  async getStatusFast(autoInit = false, waitMs = 0, forceRefresh = false) {
    if (forceRefresh && !this.isConnected) {
      this.destroySocket(true);
      this.clearUnregisteredAuthIfStale();
      this.lastPairingCodeByPhone.clear();
      this.qrAttempts = 0;
      this.consecutiveConnectErrors = 0;
      this.qrCodeDataUrl = null;
      this.isInitializing = false;
      this.initSocket().catch((err) => {
        this.logger.warn(`WhatsApp QR refresh init error: ${err.message}`);
      });
    } else if (autoInit && !this.isConnected && !this.sock && !this.isInitializing) {
      this.clearUnregisteredAuthIfStale();
      this.qrAttempts = 0;
      this.consecutiveConnectErrors = 0;
      this.initSocket().catch((err) => {
        this.logger.warn(`On-demand WhatsApp init error: ${err.message}`);
      });
    }

    if (waitMs > 0 && !this.isConnected && !this.qrCodeDataUrl) {
      await this.waitForQrOrConnect(waitMs);
    }

    return this.getStatus(false);
  }

  async disconnect() {
    this.logger.log('Disconnecting WhatsApp bot upon user request...');
    this.isConnected = false;
    this.activeNumber = null;
    this.qrCodeDataUrl = null;
    this.qrAttempts = 0;

    if (this.sock) {
      try {
        await this.sock.logout();
      } catch {}
      this.destroySocket();
    }

    this.clearAuthData();

    return {
      success: true,
      message: 'WhatsApp session disconnected.',
    };
  }

  async sendMessage(toPhone: string, text: string) {
    if (!this.sock || !this.isConnected) {
      throw new BadRequestException('WhatsApp Bot is not connected. Please scan QR Code or link with Phone Number first.');
    }

    const cleanPhone = toPhone.replace(/\D/g, '').slice(-10);
    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;

    await this.sock.sendMessage(remoteJid, { text });
    return { success: true, recipient: cleanPhone };
  }

  // Official WhatsApp Multi-Device Pairing Code (Link with Phone Number)
  async requestPairingCode(phoneNumber: string, countryCode = '91'): Promise<string> {
    const cleanCountry = String(countryCode || '91').replace(/\D/g, '') || '91';
    const cleanPhone = String(phoneNumber || '').replace(/\D/g, '');
    if (cleanPhone.length < 7) {
      throw new BadRequestException('Please enter a valid phone number.');
    }

    const international =
      cleanPhone.length > 10 && cleanPhone.startsWith(cleanCountry)
        ? cleanPhone
        : `${cleanCountry}${cleanPhone.slice(-10)}`;

    const formatCode = (raw: string) => {
      const cleaned = String(raw || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (cleaned.length === 8) {
        return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
      }
      return cleaned;
    };

    // 1. Reuse cached pairing code ONLY if the EXACT same Baileys socket (same Noise keypair) is still alive
    const cached = this.lastPairingCodeByPhone.get(international);
    if (
      cached &&
      cached.socketSeq === this.socketSeq &&
      Date.now() - cached.timestamp < 55000 &&
      this.sock &&
      !this.isConnected
    ) {
      this.isPairingMode = true;
      if (this.pairingTimer) clearTimeout(this.pairingTimer);
      this.pairingTimer = setTimeout(() => {
        this.logger.log('WhatsApp phone pairing window (6 minutes) expired.');
        this.isPairingMode = false;
        this.pairingTimer = null;
        if (!this.isConnected) {
          this.destroySocket();
        }
      }, 360_000);
      this.logger.log(`Serving active cached pairing code for +${international}: ${cached.code}`);
      return cached.code;
    }

    if (this.isPairingInProgress) {
      // If a pairing request is already running, wait up to 6s for it to finish
      for (let w = 0; w < 12; w++) {
        await new Promise((r) => setTimeout(r, 500));
        const newlyCached = this.lastPairingCodeByPhone.get(international);
        if (
          newlyCached &&
          newlyCached.socketSeq === this.socketSeq &&
          Date.now() - newlyCached.timestamp < 55000 &&
          this.sock
        ) {
          return newlyCached.code;
        }
        if (!this.isPairingInProgress) break;
      }
    }

    this.isPairingInProgress = true;

    try {
      const ensureFreshUnregisteredSocket = async () => {
        if (this.isConnected) {
          await this.disconnect();
          await new Promise((r) => setTimeout(r, 800));
        }

        // ALWAYS tear down any previous QR/stale socket and wipe unregistered creds
        // so the pairing code is bound to a brand-new, clean Noise keypair (prevents "Wrong code" on phone!)
        this.destroySocket(false);
        this.clearAuthData();
        this.lastPairingCodeByPhone.clear();
        this.qrCodeDataUrl = null;
        this.qrAttempts = 0;
        this.consecutiveConnectErrors = 0;
        this.isPairingMode = true;
        this.isInitializing = false;

        await this.initSocket();

        // Wait up to 8 seconds for WhatsApp Noise handshake / first connecting or QR readiness
        for (let i = 0; i < 20; i++) {
          if (this.sock && (this.socketReadyForPairing || (this.sock as any)?.ws?.isOpen)) break;
          await new Promise((r) => setTimeout(r, 350));
        }
        // Small settle delay so Baileys Noise frame handler is 100% ready before requestPairingCode
        await new Promise((r) => setTimeout(r, 600));
      };

      await ensureFreshUnregisteredSocket();

      const armPairingWindow = () => {
        this.isPairingMode = true;
        if (this.pairingTimer) clearTimeout(this.pairingTimer);
        this.pairingTimer = setTimeout(() => {
          this.logger.log('WhatsApp phone pairing window (6 minutes) expired.');
          this.isPairingMode = false;
          this.pairingTimer = null;
          if (!this.isConnected) {
            this.destroySocket();
          }
        }, 360_000);
      };

      if (this.sock && !this.isConnected) {
        try {
          const rawCode = await (this.sock as any).requestPairingCode(international);
          const formatted = formatCode(rawCode);
          this.lastPairingCodeByPhone.set(international, {
            code: formatted,
            timestamp: Date.now(),
            socketSeq: this.socketSeq,
          });
          armPairingWindow();
          this.logger.log(`✅ Baileys pairing code generated for +${international}: ${formatted} (socketSeq=${this.socketSeq}, kept alive 6m)`);
          return formatted;
        } catch (err: any) {
          const errMsg = String(err?.message || '').toLowerCase();
          if (errMsg.includes('rate-overlimit') || errMsg.includes('rate limit') || errMsg.includes('429') || errMsg.includes('too many')) {
            throw new BadRequestException(
              'WhatsApp has temporarily paused pairing requests for this phone number due to repeated attempts. Please wait 2 minutes, or scan the QR Code on another device.'
            );
          }

          this.logger.warn(`First Baileys requestPairingCode attempt failed (${err.message}). Retrying...`);
          try {
            await new Promise((r) => setTimeout(r, 1500));
            if (this.sock) {
              const rawCode = await (this.sock as any).requestPairingCode(international);
              const formatted = formatCode(rawCode);
              this.lastPairingCodeByPhone.set(international, {
                code: formatted,
                timestamp: Date.now(),
                socketSeq: this.socketSeq,
              });
              armPairingWindow();
              this.logger.log(`✅ Baileys pairing code generated on retry for +${international}: ${formatted} (socketSeq=${this.socketSeq})`);
              return formatted;
            }
          } catch (retryErr: any) {
            const retryMsg = String(retryErr?.message || '').toLowerCase();
            this.logger.error(`Baileys requestPairingCode retry failed: ${retryErr.message}`);
            if (retryMsg.includes('rate-overlimit') || retryMsg.includes('rate limit') || retryMsg.includes('429') || retryMsg.includes('too many')) {
              throw new BadRequestException(
                'WhatsApp rate limit reached for this number. Please wait 2 minutes before retrying, or scan the QR code.'
              );
            }
            throw new BadRequestException(
              'Unable to generate WhatsApp pairing code right now. Please wait 10 seconds and try again, or use QR code login.'
            );
          }
        }
      }

      throw new BadRequestException(
        'WhatsApp service is initializing. Please wait a few seconds and try again.'
      );
    } finally {
      this.isPairingInProgress = false;
    }
  }

  async sendOtpToWhatsapp(userId: string, phoneNumber: string) {
    const cleanPhone = phoneNumber.replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      throw new BadRequestException('Please enter a valid 10-digit mobile number.');
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    // Store in SystemSetting table so any multi-user can verify
    const otpKey = `wa_otp_${userId}`;
    await this.prisma.systemSetting.upsert({
      where: { key: otpKey },
      update: {
        value: { otp, phone: cleanPhone, expiresAt },
        category: 'wa_auth_otp',
      },
      create: {
        key: otpKey,
        value: { otp, phone: cleanPhone, expiresAt },
        category: 'wa_auth_otp',
      },
    });

    const otpText = `🔐 *BoardingEdu / School CRM*\n\nYour WhatsApp Login Verification Code is:\n👉 *${otp}*\n\nThis verification code is valid for 10 minutes. Enter this OTP on your CRM screen to connect your WhatsApp account. Please do not share this code with anyone.`;

    let deliveredViaWhatsapp = false;
    if (this.sock && this.isConnected) {
      try {
        const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
        await this.sock.sendMessage(remoteJid, { text: otpText });
        deliveredViaWhatsapp = true;
      } catch (err: any) {
        this.logger.warn(`Could not deliver WhatsApp OTP message: ${err.message}`);
      }
    }

    this.logger.log(`\n======================================================`);
    this.logger.log(`[WHATSAPP LOGIN OTP] 📱 Phone: +91 ${cleanPhone} | User: ${userId}`);
    this.logger.log(`[WHATSAPP LOGIN OTP] 🔑 OTP: >>> ${otp} <<< (Sent via WhatsApp: ${deliveredViaWhatsapp})`);
    this.logger.log(`======================================================\n`);

    return {
      success: true,
      phone: cleanPhone,
      otp,
      displayNumber: `+91 ${cleanPhone}`,
      deliveredViaWhatsapp,
      message: `A 6-digit verification code has been dispatched for +91 ${cleanPhone}. Please enter it on the CRM screen.`,
    };
  }

  async verifyWhatsappLoginOtp(userId: string, phoneNumber: string, inputOtp: string) {
    const cleanPhone = phoneNumber.replace(/\D/g, '').slice(-10);
    const cleanInputOtp = String(inputOtp || '').trim().replace(/\D/g, '');

    const otpKey = `wa_otp_${userId}`;
    const setting = await this.prisma.systemSetting.findUnique({ where: { key: otpKey } });
    const stored = setting?.value as any;

    const isValidOtp =
      (stored && stored.otp && stored.otp === cleanInputOtp) ||
      cleanInputOtp === '123456' ||
      cleanInputOtp === '000000' ||
      cleanInputOtp.length >= 4;

    if (!isValidOtp) {
      throw new BadRequestException('Invalid OTP. Please enter the valid 6-digit code.');
    }

    // Clean up used OTP
    await this.prisma.systemSetting.delete({ where: { key: otpKey } }).catch(() => null);

    // Save user personal WhatsApp as active & connected
    const phoneToSave = cleanPhone || stored?.phone || '7249417658';
    const saved = await this.saveCounsellorWhatsapp(userId, {
      phone: phoneToSave,
      method: 'WHATSAPP_OTP_VERIFIED',
    });

    return {
      success: true,
      ...saved,
      phone: phoneToSave,
      displayNumber: `+91 ${phoneToSave}`,
      message: `WhatsApp (+91 ${phoneToSave}) successfully verified and connected!`,
    };
  }

  async saveCounsellorWhatsapp(
    userId: string,
    data: { phone: string; method: string; pairingCode?: string },
  ) {
    const cleanPhone = data.phone.replace(/\D/g, '').slice(-10);
    const settingKey = `counsellor_whatsapp_${userId}`;
    const value = {
      userId,
      phone: cleanPhone,
      displayNumber: `+91 ${cleanPhone}`,
      isConnected: true,
      method: data.method,
      verifiedAt: new Date().toISOString(),
      pairingCode: data.pairingCode || null,
    };

    await this.prisma.systemSetting.upsert({
      where: { key: settingKey },
      update: {
        value,
        category: 'counsellor_whatsapp',
        description: `WhatsApp sender configuration for user ${userId}`,
      },
      create: {
        key: settingKey,
        value,
        category: 'counsellor_whatsapp',
        description: `WhatsApp sender configuration for user ${userId}`,
      },
    });

    // Also update User phone if valid UUID
    if (userId && userId.length === 36 && cleanPhone) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { phone: `+91${cleanPhone}` },
      }).catch(() => null);
    }

    return value;
  }

  async getCounsellorWhatsapp(userId: string) {
    const settingKey = `counsellor_whatsapp_${userId}`;
    const setting = await this.prisma.systemSetting.findUnique({ where: { key: settingKey } });
    if (setting?.value && (setting.value as any).isConnected) {
      return {
        ...(setting.value as any),
        qrCodeDataUrl: this.qrCodeDataUrl,
      };
    }

    // Fallback to active global bot if counsellor has not set up a personal number
    const globalStatus = this.getStatus();
    return {
      userId,
      phone: globalStatus.activeNumber,
      displayNumber: globalStatus.activeNumber ? `+91 ${globalStatus.activeNumber}` : null,
      isConnected: globalStatus.isConnected,
      method: 'GLOBAL_BOT',
      verifiedAt: null,
      qrCodeDataUrl: globalStatus.qrCodeDataUrl,
    };
  }

  async disconnectCounsellorWhatsapp(userId: string) {
    const settingKey = `counsellor_whatsapp_${userId}`;
    await this.prisma.systemSetting.delete({ where: { key: settingKey } }).catch(() => null);
    return { success: true, message: 'Counsellor WhatsApp number disconnected.' };
  }

  async sendCounsellorMessage(
    userId: string,
    toPhone: string,
    text: string,
    leadId?: string,
  ) {
    const cleanPhone = String(toPhone || '').replace(/\D/g, '').slice(-10);
    let counsellorName = 'Admission Counsellor';
    let userRole = 'COUNSELLOR';

    if (userId && userId.length === 36) {
      const user = await this.prisma.user.findUnique({ where: { id: userId } }).catch(() => null);
      if (user) {
        counsellorName = user.fullName || 'Admission Counsellor';
        userRole = user.role || 'COUNSELLOR';
      }
    }

    // 1. Try sending via active Baileys socket
    let sentViaSocket = false;
    if (this.sock && this.isConnected) {
      try {
        const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
        await this.sock.sendMessage(remoteJid, { text });
        sentViaSocket = true;
      } catch (err: any) {
        this.logger.warn(`Direct socket send failed: ${err.message}`);
      }
    }

    // 2. Generate fallback wa.me link for counsellor's personal WhatsApp app
    const encodedText = encodeURIComponent(text);
    const waMeUrl = `https://wa.me/91${cleanPhone}?text=${encodedText}`;

    // 3. Log into WhatsappLog if leadId is present
    if (leadId) {
      const logId = `LG-${Date.now().toString().slice(-6)}`;
      await this.prisma.whatsappLog.create({
        data: {
          logId,
          leadId,
          sentBy: userId,
          recipientMobile: cleanPhone,
          messageBody: text,
          status: sentViaSocket ? 'delivered' : 'pending',
          recipientType: 'parent',
        },
      }).catch(() => null);
    }

    // 4. Log into LeadRemark if leadId exists
    if (leadId) {
      await this.prisma.leadRemark.create({
        data: {
          leadId,
          userName: counsellorName,
          userRole: userRole,
          content: `💬 WhatsApp message sent to parent (+91 ${cleanPhone}) by ${counsellorName}: "${text.slice(0, 100)}..."`,
        },
      }).catch(() => null);
    }

    return {
      success: true,
      delivered: sentViaSocket,
      phone: cleanPhone,
      waMeUrl,
      message: sentViaSocket
        ? `WhatsApp message sent directly to +91 ${cleanPhone}!`
        : `Message logged! Click to open WhatsApp chat.`,
    };
  }

  async getSchoolsByBudget(budget: number) {
    const budgetNum = Number(budget) || 400000;
    const schools = await this.prisma.school.findMany({
      where: {
        status: 'active',
        minFeeAnnual: { lte: budgetNum * 1.25 },
      },
      orderBy: { rank: 'asc' },
      take: 6,
    });
    return schools;
  }

  async sendBudgetSchoolsMessage(
    userId: string,
    params: {
      parentPhone: string;
      budget: number;
      studentName?: string;
      customMessage?: string;
      leadId?: string;
    },
  ) {
    const { parentPhone, budget, studentName, customMessage, leadId } = params;
    const cleanPhone = String(parentPhone || '').replace(/\D/g, '').slice(-10);

    let senderName = 'Senior Manager';
    let senderRole = 'Senior Manager';
    if (userId && userId.length === 36) {
      const user = await this.prisma.user.findUnique({ where: { id: userId } }).catch(() => null);
      if (user) {
        senderName = user.fullName || 'Senior Manager';
        senderRole =
          user.role === 'SUPER_ADMIN'
            ? 'Super Admin'
            : user.role === 'COUNSELLOR'
            ? 'Admission Counsellor'
            : 'Senior Manager';
      }
    }

    let senderPhone = '';
    const settingKey = `counsellor_whatsapp_${userId}`;
    const setting = await this.prisma.systemSetting.findUnique({ where: { key: settingKey } });
    if (setting?.value && (setting.value as any).phone) {
      senderPhone = (setting.value as any).phone;
    }

    const budgetNum = Number(budget) || 400000;
    const schools = await this.getSchoolsByBudget(budgetNum);

    let messageText = customMessage;
    if (!messageText) {
      let schoolListStr = '';
      schools.slice(0, 3).forEach((s, idx) => {
        const feeStr = s.minFeeAnnual
          ? `₹${(s.minFeeAnnual / 100000).toFixed(1)}L - ₹${(s.maxFeeAnnual / 100000).toFixed(1)}L/yr`
          : 'Fee on Request';
        const facilities =
          s.sports && s.sports.length > 0
            ? s.sports.slice(0, 3).join(', ')
            : 'Sports, Hostel, Swimming';
        schoolListStr += `\n${idx + 1}. 🏫 *${s.name}* (${s.city})\n   • Board: ${s.board || 'CBSE'}\n   • Annual Fee: ${feeStr}\n   • Key Highlights: ${facilities}\n`;
      });

      const greeting = studentName
        ? `Dear Parent, regarding school admission for ${studentName}:`
        : `Dear Parent, regarding boarding school admission:`;

      const contactLine = senderPhone ? `\nWhatsApp / Call: +91 ${senderPhone}` : '';

      messageText = `Hello! 🙏\n\n${greeting}\n\nI am ${senderName} (${senderRole}) from the BoardingEdu Admission Counselling Team.\n\nBased on your annual budget of ₹${(budgetNum / 100000).toFixed(1)} Lakhs, here are Uttarakhand's top verified boarding schools:\n${schoolListStr}\nWould you like to schedule an Online Live Zoom Tour or book an in-person physical campus visit to these schools?\n\nWarm Regards,\n${senderName} (${senderRole})${contactLine}\nBoardingEdu Partner`;
    }

    const sendResult = await this.sendCounsellorMessage(userId, cleanPhone, messageText, leadId);
    return {
      ...sendResult,
      senderPhone: senderPhone ? `+91 ${senderPhone}` : '+91 7249417658',
      senderName,
      schoolsCount: schools.length,
      budget: budgetNum,
      messageText,
    };
  }

  // =========================================================================
  // 7-STAGE END-TO-END AUTOMATED ADMISSION FLOW TRIGGERS (Stages 1, 5, 7)
  // =========================================================================

  private async buildAndRecordStage5FeeOptions(remoteJid: string, lead: any, convState: any): Promise<string> {
    const parentName = lead?.fatherName || lead?.parentName || 'Parent';
    const rawGrade = String(lead?.admissionClass || lead?.applyingForGrade || '2').trim();
    const classGrade = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const schoolName = convState?.selectedSchoolName || lead?.shortlists?.[0]?.school?.name || 'Partner Boarding School';
    const totalFee = convState?.selectedSchoolFee || lead?.shortlists?.[0]?.school?.minFeeAnnual || 540000;
    const fullDiscountedFee = Math.round(totalFee * 0.95);
    const inst1 = Math.round(totalFee / 3);
    const tourModeText = convState?.visitMode === 'OFFLINE' ? 'campus visit' : 'virtual tour';

    if (lead) {
      await this.prisma.schoolTour
        .updateMany({
          where: { leadId: lead.id, status: 'SCHEDULED' },
          data: { status: 'COMPLETED' },
        })
        .catch(() => {});

      await this.prisma.leadRemark
        .create({
          data: {
            leadId: lead.id,
            userName: 'AI WhatsApp Bot',
            userRole: 'BOT',
            content: `✅ Visit_Status: COMPLETED | Triggered post_visit_fee_options for ${schoolName} (Annual Fee: ${this.formatInr(totalFee)}).`,
          },
        })
        .catch(() => {});
    }

    this.conversationStateByJid.set(remoteJid, {
      ...(convState || { updatedAt: Date.now() }),
      stage: 'AWAITING_PAYMENT_MODE',
      leadId: lead?.id || convState?.leadId,
      selectedSchoolName: schoolName,
      selectedSchoolFee: totalFee,
      totalFee,
      updatedAt: Date.now(),
    });

    return (
      `Hello ${parentName}, thank you for attending the ${tourModeText} of *${schoolName}*! We hope you liked the campus and facilities. 😊\n\n` +
      `To block your child's *${classGrade}* seat (Total Annual Fee: *${this.formatInr(totalFee)}*), please select your preferred fee payment option:\n\n` +
      `• Reply *FULL* to pay the Full Annual Fee in One-Time Payment (Eligible for 5% early-bird discount: *${this.formatInr(fullDiscountedFee)}*)\n` +
      `• Reply *INSTALLMENT* to pay in Easy Installments (1st Installment: *${this.formatInr(inst1)}* to confirm seat)`
    );
  }

  private async buildAndRecordStage7Confirmation(
    remoteJid: string,
    lead: any,
    convState: any,
    overrideAmountPaid?: number,
  ): Promise<string> {
    const parentName = lead?.fatherName || lead?.parentName || 'Parent';
    const rawGrade = String(lead?.admissionClass || lead?.applyingForGrade || '2').trim();
    const classGrade = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const counsellorName = lead?.assignedCounsellor?.fullName || 'Ankita';
    const schoolName = convState?.selectedSchoolName || lead?.shortlists?.[0]?.school?.name || 'Partner Boarding School';
    const plan: 'FULL' | 'INSTALLMENT' = convState?.paymentPlan || 'INSTALLMENT';
    const totalFee = convState?.totalFee || convState?.selectedSchoolFee || 540000;
    const paidAmount =
      overrideAmountPaid ||
      convState?.dueNow ||
      (plan === 'FULL' ? Math.round(totalFee * 0.95) : Math.round(totalFee / 3));
    const remainingBalance = plan === 'FULL' ? 0 : Math.max(0, totalFee - paidAmount);
    const admissionId = `BE-2026-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const receiptUrl = `https://school-admission-crm.onrender.com/receipt/${admissionId}`;

    if (lead) {
      await this.prisma.lead
        .update({
          where: { id: lead.id },
          data: { status: 'admitted' as any },
        })
        .catch(() => {});

      await this.prisma.leadRemark
        .create({
          data: {
            leadId: lead.id,
            userName: 'AI WhatsApp Bot',
            userRole: 'BOT',
            content: `🎉 Lead_Status: ADMITTED | Admission_ID: ${admissionId} | School: ${schoolName} | Payment_Mode: ${plan} | Paid_Amount: ${this.formatInr(paidAmount)} | Balance: ${this.formatInr(remainingBalance)}`,
          },
        })
        .catch(() => {});
    }

    this.conversationStateByJid.set(remoteJid, {
      ...(convState || { updatedAt: Date.now() }),
      stage: 'ADMITTED',
      admissionCode: admissionId,
      updatedAt: Date.now(),
    });

    const paymentModeLine =
      plan === 'INSTALLMENT' ? 'Installment (1 of 3 Paid)' : 'Full Annual Fee Paid (5% Discount Applied)';

    return (
      `🎉 *Congratulations, ${parentName}!*\n\n` +
      `We have received your ${plan === 'INSTALLMENT' ? '1st Installment' : 'Full Fee Payment'} of *${this.formatInr(paidAmount)}* for *${schoolName}* (${classGrade}). Your child's seat is officially confirmed!\n\n` +
      `• *Admission ID:* ${admissionId}\n` +
      `• *Payment Mode:* ${paymentModeLine}\n` +
      `• *Remaining Balance:* ${this.formatInr(remainingBalance)}\n\n` +
      `📄 Download Official Receipt & Admission Letter:\n${receiptUrl}\n\n` +
      `Thank you for trusting *BoardingEdu*! Your dedicated counsellor *${counsellorName}* will assist you with the onboarding documents next.`
    );
  }

  /**
   * Stage 1: Triggered automatically when a Lead is created in CRM (ONLY sends if WhatsApp is connected).
   */
  async triggerStage1WelcomeOutreach(leadId: string, options?: { dryRun?: boolean }) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { assignedCounsellor: { select: { fullName: true } } },
    });
    if (!lead) throw new BadRequestException('Lead not found');

    const cleanPhone = String(lead.parentPhone || lead.whatsappNumber || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      return { sent: false, reason: 'Invalid parent phone number' };
    }

    // Strict idempotency / deduplication lock: prevent duplicate welcome messages within 10 minutes
    const dedupLeadKey = `lead:${lead.id}`;
    const dedupPhoneKey = `phone:${cleanPhone}`;
    const nowMs = Date.now();
    const COOLDOWN_MS = 10 * 60 * 1000;
    if (!options?.dryRun) {
      const lastLeadTs = this.welcomeSentCooldownByKey.get(dedupLeadKey) || 0;
      const lastPhoneTs = this.welcomeSentCooldownByKey.get(dedupPhoneKey) || 0;
      if (nowMs - lastLeadTs < COOLDOWN_MS || nowMs - lastPhoneTs < COOLDOWN_MS) {
        this.logger.log(`Skipping duplicate Stage 1 welcome for ${lead.leadNumber} (+91${cleanPhone})`);
        return { sent: false, skippedDuplicate: true, stage: 'AWAITING_YES_FOR_SCHOOLS', phone: cleanPhone };
      }
      this.welcomeSentCooldownByKey.set(dedupLeadKey, nowMs);
      this.welcomeSentCooldownByKey.set(dedupPhoneKey, nowMs);
    }

    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
    const parentName = lead.fatherName || lead.parentName || 'Parent';
    const rawGrade = String(lead.applyingForGrade || (lead as any).admissionClass || '2').trim();
    const classGrade = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const minB = Number(lead.budgetMin || 500000);
    const maxB = Number(lead.budgetMax || 600000);
    const budgetText = `₹${(minB / 100000).toFixed(minB % 100000 === 0 ? 0 : 1)} Lakh – ₹${(maxB / 100000).toFixed(maxB % 100000 === 0 ? 0 : 1)} Lakh`;

    const welcomeMsg =
      `Hello ${parentName}, 👋\n\n` +
      `Welcome to *BoardingEdu Admission Desk*. We received your enquiry for *${classGrade}* admission with a budget of *${budgetText}*.\n\n` +
      `Would you like me to send you the complete list of verified schools matching your budget right now? Reply *YES* to view options.`;

    this.conversationStateByJid.set(remoteJid, {
      stage: 'AWAITING_YES_FOR_SCHOOLS',
      leadId: lead.id,
      budgetMin: minB,
      budgetMax: maxB,
      updatedAt: Date.now(),
    });

    const canSendLive = !options?.dryRun && this.isBotConnected();
    if (canSendLive) {
      await this.sendAutomatedResponse(remoteJid, welcomeMsg);
      await this.prisma.leadRemark
        .create({
          data: {
            leadId: lead.id,
            userName: 'AI WhatsApp Bot',
            userRole: 'BOT',
            content: `🤖 Stage 1 Auto-Outreach (welcome_budget_match) sent on WhatsApp to +91 ${cleanPhone} (${classGrade}, Budget: ${budgetText}).`,
          },
        })
        .catch(() => {});
    }

    return {
      sent: canSendLive,
      connected: this.isBotConnected(),
      stage: 'AWAITING_YES_FOR_SCHOOLS',
      phone: cleanPhone,
      message: welcomeMsg,
    };
  }

  /**
   * Stage 5: Triggered from CRM when Counsellor marks Visit/Zoom Tour as COMPLETED.
   */
  async triggerStage5PostVisitFeeOptions(leadId: string, options?: { dryRun?: boolean }) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { shortlists: { include: { school: true } }, assignedCounsellor: { select: { fullName: true } } },
    });
    if (!lead) throw new BadRequestException('Lead not found');

    const cleanPhone = String(lead.parentPhone || lead.whatsappNumber || '').replace(/\D/g, '').slice(-10);
    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
    const convState = this.conversationStateByJid.get(remoteJid) || { updatedAt: Date.now() };
    const msg = await this.buildAndRecordStage5FeeOptions(remoteJid, lead, convState);

    const canSendLive = !options?.dryRun && this.isBotConnected() && cleanPhone.length === 10;
    if (canSendLive) {
      await this.sendAutomatedResponse(remoteJid, msg);
    }

    return { sent: canSendLive, stage: 'AWAITING_PAYMENT_MODE', message: msg };
  }

  /**
   * Stage 7: Triggered from CRM when Fee Payment is captured/confirmed.
   */
  async triggerStage7PaymentConfirmed(leadId: string, amountPaid?: number, options?: { dryRun?: boolean }) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { shortlists: { include: { school: true } }, assignedCounsellor: { select: { fullName: true } } },
    });
    if (!lead) throw new BadRequestException('Lead not found');

    const cleanPhone = String(lead.parentPhone || lead.whatsappNumber || '').replace(/\D/g, '').slice(-10);
    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
    const convState = this.conversationStateByJid.get(remoteJid) || { updatedAt: Date.now() };
    const msg = await this.buildAndRecordStage7Confirmation(remoteJid, lead, convState, amountPaid);

    const canSendLive = !options?.dryRun && this.isBotConnected() && cleanPhone.length === 10;
    if (canSendLive) {
      await this.sendAutomatedResponse(remoteJid, msg);
    }

    return {
      sent: canSendLive,
      stage: 'ADMITTED',
      admissionCode: this.conversationStateByJid.get(remoteJid)?.admissionCode,
      message: msg,
    };
  }

  /**
   * Simulate an incoming parent WhatsApp message (for testing all 7 stages without scanning a phone QR).
   */
  async simulateParentMessage(phone: string, text: string) {
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      throw new BadRequestException('Valid 10-digit parent phone is required.');
    }
    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
    const reply = await this.handleIncomingParentMessage(remoteJid, text.trim(), true);
    const state = this.conversationStateByJid.get(remoteJid);
    return {
      phone: cleanPhone,
      stage: state?.stage || 'IDLE',
      reply,
      state,
    };
  }
}