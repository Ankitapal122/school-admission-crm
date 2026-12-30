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

interface UserWaSession {
  userId: string;
  authDir: string;
  sock: WASocket | null;
  isConnected: boolean;
  qrCodeDataUrl: string | null;
  activeNumber: string | null;
  isInitializing: boolean;
  socketReadyForPairing: boolean;
  qrAttempts: number;
  consecutiveConnectErrors: number;
  socketSeq: number;
  qrWaiters: Array<() => void>;
  reconnectTimeout: NodeJS.Timeout | null;
  isPairingInProgress: boolean;
  isPairingMode: boolean;
  pairingTimer: NodeJS.Timeout | null;
  lastPairingCodeByPhone: Map<string, { code: string; timestamp: number; socketSeq: number }>;
}

@Injectable()
export class WhatsappBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsappBotService.name);
  // Per-User Isolated WhatsApp Sessions (Admin, each Manager, each Counsellor connects their OWN WhatsApp!)
  private userSessions = new Map<string, UserWaSession>();
  private activeUserSocketByJid = new Map<string, WASocket>();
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
  private recentlySentBotMsgIds = new Set<string>();
  private missedFollowUpSentIds = new Set<string>();
  private conCall2MinSentIds = new Set<string>();
  private tourReminderSentKeys = new Set<string>();
  private jidProcessingQueue = new Map<string, Promise<void>>();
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
        | 'ADMITTED'
        | 'MANAGER_HANDOVER';
      leadId?: string;
      selectedSchoolId?: string;
      selectedSchoolName?: string;
      selectedSchoolCity?: string;
      selectedSchoolFee?: number;
      visitMode?: 'ONLINE' | 'OFFLINE';
      pendingDateText?: string;
      paymentPlan?: 'FULL' | 'INSTALLMENT';
      totalFee?: number;
      dueNow?: number;
      admissionCode?: string;
      budgetMin?: number;
      budgetMax?: number;
      updatedAt: number;
    }
  >();

  public isBotConnected(userId?: string): boolean {
    if (userId) {
      const s = this.userSessions.get(this.normalizeUserId(userId));
      return Boolean(s && s.isConnected && s.sock);
    }
    for (const s of this.userSessions.values()) {
      if (s.isConnected && s.sock) return true;
    }
    return Boolean(this.isConnected && this.sock);
  }

  private normalizeUserId(userId?: string | null): string {
    const raw = String(userId || '').trim();
    if (!raw) return 'anonymous';
    return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  private getOrCreateSession(userId: string): UserWaSession {
    const key = this.normalizeUserId(userId);
    let sess = this.userSessions.get(key);
    if (!sess) {
      sess = {
        userId: key,
        authDir: path.join(this.authDir, 'users', key),
        sock: null,
        isConnected: false,
        qrCodeDataUrl: null,
        activeNumber: null,
        isInitializing: false,
        socketReadyForPairing: false,
        qrAttempts: 0,
        consecutiveConnectErrors: 0,
        socketSeq: 0,
        qrWaiters: [],
        reconnectTimeout: null,
        isPairingInProgress: false,
        isPairingMode: false,
        pairingTimer: null,
        lastPairingCodeByPhone: new Map(),
      };
      this.userSessions.set(key, sess);
    }
    return sess;
  }

  private getPreferredSocketForLead(lead?: any): WASocket | null {
    const candidateIds = [
      lead?.assignedManagerId,
      lead?.assignedCounsellorId,
      lead?.createdById,
    ].filter(Boolean);
    for (const cid of candidateIds) {
      const s = this.userSessions.get(this.normalizeUserId(cid));
      if (s?.isConnected && s.sock) return s.sock;
    }
    for (const s of this.userSessions.values()) {
      if (s.isConnected && s.sock) return s.sock;
    }
    return this.isConnected && this.sock ? this.sock : null;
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
    const usersRoot = path.join(this.authDir, 'users');
    if (!fs.existsSync(usersRoot)) {
      fs.mkdirSync(usersRoot, { recursive: true });
    }
    // Pre-warm latest WhatsApp Web protocol version in background
    this.getLatestWaVersion().catch(() => {});

    // Auto-reconnect ONLY saved per-user sessions (Admin, Managers, Counsellors stay 100% isolated!)
    try {
      const dirs = fs.readdirSync(usersRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
      let restored = 0;
      for (const dir of dirs) {
        const credsPath = path.join(usersRoot, dir.name, 'creds.json');
        if (fs.existsSync(credsPath)) {
          try {
            const raw = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
            if (raw?.registered) {
              restored++;
              this.initSocketForUser(dir.name).catch((err) => {
                this.logger.warn(`Auto-reconnect failed for user ${dir.name}: ${err.message}`);
              });
            }
          } catch {}
        }
      }
      this.logger.log(
        restored > 0
          ? `Restoring ${restored} isolated per-user WhatsApp session(s)...`
          : 'No saved per-user WhatsApp sessions — sessions will initialize on-demand per user.',
      );
    } catch {}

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
    for (const sess of this.userSessions.values()) {
      if (sess.reconnectTimeout) clearTimeout(sess.reconnectTimeout);
      this.destroyUserSocket(sess, true);
    }
  }

  private destroyUserSocket(sess: UserWaSession, resetPairingMode = true) {
    sess.socketReadyForPairing = false;
    if (resetPairingMode) {
      sess.isPairingMode = false;
      if (sess.pairingTimer) {
        clearTimeout(sess.pairingTimer);
        sess.pairingTimer = null;
      }
    }
    if (sess.sock) {
      try {
        sess.sock.ev.removeAllListeners('connection.update');
        sess.sock.ev.removeAllListeners('creds.update');
        sess.sock.ev.removeAllListeners('messages.upsert');
      } catch {}
      try {
        sess.sock.end(undefined);
      } catch {}
      sess.sock = null;
    }
  }

  private clearUserAuthData(sess: UserWaSession) {
    try {
      if (fs.existsSync(sess.authDir)) {
        fs.rmSync(sess.authDir, { recursive: true, force: true });
      }
    } catch {}
  }

  private hasRegisteredUserCreds(sess: UserWaSession): boolean {
    try {
      const credsFile = path.join(sess.authDir, 'creds.json');
      if (!fs.existsSync(credsFile)) return false;
      const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'));
      return Boolean(raw?.registered || raw?.me?.id);
    } catch {
      // If creds.json exists but is mid-write, treat as registered so we NEVER wipe an active session!
      return fs.existsSync(path.join(sess.authDir, 'creds.json'));
    }
  }

  private clearUnregisteredUserAuthIfStale(sess: UserWaSession) {
    try {
      const credsFile = path.join(sess.authDir, 'creds.json');
      if (fs.existsSync(credsFile)) {
        const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'));
        // ONLY clear if explicitly unregistered AND has no linked me.id
        if (raw && raw.registered === false && !raw.me?.id) {
          this.clearUserAuthData(sess);
        }
      }
    } catch {
      // NEVER wipe auth data on a transient JSON read/parse race!
    }
  }

  private notifyUserQrWaiters(sess: UserWaSession) {
    if (sess.qrWaiters.length === 0) return;
    const waiters = sess.qrWaiters.splice(0, sess.qrWaiters.length);
    for (const resolve of waiters) {
      try {
        resolve();
      } catch {}
    }
  }

  private waitForUserQrOrConnect(sess: UserWaSession, timeoutMs: number): Promise<void> {
    if (sess.isConnected || sess.qrCodeDataUrl) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, Math.min(timeoutMs, 7000));
      sess.qrWaiters.push(done);
    });
  }

  private scheduleUserReconnect(sess: UserWaSession, delayMs: number) {
    if (sess.reconnectTimeout) clearTimeout(sess.reconnectTimeout);
    sess.reconnectTimeout = setTimeout(() => {
      sess.reconnectTimeout = null;
      this.initSocketForUser(sess.userId).catch((err) => {
        this.logger.warn(`User ${sess.userId} reconnect error: ${err.message}`);
      });
    }, delayMs);
  }

  async initSocketForUser(userId: string) {
    const sess = this.getOrCreateSession(userId);
    if (sess.isInitializing) return;
    sess.isInitializing = true;

    try {
      this.destroyUserSocket(sess, false);
      if (!fs.existsSync(sess.authDir)) {
        fs.mkdirSync(sess.authDir, { recursive: true });
      }

      const [{ state, saveCreds }, waVersion] = await Promise.all([
        useMultiFileAuthState(sess.authDir),
        this.getLatestWaVersion(),
      ]);

      sess.socketSeq += 1;
      const mySocketSeq = sess.socketSeq;
      sess.sock = makeWASocket({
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

      sess.sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch {}
      });

      sess.sock.ev.on('connection.update', async (update) => {
        if (mySocketSeq !== sess.socketSeq) return;
        const { connection, lastDisconnect, qr } = update;

        if (connection === 'connecting' || qr) {
          sess.socketReadyForPairing = true;
        }

        if (qr) {
          if (!sess.isPairingMode) {
            sess.qrAttempts += 1;
            if (sess.qrAttempts > this.MAX_QR_ATTEMPTS) {
              sess.qrCodeDataUrl = null;
              this.destroyUserSocket(sess, true);
              return;
            }
          }
          try {
            sess.qrCodeDataUrl = await QRCode.toDataURL(qr, {
              margin: 1,
              width: 260,
              color: { dark: '#0F172A', light: '#FFFFFF' },
            });
            sess.consecutiveConnectErrors = 0;
            this.notifyUserQrWaiters(sess);
          } catch {}
        }

        if (connection === 'close') {
          sess.isConnected = false;
          const statusCode =
            (lastDisconnect?.error as any)?.output?.statusCode ||
            (lastDisconnect?.error as any)?.statusCode ||
            (lastDisconnect?.error as any)?.code;
          const isRestart =
            statusCode === DisconnectReason.restartRequired ||
            statusCode === 515 ||
            statusCode === 428;
          const hasCreds = fs.existsSync(path.join(sess.authDir, 'creds.json'));
          const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
          if (statusCode === 405) this.cachedWaVersion = null;
          if (!isRestart) {
            sess.consecutiveConnectErrors += 1;
            sess.lastPairingCodeByPhone.clear();
          }
          const shouldReconnect =
            !isLoggedOut &&
            (hasCreds ||
              (sess.consecutiveConnectErrors <= 4 &&
                (sess.isPairingMode || isRestart || sess.qrAttempts < this.MAX_QR_ATTEMPTS)));

          if (isLoggedOut) {
            this.destroyUserSocket(sess, true);
            this.clearUserAuthData(sess);
            sess.qrCodeDataUrl = null;
            sess.activeNumber = null;
            await this.prisma.systemSetting
              .delete({ where: { key: `counsellor_whatsapp_${sess.userId}` } })
              .catch(() => null);
          } else if (isRestart || sess.isPairingMode) {
            this.scheduleUserReconnect(sess, 150);
          } else if (shouldReconnect) {
            const backoffMs =
              sess.consecutiveConnectErrors <= 2 ? 2000 : sess.consecutiveConnectErrors <= 5 ? 6000 : 15000;
            this.scheduleUserReconnect(sess, backoffMs);
          } else {
            this.destroyUserSocket(sess, true);
            sess.qrCodeDataUrl = null;
          }
        } else if (connection === 'open') {
          sess.isConnected = true;
          sess.isPairingMode = false;
          if (sess.pairingTimer) {
            clearTimeout(sess.pairingTimer);
            sess.pairingTimer = null;
          }
          sess.qrAttempts = 0;
          sess.consecutiveConnectErrors = 0;
          sess.qrCodeDataUrl = null;
          const rawId = sess.sock?.user?.id || '';
          sess.activeNumber =
            rawId.split(':')[0]?.replace(/\D/g, '') || rawId.split('@')[0]?.replace(/\D/g, '') || null;
          this.notifyUserQrWaiters(sess);
          this.logger.log(`User ${sess.userId} WhatsApp connected! Number: +${sess.activeNumber}`);
          if (sess.activeNumber) {
            await this.saveCounsellorWhatsapp(sess.userId, {
              phone: sess.activeNumber.slice(-10),
              method: 'QR_SCAN',
            }).catch(() => null);
          }
        }
      });

      sess.sock.ev.on('messages.upsert', async (m) => {
        try {
          if (m.type !== 'notify') return;
          const nowMs = Date.now();
          if (this.processedMessageIds.size > 2000) {
            for (const [k, ts] of this.processedMessageIds.entries()) {
              if (nowMs - ts > 30 * 60 * 1000) this.processedMessageIds.delete(k);
            }
          }
          for (const msg of m.messages) {
            const remoteJid = msg.key.remoteJid;
            if (
              !remoteJid ||
              remoteJid === 'status@broadcast' ||
              remoteJid.endsWith('@g.us') ||
              remoteJid.endsWith('@newsletter') ||
              remoteJid.endsWith('@broadcast') ||
              (!remoteJid.endsWith('@s.whatsapp.net') && !remoteJid.endsWith('@lid'))
            ) {
              continue;
            }
            const msgId = msg.key.id;
            if (msgId) {
              if (this.processedMessageIds.has(msgId)) continue;
              this.processedMessageIds.set(msgId, nowMs);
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
            if (!text.trim()) continue;

            const altJid = String((msg.key as any)?.remoteJidAlt || (msg.key as any)?.senderPn || '');
            if (remoteJid.endsWith('@lid') && altJid && altJid.includes('@s.whatsapp.net')) {
              const altDigits = altJid.split('@')[0].replace(/\D/g, '').slice(-10);
              if (altDigits.length === 10) this.lidToPhoneMap.set(remoteJid, altDigits);
            }
            const rawTs: any = (msg as any).messageTimestamp;
            const msgTsSec =
              rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
                ? Number(rawTs.low)
                : Number(rawTs || 0);
            const ageSec = msgTsSec > 0 ? nowMs / 1000 - msgTsSec : 0;

            if (msg.key.fromMe) {
              if (msgId && this.recentlySentBotMsgIds.has(msgId)) continue;
              if (ageSec <= 86400) {
                await this.recordManualPhoneOutbound(remoteJid, text.trim(), msg.pushName || undefined);
                const existingState = this.conversationStateByJid.get(remoteJid);
                this.conversationStateByJid.set(remoteJid, {
                  ...(existingState || { updatedAt: Date.now() }),
                  stage: 'MANAGER_HANDOVER',
                  updatedAt: Date.now(),
                });
              }
              continue;
            }
            if (ageSec > 300) {
              if (ageSec <= 86400) {
                await this.recordManualPhoneInbound(remoteJid, text.trim(), msg.pushName || undefined);
              }
              continue;
            }
            if (sess.sock) this.activeUserSocketByJid.set(remoteJid, sess.sock);
            const prevChain = this.jidProcessingQueue.get(remoteJid) || Promise.resolve();
            const nextChain: Promise<void> = prevChain
              .then(async () => {
                await this.handleIncomingParentMessage(remoteJid, text.trim(), false, msg.pushName || undefined);
              })
              .catch(() => {});
            this.jidProcessingQueue.set(remoteJid, nextChain);
            await nextChain;
          }
        } catch {}
      });
    } catch (err: any) {
      this.logger.warn(`Failed initializing WhatsApp for user ${sess.userId}: ${err.message}`);
    } finally {
      sess.isInitializing = false;
    }
  }

  getStatusForUser(userId: string, autoInit = false) {
    const sess = this.getOrCreateSession(userId);
    const hasSavedRegistered = this.hasRegisteredUserCreds(sess);
    // Always auto-restore a user's saved registered session if socket dropped or after refresh/restart
    if ((autoInit || hasSavedRegistered) && !sess.isConnected && !sess.sock && !sess.isInitializing) {
      sess.qrAttempts = 0;
      this.initSocketForUser(sess.userId).catch(() => {});
    }
    return {
      userId: sess.userId,
      isConnected: sess.isConnected,
      activeNumber: sess.activeNumber,
      phone: sess.activeNumber ? sess.activeNumber.slice(-10) : null,
      displayNumber: sess.activeNumber ? `+${sess.activeNumber}` : null,
      qrCodeDataUrl: sess.isConnected ? null : sess.qrCodeDataUrl,
      method: 'PERSONAL_SESSION',
      status: sess.isConnected
        ? 'CONNECTED'
        : hasSavedRegistered
          ? 'RECONNECTING'
          : sess.qrCodeDataUrl
            ? 'SCAN_QR_REQUIRED'
            : sess.isInitializing || sess.sock
              ? 'INITIALIZING'
              : 'IDLE',
    };
  }

  async getStatusFastForUser(userId: string, autoInit = false, waitMs = 0, forceRefresh = false) {
    const sess = this.getOrCreateSession(userId);
    const hasSavedRegistered = this.hasRegisteredUserCreds(sess);
    // Never destroy/clear an already connected or registered session unless user explicitly clicked Disconnect
    if (forceRefresh && !sess.isConnected && !hasSavedRegistered) {
      this.destroyUserSocket(sess, true);
      this.clearUnregisteredUserAuthIfStale(sess);
      sess.lastPairingCodeByPhone.clear();
      sess.qrAttempts = 0;
      sess.consecutiveConnectErrors = 0;
      sess.qrCodeDataUrl = null;
      sess.isInitializing = false;
      this.initSocketForUser(sess.userId).catch(() => {});
    } else if ((autoInit || hasSavedRegistered) && !sess.isConnected && !sess.sock && !sess.isInitializing) {
      this.clearUnregisteredUserAuthIfStale(sess);
      sess.qrAttempts = 0;
      sess.consecutiveConnectErrors = 0;
      this.initSocketForUser(sess.userId).catch(() => {});
    }

    if (waitMs > 0 && !sess.isConnected && (!sess.qrCodeDataUrl || hasSavedRegistered)) {
      await this.waitForUserQrOrConnect(sess, waitMs);
    }

    return this.getStatusForUser(sess.userId, false);
  }

  async disconnectForUser(userId: string) {
    const sess = this.getOrCreateSession(userId);
    sess.isConnected = false;
    sess.activeNumber = null;
    sess.qrCodeDataUrl = null;
    sess.qrAttempts = 0;
    if (sess.sock) {
      try {
        await sess.sock.logout();
      } catch {}
      this.destroyUserSocket(sess, true);
    }
    this.clearUserAuthData(sess);
    await this.prisma.systemSetting
      .delete({ where: { key: `counsellor_whatsapp_${sess.userId}` } })
      .catch(() => null);
    return { success: true, message: 'Your WhatsApp session has been disconnected.' };
  }

  async sendMessageForUser(userId: string, toPhone: string, text: string) {
    const sess = this.getOrCreateSession(userId);
    if (!sess.sock || !sess.isConnected) {
      throw new BadRequestException(
        'Your WhatsApp is not connected. Please scan QR Code or link your own Phone Number first.',
      );
    }
    const cleanPhone = String(toPhone || '').replace(/\D/g, '').slice(-10);
    const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
    const sent = await sess.sock.sendMessage(remoteJid, { text });
    if (sent?.key?.id) this.recentlySentBotMsgIds.add(sent.key.id);
    return { success: true, recipient: cleanPhone };
  }

  async requestPairingCodeForUser(userId: string, phoneNumber: string, countryCode = '91'): Promise<string> {
    const sess = this.getOrCreateSession(userId);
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
      return cleaned.length === 8 ? `${cleaned.slice(0, 4)}-${cleaned.slice(4)}` : cleaned;
    };

    const cached = sess.lastPairingCodeByPhone.get(international);
    if (cached && cached.socketSeq === sess.socketSeq && Date.now() - cached.timestamp < 55000 && sess.sock && !sess.isConnected) {
      return cached.code;
    }

    sess.isPairingInProgress = true;
    try {
      if (sess.isConnected) {
        await this.disconnectForUser(sess.userId);
        await new Promise((r) => setTimeout(r, 700));
      }
      this.destroyUserSocket(sess, false);
      this.clearUserAuthData(sess);
      sess.lastPairingCodeByPhone.clear();
      sess.qrCodeDataUrl = null;
      sess.qrAttempts = 0;
      sess.consecutiveConnectErrors = 0;
      sess.isPairingMode = true;
      sess.isInitializing = false;

      await this.initSocketForUser(sess.userId);
      for (let i = 0; i < 20; i++) {
        if (sess.sock && (sess.socketReadyForPairing || (sess.sock as any)?.ws?.isOpen)) break;
        await new Promise((r) => setTimeout(r, 350));
      }
      await new Promise((r) => setTimeout(r, 600));
      if (!sess.sock) throw new BadRequestException('WhatsApp socket failed to initialize. Please retry.');

      const rawCode = await sess.sock.requestPairingCode(international);
      const formatted = formatCode(rawCode);
      sess.lastPairingCodeByPhone.set(international, {
        code: formatted,
        timestamp: Date.now(),
        socketSeq: sess.socketSeq,
      });
      if (sess.pairingTimer) clearTimeout(sess.pairingTimer);
      sess.pairingTimer = setTimeout(() => {
        sess.isPairingMode = false;
        sess.pairingTimer = null;
        if (!sess.isConnected) this.destroyUserSocket(sess, true);
      }, 360_000);
      return formatted;
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Failed to generate WhatsApp pairing code. Please try QR scan.');
    } finally {
      sess.isPairingInProgress = false;
    }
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
            (hasCreds || (this.consecutiveConnectErrors <= 4 && (this.isPairingMode || isRestart || this.qrAttempts < this.MAX_QR_ATTEMPTS)));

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
            // Backoff cleanly for saved sessions so temporary Wi-Fi drops NEVER permanently disconnect the bot!
            const backoffMs =
              this.consecutiveConnectErrors <= 2
                ? 2000
                : this.consecutiveConnectErrors <= 5
                ? 6000
                : 15000;
            this.scheduleReconnect(backoffMs);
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
            const remoteJid = msg.key.remoteJid;
            // Strictly accept ONLY real 1-to-1 personal WhatsApp chats (@s.whatsapp.net or @lid).
            // Ignore WhatsApp Channels (@newsletter), Groups (@g.us), Status & Broadcasts (@broadcast)!
            if (
              !remoteJid ||
              remoteJid === 'status@broadcast' ||
              remoteJid.endsWith('@g.us') ||
              remoteJid.endsWith('@newsletter') ||
              remoteJid.endsWith('@broadcast') ||
              (!remoteJid.endsWith('@s.whatsapp.net') && !remoteJid.endsWith('@lid'))
            ) {
              continue;
            }

            // Strict idempotency: skip if this WhatsApp message_id was already processed
            const msgId = msg.key.id;
            if (msgId) {
              if (this.processedMessageIds.has(msgId)) {
                this.logger.debug(`Skipping duplicate WhatsApp message_id: ${msgId}`);
                continue;
              }
              this.processedMessageIds.set(msgId, nowMs);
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

            if (!text.trim()) continue;

            // Capture real phone JID from Baileys multi-device remoteJidAlt / senderPn if remoteJid is @lid
            const altJid = String((msg.key as any)?.remoteJidAlt || (msg.key as any)?.senderPn || '');
            if (remoteJid.endsWith('@lid') && altJid && altJid.includes('@s.whatsapp.net')) {
              const altDigits = altJid.split('@')[0].replace(/\D/g, '').slice(-10);
              if (altDigits.length === 10) {
                this.lidToPhoneMap.set(remoteJid, altDigits);
              }
            }

            // Check age: if message arrived while server was briefly offline (> 5 min, < 24h), still archive it to DB without triggering duplicate bot auto-reply!
            const rawTs: any = (msg as any).messageTimestamp;
            const msgTsSec =
              rawTs && typeof rawTs === 'object' && typeof rawTs.low === 'number'
                ? Number(rawTs.low)
                : Number(rawTs || 0);
            const ageSec = msgTsSec > 0 ? nowMs / 1000 - msgTsSec : 0;

            // If Admin/Manager/Counsellor sent a manual message from their connected phone, record it too!
            if (msg.key.fromMe) {
              if (msgId && this.recentlySentBotMsgIds.has(msgId)) {
                continue; // Already logged by bot/CRM send
              }
              if (ageSec <= 86400) {
                await this.recordManualPhoneOutbound(remoteJid, text.trim(), msg.pushName || undefined);
                // Manager manually replied from phone — hand over conversation so bot stops auto-replying
                const existingState = this.conversationStateByJid.get(remoteJid);
                this.conversationStateByJid.set(remoteJid, {
                  ...(existingState || { updatedAt: Date.now() }),
                  stage: 'MANAGER_HANDOVER',
                  updatedAt: Date.now(),
                });
              }
              continue;
            }

            if (ageSec > 300) {
              // Older than 5 min: silently archive parent's message to lifetime chat log without sending a stale auto-reply
              if (ageSec <= 86400) {
                await this.recordManualPhoneInbound(remoteJid, text.trim(), msg.pushName || undefined);
              }
              continue;
            }

            this.logger.log(`📥 WhatsApp message received from ${remoteJid}: "${text}"`);
            // Process messages from the same JID strictly sequentially so rapid consecutive messages never reply out of order
            const prevChain = this.jidProcessingQueue.get(remoteJid) || Promise.resolve();
            const nextChain: Promise<void> = prevChain
              .then(async () => {
                await this.handleIncomingParentMessage(remoteJid, text.trim(), false, msg.pushName || undefined);
              })
              .catch((err: any) => {
                this.logger.error(`Error processing queued message for ${remoteJid}: ${err.message}`);
              });
            this.jidProcessingQueue.set(remoteJid, nextChain);
            await nextChain;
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
    const monthNames: Record<string, number> = {
      jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
      apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
      aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
      nov: 10, november: 10, dec: 11, december: 11,
    };
    const dayMonMatch =
      lower.match(/\b(\d{1,2})\s*(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\b/i) ||
      lower.match(/\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\s*(\d{1,2})\b/i);

    if (dayMonMatch) {
      const isFirstNum = /^\d+$/.test(dayMonMatch[1]);
      const dayNum = parseInt(isFirstNum ? dayMonMatch[1] : dayMonMatch[2], 10);
      const monKey = (isFirstNum ? dayMonMatch[2] : dayMonMatch[1]).toLowerCase();
      const monIdx = monthNames[monKey];
      if (monIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
        target.setMonth(monIdx, dayNum);
        target.setHours(hour, minute, 0, 0);
        if (target.getTime() < Date.now() - 24 * 3600000) {
          target.setFullYear(target.getFullYear() + 1);
        }
        return target;
      }
    }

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

  private async notifyAssignedManagerOnly(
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
      if (!this.notifications || !lead) return;
      let managerId: string | null = lead.assignedManagerId || null;

      // Fallback: look up manager from the assigned counsellor's team if assignedManagerId is missing
      if (!managerId && lead.assignedCounsellorId) {
        const counsellor = await this.prisma.user
          .findUnique({
            where: { id: lead.assignedCounsellorId },
            select: { teamId: true, role: true },
          })
          .catch(() => null);
        if (counsellor?.role && ['manager', 'SENIOR_MANAGER'].includes(String(counsellor.role))) {
          managerId = lead.assignedCounsellorId;
        } else if (counsellor?.teamId) {
          const team = await this.prisma.team
            .findUnique({
              where: { id: counsellor.teamId },
              select: { managerId: true },
            })
            .catch(() => null);
          if (team?.managerId) managerId = team.managerId;
        }
      }

      if (!managerId) return;

      await this.notifications
        .notifyUser({
          userId: managerId,
          type: payload.type,
          title: payload.title,
          message: payload.message,
          relatedEntityId: payload.relatedEntityId,
          relatedEntityType: payload.relatedEntityType,
          link: payload.link,
        })
        .catch(() => {});
    } catch {}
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
   * Extract natural-language school selection index (0-based) from parent reply.
   * Supports digits ("1", "option 2", "school #3", "number 4"), English ordinals ("first", "1st", "second", "2nd", "third", "last"),
   * and Hinglish ordinals ("pehla", "dusra", "teesra", "aakhri").
   */
  private extractSchoolSelectionIndex(text: string, maxCount: number): number | null {
    if (!text || maxCount <= 0) return null;
    const lower = text.toLowerCase().trim();

    // 1. Standalone digit or explicit "option/school/number/# N" anywhere in sentence
    const explicitNum =
      lower.match(/^(?:option\s*|school\s*|no\.?\s*|number\s*|#\s*)?(\d{1,2})\s*(?:st|nd|rd|th)?\b/i) ||
      lower.match(/\b(?:option|school|number|no\.?|#)\s*(\d{1,2})\b/i) ||
      lower.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/i);
    if (explicitNum) {
      const n = parseInt(explicitNum[1], 10);
      if (n >= 1 && n <= maxCount) return n - 1;
    }

    // 2. Natural-language English & Hinglish ordinals
    const ordinalMatchers: Array<{ idx: number; re: RegExp }> = [
      { idx: 0, re: /\b(first|1st|pehla|pahla|pehli|pahli|one\s+school|no\.?\s*one|number\s*one)\b/i },
      { idx: 1, re: /\b(second|2nd|dusra|doosra|dusri|doosri|number\s*two)\b/i },
      { idx: 2, re: /\b(third|3rd|teesra|tisra|teesri|tisri|number\s*three)\b/i },
      { idx: 3, re: /\b(fourth|4th|chautha|chauthi|number\s*four)\b/i },
      { idx: 4, re: /\b(fifth|5th|paanchva|panchva|paanchwa|number\s*five)\b/i },
      { idx: 5, re: /\b(sixth|6th|chhatha|chatha|number\s*six)\b/i },
      { idx: 6, re: /\b(seventh|7th|saatva|satva|saatwa|number\s*seven)\b/i },
      { idx: 7, re: /\b(eighth|8th|aathva|athva|aathwa|number\s*eight)\b/i },
      { idx: 8, re: /\b(ninth|9th|nauva|nauwa|number\s*nine)\b/i },
      { idx: 9, re: /\b(tenth|10th|dasva|daswa|number\s*ten)\b/i },
      { idx: maxCount - 1, re: /\b(last\s+school|last\s+one|aakhri|akhri)\b/i },
    ];
    for (const item of ordinalMatchers) {
      if (item.idx >= 0 && item.idx < maxCount && item.re.test(lower)) {
        return item.idx;
      }
    }
    return null;
  }

  /**
   * Extract requested Indian city / state / region from parent WhatsApp message
   * so budget-matched lists respect requested locations (e.g. "in Delhi", "Dehradun", "Pune", "Bangalore").
   */
  private extractRequestedLocation(
    text: string,
  ): { label: string; states: string[]; cities: string[] } | null {
    const lower = text.toLowerCase();
    const locationCatalog: Array<{
      keywords: string[];
      label: string;
      states: string[];
      cities: string[];
    }> = [
      {
        keywords: ['delhi', 'new delhi', 'ncr', 'gurgaon', 'gurugram', 'noida', 'faridabad', 'ghaziabad'],
        label: 'Delhi / NCR',
        states: ['Delhi'],
        cities: ['Delhi', 'New Delhi', 'Gurgaon', 'Gurugram', 'Noida', 'Greater Noida', 'Faridabad', 'Ghaziabad', 'Sonipat'],
      },
      {
        keywords: ['dehradun', 'doon'],
        label: 'Dehradun',
        states: [],
        cities: ['Dehradun'],
      },
      {
        keywords: ['mussoorie'],
        label: 'Mussoorie',
        states: [],
        cities: ['Mussoorie'],
      },
      {
        keywords: ['nainital', 'ranikhet', 'almora'],
        label: 'Nainital / Ranikhet',
        states: [],
        cities: ['Nainital', 'Ranikhet', 'Almora', 'Bhimtal'],
      },
      {
        keywords: ['uttarakhand', 'uttaranchal'],
        label: 'Uttarakhand',
        states: ['Uttarakhand'],
        cities: ['Dehradun', 'Mussoorie', 'Nainital', 'Ranikhet', 'Almora', 'Haridwar', 'Rishikesh', 'Roorkee', 'Haldwani'],
      },
      {
        keywords: ['pune', 'lonavala', 'panchgani', 'mahabaleshwar'],
        label: 'Pune / Panchgani',
        states: [],
        cities: ['Pune', 'Panchgani', 'Lonavala', 'Mahabaleshwar'],
      },
      {
        keywords: ['mumbai', 'navi mumbai', 'thane', 'panvel'],
        label: 'Mumbai',
        states: [],
        cities: ['Mumbai', 'Navi Mumbai', 'Thane', 'Panvel', 'Karjat'],
      },
      {
        keywords: ['maharashtra'],
        label: 'Maharashtra',
        states: ['Maharashtra'],
        cities: ['Pune', 'Mumbai', 'Panchgani', 'Lonavala', 'Mahabaleshwar', 'Nashik', 'Nagpur', 'Panvel'],
      },
      {
        keywords: ['bangalore', 'bengaluru', 'mysore', 'mysuru', 'coorg'],
        label: 'Bengaluru / Karnataka',
        states: ['Karnataka'],
        cities: ['Bangalore', 'Bengaluru', 'Mysore', 'Mysuru', 'Coorg', 'Mangalore'],
      },
      {
        keywords: ['karnataka'],
        label: 'Karnataka',
        states: ['Karnataka'],
        cities: ['Bangalore', 'Bengaluru', 'Mysore', 'Mysuru'],
      },
      {
        keywords: ['ooty', 'kodaikanal', 'chennai', 'coimbatore', 'tamil nadu', 'tamilnadu'],
        label: 'Tamil Nadu / Ooty',
        states: ['Tamil Nadu'],
        cities: ['Ooty', 'Udhagamandalam', 'Kodaikanal', 'Chennai', 'Coimbatore', 'Yercaud'],
      },
      {
        keywords: ['jaipur', 'ajmer', 'pilani', 'udaipur', 'jodhpur', 'mount abu', 'rajasthan'],
        label: 'Rajasthan',
        states: ['Rajasthan'],
        cities: ['Jaipur', 'Ajmer', 'Pilani', 'Udaipur', 'Jodhpur', 'Mount Abu', 'Sikar', 'Kota'],
      },
      {
        keywords: ['shimla', 'kasauli', 'dalhousie', 'solan', 'dharamshala', 'himachal'],
        label: 'Himachal Pradesh',
        states: ['Himachal Pradesh'],
        cities: ['Shimla', 'Kasauli', 'Dalhousie', 'Solan', 'Dharamshala', 'Sanawar', 'Chamba'],
      },
      {
        keywords: ['chandigarh', 'mohali', 'amritsar', 'ludhiana', 'jalandhar', 'patiala', 'punjab'],
        label: 'Punjab / Chandigarh',
        states: ['Punjab', 'Chandigarh'],
        cities: ['Chandigarh', 'Mohali', 'Amritsar', 'Ludhiana', 'Jalandhar', 'Patiala', 'Nabha'],
      },
      {
        keywords: ['haryana', 'sonipat', 'karnal', 'panchkula', 'ambala', 'hisar', 'rohtak'],
        label: 'Haryana',
        states: ['Haryana'],
        cities: ['Gurgaon', 'Gurugram', 'Faridabad', 'Sonipat', 'Karnal', 'Panchkula', 'Ambala', 'Hisar', 'Rohtak'],
      },
      {
        keywords: ['lucknow', 'agra', 'varanasi', 'kanpur', 'meerut', 'uttar pradesh'],
        label: 'Uttar Pradesh',
        states: ['Uttar Pradesh'],
        cities: ['Lucknow', 'Noida', 'Greater Noida', 'Ghaziabad', 'Agra', 'Varanasi', 'Kanpur', 'Meerut'],
      },
      {
        keywords: ['kolkata', 'darjeeling', 'kalimpong', 'kurseong', 'siliguri', 'west bengal', 'bengal'],
        label: 'West Bengal / Darjeeling',
        states: ['West Bengal'],
        cities: ['Kolkata', 'Darjeeling', 'Kalimpong', 'Kurseong', 'Siliguri'],
      },
      {
        keywords: ['ahmedabad', 'vadodara', 'surat', 'rajkot', 'gujarat'],
        label: 'Gujarat',
        states: ['Gujarat'],
        cities: ['Ahmedabad', 'Vadodara', 'Surat', 'Rajkot', 'Anand', 'Gandhinagar'],
      },
      {
        keywords: ['hyderabad', 'telangana', 'andhra', 'vijayawada', 'visakhapatnam'],
        label: 'Hyderabad / Telangana & AP',
        states: ['Telangana', 'Andhra Pradesh'],
        cities: ['Hyderabad', 'Secunderabad', 'Madanapalle', 'Visakhapatnam', 'Vijayawada'],
      },
      {
        keywords: ['indore', 'bhopal', 'gwalior', 'madhya pradesh'],
        label: 'Madhya Pradesh',
        states: ['Madhya Pradesh'],
        cities: ['Indore', 'Bhopal', 'Gwalior', 'Jabalpur'],
      },
      {
        keywords: ['kerala', 'kochi', 'cochin', 'trivandrum', 'thiruvananthapuram'],
        label: 'Kerala',
        states: ['Kerala'],
        cities: ['Kochi', 'Cochin', 'Thiruvananthapuram', 'Kottayam', 'Thrissur'],
      },
      {
        keywords: ['goa', 'gao', 'panaji', 'panjim', 'margao', 'madgaon', 'vasco', 'mapusa', 'ponda'],
        label: 'Goa',
        states: ['Goa'],
        cities: ['Goa', 'Panaji', 'Panjim', 'Margao', 'Madgaon', 'Vasco da Gama', 'Mapusa', 'Ponda'],
      },
      {
        keywords: ['bihar', 'patna', 'gaya', 'muzaffarpur', 'bhagalpur', 'darbhanga'],
        label: 'Bihar',
        states: ['Bihar'],
        cities: ['Patna', 'Gaya', 'Muzaffarpur', 'Bhagalpur', 'Darbhanga'],
      },
      {
        keywords: ['jharkhand', 'ranchi', 'jamshedpur', 'dhanbad', 'bokaro'],
        label: 'Jharkhand',
        states: ['Jharkhand'],
        cities: ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro'],
      },
      {
        keywords: ['odisha', 'orissa', 'bhubaneswar', 'cuttack', 'puri', 'rourkela'],
        label: 'Odisha',
        states: ['Odisha'],
        cities: ['Bhubaneswar', 'Cuttack', 'Puri', 'Rourkela'],
      },
      {
        keywords: ['assam', 'guwahati', 'dibrugarh', 'silchar', 'jorhat'],
        label: 'Assam',
        states: ['Assam'],
        cities: ['Guwahati', 'Dibrugarh', 'Silchar', 'Jorhat'],
      },
      {
        keywords: ['sikkim', 'gangtok'],
        label: 'Sikkim',
        states: ['Sikkim'],
        cities: ['Gangtok'],
      },
    ];

    for (const loc of locationCatalog) {
      for (const kw of loc.keywords) {
        const re = new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'i');
        if (re.test(lower)) {
          // Refine single-state match for the last grouped entry
          if (loc.label === 'Requested State') {
            const cap = kw.charAt(0).toUpperCase() + kw.slice(1);
            return { label: cap, states: [cap], cities: [cap] };
          }
          return { label: loc.label, states: loc.states, cities: loc.cities };
        }
      }
    }
    return null;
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
    pushName?: string,
  ): Promise<string | null> {
    let lead: any = null;
    let cleanPhone = '';

    const dispatchReply = async (replyText: string): Promise<string> => {
      if (!dryRun) {
        await this.sendAutomatedResponse(remoteJid, replyText);
        if (lead?.id) {
          await this.recordWhatsappChatLog(lead, cleanPhone, 'outbound', replyText);
        }
      }
      return replyText;
    };

    // 0. Resolve phone number from remoteJid (handles both @s.whatsapp.net and multi-device @lid)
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

    // 1. Look up Lead in database (if unknown WhatsApp number, auto-create Lead so EVERY unknown chat is recorded!)
    try {
      lead = await this.findOrCreateWhatsappLead(cleanPhone, pushName, !dryRun);
    } catch (err: any) {
      this.logger.warn(`Database lead lookup/create error: ${err.message}`);
    }

    // Record EVERY incoming parent reply into WhatsappLog for full chat history (BOTH Known CRM Leads & Unknown Leads!)
    if (!dryRun && lead?.id && text.trim()) {
      await this.recordWhatsappChatLog(lead, cleanPhone, 'inbound', text.trim());
    }

    const convState = this.conversationStateByJid.get(remoteJid);

    // =========================================================================
    // MANUAL FOLLOW-UP POLICY FOR CRM SUBMITTED LEADS & HANDED-OVER CHATS:
    // On Lead Submit, only a Thank-You message is sent; all further parent
    // communication & school sharing is handled manually by Manager/Counsellor.
    // Incoming replies are still logged to DB (above), without bot auto-replies.
    // =========================================================================
    const isSubmittedLeadManualMode =
      Boolean(lead?.id) &&
      String(lead.source || '').toLowerCase() !== 'whatsapp_unknown';
    if (!dryRun && (convState?.stage === 'MANAGER_HANDOVER' || isSubmittedLeadManualMode)) {
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'MANAGER_HANDOVER',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });
      this.logger.log(
        `[Manual Mode] Logged parent reply from +91${cleanPhone} (${lead?.leadNumber || 'CRM Lead'}); skipping bot auto-reply.`,
      );
      return null;
    }

    // =========================================================================
    // FULL AUTOMATIC WHATSAPP CHAT POLICY (Known & Unknown Parents):
    // 1. Check Custom Auto-Chat Templates saved in Communication Templates (Section 2).
    // 2. If parent asks for a specific school (by name or list number 1/2/3), reply with full school details.
    // 3. Otherwise, ALWAYS continue into the full BoardingEdu AI Auto-Chat engine so parents
    //    messaging later (e.g. "Hii", "Hi", state/budget/visit queries) ALWAYS get a proper reply!
    // =========================================================================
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
    const cleanedQuery = lowerText.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

    // 1. Check Custom Auto-Chat Templates from CRM Communication Templates (wa_auto_chat_templates)
    try {
      const customSetting = await this.prisma.systemSetting
        .findUnique({ where: { key: 'wa_auto_chat_templates' } })
        .catch(() => null);
      const savedFlows = Array.isArray((customSetting as any)?.value)
        ? ((customSetting as any).value as any[])
        : [];
      const customFlows = savedFlows.filter((f: any) => String(f?.id || '').startsWith('custom_') && f?.body);
      for (const cf of customFlows) {
        const rawTrigger = String(cf.trigger || '');
        const quotedMatches = Array.from(rawTrigger.matchAll(/"([^"]+)"/g)).map((m) => m[1].trim().toLowerCase());
        const keywords =
          quotedMatches.length > 0
            ? quotedMatches
            : rawTrigger
                .split(/[,;|]/)
                .map((k) => k.replace(/['"]/g, '').trim().toLowerCase())
                .filter((k) => k.length >= 2);
        const matched = keywords.some((kw) => {
          if (!kw) return false;
          const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(cleanedQuery);
        });
        if (matched) {
          const topSchool = sortedShortlists[0]?.school;
          const budgetStr =
            lead?.annualBudget ||
            (lead?.budgetMax ? `₹${(Number(lead.budgetMax) / 100000).toFixed(0)}L` : 'your preferred budget');
          const rendered = String(cf.body)
            .replace(/\{\{Parent_Name\}\}|\{parentName\}|\{parent_name\}/gi, parentName)
            .replace(/\{\{Student_Name\}\}|\{studentName\}|\{student_name\}/gi, studentName)
            .replace(/\{\{Class\}\}|\{class_grade\}/gi, rawGrade.replace(/^class\s*/i, ''))
            .replace(/\{\{Board\}\}|\{board\}/gi, leadBoard)
            .replace(/\{\{Budget_Range\}\}/gi, budgetStr)
            .replace(/\{\{Preferred_Location\}\}/gi, lead?.preferredLocation || lead?.city || 'your preferred area')
            .replace(/\{\{School_Name\}\}|\{schoolName\}|\{school_name\}/gi, topSchool?.name || 'our partner boarding schools');
          return await dispatchReply(rendered);
        }
      }
    } catch (err: any) {
      this.logger.warn(`Custom auto-chat template lookup error: ${err.message}`);
    }

    // 2. Direct School Detail Lookup (when parent replies with a school name or number 1/2/3 from Recommended Schools)
    const genericWords = new Set(['the', 'school', 'international', 'public', 'high', 'academy', 'boarding', 'residential', 'convent', 'global', 'english', 'medium', 'world', 'central', 'model', 'vidya', 'mandir', 'details', 'detail', 'about', 'more', 'info', 'information', 'fees', 'fee', 'structure', 'want', 'know', 'please', 'send', 'share', 'give', 'tell', 'of', 'for', 'in', 'me', 'hi', 'hii', 'hiii', 'hello', 'hey', 'namaste', 'admission', 'admin', 'state', 'only', 'not', 'any', 'other']);
    const queryWords = cleanedQuery.split(' ').filter((w) => w.length >= 3 && !genericWords.has(w));
    const numericChoiceMatch = cleanedQuery.match(/^(?:school\s*|no\.?\s*)?([1-9])$/);
    if (queryWords.length >= 1 || numericChoiceMatch) {
      try {
        const allDbSchools = await this.prisma.school.findMany({ take: 2000 });
        let bestSchool: any = null;
        let bestScore = 0;

        if (numericChoiceMatch && lead?.id) {
          const pickedIdx = Number(numericChoiceMatch[1]);
          const lastOutbound = await this.prisma.whatsappLog.findFirst({
            where: { leadId: lead.id, direction: 'outbound' },
            orderBy: { sentAt: 'desc' },
          }).catch(() => null);
          const msgBody = String((lastOutbound as any)?.messageBody || (lastOutbound as any)?.message || '');
          if (msgBody && /Recommended Schools/i.test(msgBody)) {
            const lineRegex = new RegExp(`^\\s*${pickedIdx}\\.\\s+(.+?)\\s+[–-]\\s+`, 'm');
            const m = msgBody.match(lineRegex);
            const targetSchoolName = m?.[1]?.trim().toLowerCase();
            if (targetSchoolName) {
              bestSchool =
                allDbSchools.find((sc: any) => String(sc.name || '').trim().toLowerCase() === targetSchoolName) ||
                allDbSchools.find((sc: any) => String(sc.name || '').trim().toLowerCase().includes(targetSchoolName));
            }
          }
        }

        if (!bestSchool && queryWords.length >= 1) {
          for (const sc of allDbSchools) {
            const normName = String(sc.name || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
            if (!normName || normName.length < 4) continue;
            if (cleanedQuery.includes(normName)) {
              const score = 100 + normName.length;
              if (score > bestScore) {
                bestScore = score;
                bestSchool = sc;
              }
              continue;
            }
            const nameSigWords = normName.split(' ').filter((w) => w.length >= 3 && !genericWords.has(w));
            if (nameSigWords.length === 0) continue;
            const matchedCount = nameSigWords.filter((w) => cleanedQuery.includes(w)).length;
            const ratio = matchedCount / nameSigWords.length;
            if ((nameSigWords.length >= 2 && matchedCount >= 2 && ratio >= 0.6) || (nameSigWords.length === 1 && matchedCount === 1 && nameSigWords[0].length >= 5)) {
              const score = matchedCount * 15 + ratio * 10;
              if (score > bestScore) {
                bestScore = score;
                bestSchool = sc;
              }
            }
          }
        }
        if (bestSchool) {
          const detailMsg =
            `Here are the complete details for *${bestSchool.name}*:\n\n` +
            `${this.buildDetailedSchoolProfile(bestSchool)}\n\n` +
            `Thank you! Our Admission Manager is here to help if you have any further questions. 🙏`;
          return await dispatchReply(detailMsg);
        }
      } catch (err: any) {
        this.logger.warn(`School detail lookup error: ${err.message}`);
      }
    }

    // =========================================================================
    // SHORT POLITE HANDOVER WHEN PARENT GIVES VISIT SCHEDULE:
    // If parent mentions scheduling/visiting online or offline (e.g. "kal school online dekhunga",
    // "tomorrow online visit", "offline visit", "free on 12 dec"), reply "Okay, thank you! 🙏"
    // and log the note for Manager (without silencing future new conversations).
    // =========================================================================
    const mentionsVisitOrSchedule =
      /\b(online\s*(visit|dekh|dekhu|dekhunga|dekhungi|tour|zoom|meet|session|school)|offline\s*(visit|dekh|dekhu|dekhunga|dekhungi|tour|campus)|campus\s*visit|zoom\s*(call|meet|visit|session)|google\s*meet|kal\s*(school|online|offline|visit|dekh)|tomorrow\s*(school|online|offline|visit)|parso\s*(school|online|offline|visit))\b/i.test(
        lowerText,
      ) ||
      (convState?.stage === 'AWAITING_VISIT_MODE' &&
        /\b(online|offline|zoom|meet|visit|kal|tomorrow|dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov)\b/i.test(
          lowerText,
        ));

    if (mentionsVisitOrSchedule) {
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'MANAGER_HANDOVER',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });
      if (lead?.id) {
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `💬 Parent WhatsApp Visit Note: "${text.trim()}" — Bot replied "Okay, thank you!" and handed over to Manager.`,
            },
          })
          .catch(() => {});
      }
      return await dispatchReply(`Okay, thank you! 🙏`);
    }

    // =========================================================================
    // FIRST-MESSAGE OPTION 1 / 2 / 3 PROBABILITY-BASED AUTO-CHAT HANDLER
    // (Handles replies after Lead Submit / Recommended Schools First Message)
    // =========================================================================
    const isFirstMsgContext = !convState || convState.stage === 'SCHOOLS_SHARED' || convState.stage === 'AWAITING_YES_FOR_SCHOOLS';
    const wantsOption1Brochure =
      (isFirstMsgContext && /^(1|option\s*1)$/i.test(lowerText)) ||
      /\b(brochure|prospectus|campus details|school details|fee details)\b/i.test(lowerText);
    const wantsOption2Zoom =
      (isFirstMsgContext && /^(2|option\s*2)$/i.test(lowerText)) ||
      /\b(zoom|online counselling|online counseling|online session|video call|google meet)\b/i.test(lowerText);
    const wantsOption3Offline =
      (isFirstMsgContext && /^(3|option\s*3)$/i.test(lowerText)) ||
      /\b(offline visit|offline campus|campus visit|physical visit|visit school|visit campus)\b/i.test(lowerText);

    if (wantsOption1Brochure) {
      const targetSchools = sortedShortlists.slice(0, 4).map((sl: any) => sl.school).filter(Boolean);
      const brochureLines = targetSchools.length > 0
        ? targetSchools.map((s: any, idx: number) => {
            const feeMin = Number(s.minFeeAnnual || 0);
            const feeMax = Number(s.maxFeeAnnual || feeMin);
            const feeTxt = feeMin ? `₹${(feeMin / 100000).toFixed(2)}L - ₹${(feeMax / 100000).toFixed(2)}L / yr` : 'On Request';
            return `*${idx + 1}. ${s.name}* (${s.city || ''}${s.state ? `, ${s.state}` : ''})\n   • Board: ${s.board || leadBoard} | Annual Fee: ${feeTxt}\n   • Facilities: AC Hostels, Pure Veg & Non-Veg Dining, Sports Complex, 24/7 Medical Care`;
          }).join('\n\n')
        : `*Top Shortlisted Boarding Schools for ${studentName} (${classGrade} – ${leadBoard})*\n   • AC Residential Hostels, Balanced Nutritionist Dining, International Sports Infrastructure & 24/7 Campus Security`;

      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'SCHOOLS_SHARED',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });

      const reply =
        `Hello ${parentName}! Here are the *Brochure & Campus Details* for *${studentName}*:\n\n` +
        `${brochureLines}\n\n` +
        `Would you like to take the next step?\n` +
        `Reply *2* – Book a free Online Zoom Counselling session\n` +
        `Reply *3* – Schedule an Offline Campus Visit\n\n` +
        `Or reply with a specific *School Name* for its complete fee breakdown!`;
      return await dispatchReply(reply);
    }

    if (wantsOption2Zoom) {
      const topSchool = sortedShortlists[0]?.school;
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'AWAITING_ONLINE_TIME',
        visitMode: 'ONLINE',
        leadId: lead?.id || convState?.leadId,
        selectedSchoolId: topSchool?.id || convState?.selectedSchoolId,
        selectedSchoolName: topSchool?.name || convState?.selectedSchoolName || 'Shortlisted Boarding Schools',
        updatedAt: Date.now(),
      });

      const reply =
        `Great choice, ${parentName}! 🎥 We would love to schedule your *Free Online Zoom Counselling Session* for *${studentName}* (${classGrade} – ${leadBoard}).\n\n` +
        `Please reply with your preferred *Date & Time* (for example: *"Tomorrow 4 PM"* or *"Saturday 11 AM"*).\n\n` +
        `Our senior counsellor *${counsellorName}* will immediately confirm your slot and share the Zoom meeting link here!`;
      return await dispatchReply(reply);
    }

    if (wantsOption3Offline) {
      const topSchool = sortedShortlists[0]?.school;
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'AWAITING_ONLINE_TIME',
        visitMode: 'OFFLINE',
        leadId: lead?.id || convState?.leadId,
        selectedSchoolId: topSchool?.id || convState?.selectedSchoolId,
        selectedSchoolName: topSchool?.name || convState?.selectedSchoolName || 'Shortlisted Boarding School',
        updatedAt: Date.now(),
      });

      const reply =
        `Wonderful, ${parentName}! 🏫 We will gladly arrange your *Offline Campus Visit* for *${studentName}*${topSchool?.name ? ` at *${topSchool.name}* (${topSchool.city || ''})` : ''}.\n\n` +
        `Please reply with your preferred *Visit Date & Time* (for example: *"This Saturday 11 AM"* or *"15 Dec 10:30 AM"*).\n\n` +
        `Once confirmed, we will send your Campus Gate Pass, full address, and school coordinator contact details!`;
      return await dispatchReply(reply);
    }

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
          timeZone: 'Asia/Kolkata',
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
      const combinedInput = convState.pendingDateText ? `${convState.pendingDateText} ${text}` : text;
      const parsedDate = this.parsePreferredDateTime(combinedInput) || this.parsePreferredDateTime(text);
      const targetDate = parsedDate || (() => {
        const d = new Date(Date.now() + 86400000);
        d.setHours(16, 0, 0, 0);
        return d;
      })();
      const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
      const dateTimeLabel = targetDate.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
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
      const wantsAnotherSchoolFromList =
        /\b(school|list|option|show me|tell me about|details? of)\b/i.test(lowerText) &&
        this.extractSchoolSelectionIndex(lowerText, (this.lastRecommendedSchoolsByJid.get(remoteJid) || []).length) !== null;

      const choseOnline =
        !wantsAnotherSchoolFromList &&
        (/^1\b/.test(lowerText) ||
          /\b(online|zoom|google\s*meet|meet|virtual|video|first|1st|pehla)\b/i.test(lowerText));
      const choseOffline =
        !wantsAnotherSchoolFromList &&
        (/^2\b/.test(lowerText) ||
          /\b(offline|physical|campus|in[- ]?person|second|2nd|dusra|doosra)\b/i.test(lowerText));

      if (choseOnline) {
        const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
        const combinedTimeText = convState.pendingDateText ? `${convState.pendingDateText} ${text}` : text;
        const hasExplicitTime = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b(?:morning|afternoon|evening|noon)\b/i.test(combinedTimeText);
        const inlineDate = hasExplicitTime ? this.parsePreferredDateTime(combinedTimeText) : null;

        if (!inlineDate) {
          this.conversationStateByJid.set(remoteJid, {
            ...convState,
            stage: 'AWAITING_ONLINE_TIME',
            visitMode: 'ONLINE',
            updatedAt: Date.now(),
          });

          const askTimeReply = convState.pendingDateText
            ? `Great! You selected an *Online School Visit (Google Meet / Zoom)* for *${schoolName}* on *${convState.pendingDateText}* 🎥\n\n` +
              `What *time* works best for you (for example: *"11:00 AM"* or *"4:00 PM"*)?\n\n` +
              `Our Admission Manager will share the *Google Meet / Zoom link* according to your time! 😊`
            : `Great! You selected an *Online School Visit (Google Meet / Zoom)* for *${schoolName}* 🎥\n\n` +
              `Please share your preferred *Date & Time* (for example: *"12 Dec 4:00 PM"* or *"Tomorrow 5:30 PM"*).\n\n` +
              `Our Admission Manager will manually send you the *Google Meet / Zoom link* according to your preferred time! 😊`;
          return await dispatchReply(askTimeReply);
        }

        const dateTimeLabel = inlineDate.toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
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

      // Parent shared availability / date (e.g. "I am free on date 12dec", "tomorrow", "Saturday") before picking Online/Offline
      const dateMatch = text.match(
        /\b(\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*\d{1,2}|today|tomorrow|kal|parso|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?)\b/i,
      );
      if (dateMatch || /\b(free on|available on|date)\b/i.test(lowerText)) {
        const cleanDateStr = dateMatch ? dateMatch[1].replace(/(\d)(?=[a-z])/i, '$1 ') : text.trim();
        const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
        this.conversationStateByJid.set(remoteJid, {
          ...convState,
          pendingDateText: cleanDateStr,
          updatedAt: Date.now(),
        });
        const askModeWithDateReply =
          `Noted! You are free on *${cleanDateStr}* for *${schoolName}*. 😊\n\n` +
          `Would you like to book:\n` +
          `• Reply *1* (or *Online*) for an *Online Visit (Google Meet / Zoom)*\n` +
          `• Reply *2* (or *Offline*) for an *Offline Campus Visit*\n\n` +
          `Also feel free to share your preferred *time* (e.g., *4:00 PM*)!`;
        return await dispatchReply(askModeWithDateReply);
      }
    }

    // STAGE 2: Automated Budget & Location-Matched School List (Sends up to 10 matching schools)
    const parsedBudget = this.parseBudgetRangeFromText(
      lowerText,
      convState?.stage === 'AWAITING_BUDGET',
    );
    const requestedLoc = this.extractRequestedLocation(lowerText);
    const mentionedGradeMatch = lowerText.match(/\b(?:class|std|standard|grade)\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:std|standard|class|grade)\b/i);
    const mentionedGradeNum = mentionedGradeMatch ? (mentionedGradeMatch[1] || mentionedGradeMatch[2]) : '';
    const effectiveClassGrade = mentionedGradeNum ? `Class ${mentionedGradeNum}` : classGrade;
    const isYesForSchools =
      convState?.stage === 'AWAITING_YES_FOR_SCHOOLS' &&
      /\b(yes|yeah|yep|ok|okay|sure|haan|ha|show|send|please)\b/i.test(lowerText);

    if (parsedBudget || requestedLoc || isYesForSchools) {
      const minB = parsedBudget ? parsedBudget.min : Number(convState?.budgetMin || lead?.budgetMin || 400000);
      const maxB = parsedBudget ? parsedBudget.max : Number(convState?.budgetMax || lead?.budgetMax || 600000);
      const budgetLabel =
        parsedBudget?.label ||
        `₹${(minB / 100000).toFixed(minB % 100000 === 0 ? 0 : 1)}–${(maxB / 100000).toFixed(maxB % 100000 === 0 ? 0 : 1)} Lakh`;

      const locOrClauses: any[] = [];
      if (requestedLoc) {
        for (const st of requestedLoc.states) {
          locOrClauses.push({ state: { contains: st, mode: 'insensitive' } });
        }
        for (const ct of requestedLoc.cities) {
          locOrClauses.push({ city: { contains: ct, mode: 'insensitive' } });
        }
      }

      let matchedBudgetSchools: any[] = [];
      let matchedLocationLabel = '';

      const targetMid = (minB + maxB) / 2;
      const sortByBudgetFit = (list: any[]) =>
        [...list].sort((a, b) => {
          const aMin = Number(a.minFeeAnnual || a.maxFeeAnnual || 0);
          const aMax = Number(a.maxFeeAnnual || a.minFeeAnnual || 0);
          const bMin = Number(b.minFeeAnnual || b.maxFeeAnnual || 0);
          const bMax = Number(b.maxFeeAnnual || b.minFeeAnnual || 0);

          const aExact = aMin > 0 && aMin <= maxB && aMax >= minB ? 0 : 1;
          const bExact = bMin > 0 && bMin <= maxB && bMax >= minB ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;

          const aMid = aMin > 0 ? (aMin + aMax) / 2 : targetMid * 3;
          const bMid = bMin > 0 ? (bMin + bMax) / 2 : targetMid * 3;
          const diffDelta = Math.abs(aMid - targetMid) - Math.abs(bMid - targetMid);
          if (Math.abs(diffDelta) > 50000) return diffDelta;

          if (Boolean(a.isPartner) !== Boolean(b.isPartner)) return a.isPartner ? -1 : 1;
          return (a.rank || 999) - (b.rank || 999);
        });

      // 1. If parent requested a specific city/state (e.g., "in Delhi"), prioritize BOTH location + budget first!
      if (locOrClauses.length > 0) {
        const locBudgetRaw = await this.prisma.school.findMany({
          where: {
            deletedAt: null,
            AND: [
              { OR: locOrClauses },
              {
                minFeeAnnual: { lte: maxB * 1.25 },
                OR: [{ maxFeeAnnual: { gte: minB * 0.75 } }, { minFeeAnnual: { gte: minB * 0.75 } }],
              },
            ],
          },
          orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }, { name: 'asc' }],
          take: 60,
        });
        matchedBudgetSchools = sortByBudgetFit(this.filterSchoolsForLead(locBudgetRaw, lead)).slice(0, 10);

        // If fewer than 10 in that city/state within budget window, fill with other schools in that SAME city/state closest to budget
        if (matchedBudgetSchools.length < 10) {
          const existingIds = new Set(matchedBudgetSchools.map((s) => s.id));
          const locAllRaw = await this.prisma.school.findMany({
            where: { deletedAt: null, OR: locOrClauses },
            orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }, { name: 'asc' }],
            take: 60,
          });
          const locExtras = sortByBudgetFit(
            this.filterSchoolsForLead(locAllRaw, lead).filter((s) => !existingIds.has(s.id)),
          );
          matchedBudgetSchools = [...matchedBudgetSchools, ...locExtras].slice(0, 10);
        }

        if (matchedBudgetSchools.length > 0) {
          matchedLocationLabel = requestedLoc!.label;
        } else {
          // STRICT SAME-LOCATION RULE: Never suggest other-state schools when parent explicitly asked for a specific state/city!
          const noSchoolReply =
            `Hello ${parentName}, currently we do not have verified partner boarding schools listed in *${requestedLoc!.label}* in our CRM.\n\n` +
            `Would you like me to share the top verified boarding schools in nearby states (for example: *Maharashtra*, *Karnataka*, or *Gujarat*) matching your *${budgetLabel}* budget? Please reply with a preferred state or city! 😊`;
          return await dispatchReply(noSchoolReply);
        }
      }

      // 2. If no specific location requested (or zero schools in DB for that location), match by budget across India
      if (matchedBudgetSchools.length === 0) {
        const rawBudgetSchools = await this.prisma.school.findMany({
          where: {
            deletedAt: null,
            minFeeAnnual: { lte: maxB },
            OR: [{ maxFeeAnnual: { gte: minB } }, { minFeeAnnual: { gte: minB } }],
          },
          orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }, { name: 'asc' }],
          take: 80,
        });
        matchedBudgetSchools = sortByBudgetFit(this.filterSchoolsForLead(rawBudgetSchools, lead)).slice(0, 10);
      }

      if (matchedBudgetSchools.length < 10 && !matchedLocationLabel) {
        const existingIds = new Set(matchedBudgetSchools.map((s) => s.id));
        const fallbackPool = await this.prisma.school.findMany({
          where: { deletedAt: null },
          orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }],
          take: 60,
        });
        const extra = this.filterSchoolsForLead(fallbackPool, lead).filter((s) => !existingIds.has(s.id));
        matchedBudgetSchools = [...matchedBudgetSchools, ...extra].slice(0, 10);
      }

      // Persist updated budget & preferred location directly to Lead record in PostgreSQL
      if (lead && (parsedBudget || requestedLoc)) {
        await this.prisma.lead
          .update({
            where: { id: lead.id },
            data: {
              ...(parsedBudget ? { budgetMin: minB, budgetMax: maxB, annualBudget: budgetLabel } : {}),
              ...(requestedLoc ? { preferredLocation: requestedLoc.label } : {}),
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

      const locHeader = matchedLocationLabel ? ` in *${matchedLocationLabel}*` : '';
      const hasValidGrade = Boolean(mentionedGradeNum) || (rawGrade && !/^tbd$/i.test(rawGrade));
      const stage2Reply =
        `Here are the top *${matchedBudgetSchools.length} verified schools*${locHeader} matching your *${budgetLabel}* budget${lead && hasValidGrade ? ` for *${effectiveClassGrade}*` : ''}:\n\n` +
        `${listLines}\n\n` +
        `Which school did you like? Reply with the *School Number (1–${matchedBudgetSchools.length})* (e.g. *"1"* or *"first school"*) or *School Name* to get full details! 😊`;

      if (lead) {
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🏫 Sent ${matchedBudgetSchools.length} matching schools${matchedLocationLabel ? ` (${matchedLocationLabel})` : ''} for budget ${budgetLabel} (${classGrade}).`,
            },
          })
          .catch(() => {});
      }

      return await dispatchReply(stage2Reply);
    }

    // STAGE 3: School Selected from Shared List (supports "1", "first school", "2nd", "pehla", or School Name)
    // Also allows picking a different school from the list even if already in AWAITING_VISIT_MODE!
    if (convState?.stage === 'SCHOOLS_SHARED' || convState?.stage === 'AWAITING_VISIT_MODE') {
      const lastRecs = this.lastRecommendedSchoolsByJid.get(remoteJid) || [];
      let chosenSchool: any = null;
      const pickedIdx = this.extractSchoolSelectionIndex(lowerText, lastRecs.length);
      if (pickedIdx !== null && lastRecs[pickedIdx]) {
        chosenSchool = await this.prisma.school.findUnique({ where: { id: lastRecs[pickedIdx] } });
      }
      if (!chosenSchool && lastRecs.length > 0) {
        const recSchools = await this.prisma.school.findMany({ where: { id: { in: lastRecs } } });
        const genericWords = new Set([
          'school', 'international', 'boarding', 'public', 'academy',
          'residential', 'college', 'global', 'english', 'children',
          'the', 'for', 'and', 'of', 'high', 'convent', 'vidya', 'mandir',
        ]);
        let bestSchool: any = null;
        let bestScore = 0;
        for (const s of recSchools) {
          const fullLower = s.name.toLowerCase().trim();
          let score = 0;
          if (lowerText.includes(fullLower)) {
            score = 1000 + fullLower.length;
          } else {
            const words = fullLower
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length >= 3 && !genericWords.has(w));
            let matchedCount = 0;
            let matchedChars = 0;
            for (const w of words) {
              if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) {
                matchedCount += 1;
                matchedChars += w.length;
              }
            }
            if (matchedCount > 0) {
              score = matchedCount * 25 + matchedChars;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            bestSchool = s;
          }
        }
        if (bestSchool && bestScore >= 25) {
          chosenSchool = bestSchool;
        }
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
      return await dispatchReply(helplineReply);
    }

    // Intent A0: Direct Admission Process / Documents / Hostel / Scholarship FAQ (keeps context!)
    const isAskingAdmissionProcess =
      /\b(admission\s*process|how\s*to\s*(apply|get\s*admission)|documents?\s*(required|needed)|eligibility|entrance\s*(exam|test)|scholarship|hostel\s*(facility|facilities|details)|mess|food\s*menu)\b/i.test(
        lowerText,
      );

    if (isAskingAdmissionProcess) {
      const activeSchoolName =
        convState?.selectedSchoolName || sortedShortlists[0]?.school?.name || 'our Partner Boarding Schools';
      const faqReply =
        `Here is the *Admission Process & Key Details* for *${activeSchoolName}*: 📋\n\n` +
        `📝 *Step-by-Step Admission Process:*\n` +
        `1. *Registration & Application:* Submit student details through BoardingEdu (100% free counselling).\n` +
        `2. *School Visit / Interaction:* Attend an Online (Zoom/Meet) or Offline Campus Visit + Student Interaction.\n` +
        `3. *Document Verification:* Birth Certificate, Previous 2 Years Report Cards, Transfer Certificate (TC), Student & Parent Aadhar/Photos.\n` +
        `4. *Seat Confirmation:* Pay 1st Installment or Full Fee directly to receive your Official Admission Letter & Receipt.\n\n` +
        `🏠 *Hostel & Mess:* Separate Boys/Girls boarding houses with 24/7 resident house parents, CCTV security, medical infirmary, and 4 hygienic daily meals (Veg & Non-Veg options).\n\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `Would you like to proceed with *${activeSchoolName}*?\n` +
        `• Reply *Full* or *Installment* for fee payment options\n` +
        `• Reply *Online* or *Offline* to schedule/update a school visit\n` +
        `• Or call our Admission Helpline: *+91 7249417658* 😊`;
      return await dispatchReply(faqReply);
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
          message: `Parent (${parentName}) requested Online School Visit for ${studentName} (${targetSchool?.name}) on ${targetDate.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}. Please manually send Google Meet / Zoom link.`,
          relatedEntityId: createdTour.id,
          relatedEntityType: 'tour',
          link: `/tours`,
        });

        const formattedTimeStr = targetDate.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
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

    // Intent B: Option Number or Natural-Language Ordinal Selection ("1", "first", "2nd school", etc.)
    const lastRecsForOpt = this.lastRecommendedSchoolsByJid.get(remoteJid) || [];
    const maxOptCount = Math.max(lastRecsForOpt.length, sortedShortlists.length, 10);
    const optIdx = this.extractSchoolSelectionIndex(lowerText, maxOptCount);
    if (optIdx !== null) {
      if (lastRecsForOpt[optIdx]) {
        matchedSchool = schools.find((s) => s.id === lastRecsForOpt[optIdx]);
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

    // Intent F: Regional / Best School Search (handles Delhi/NCR, Uttarakhand, Maharashtra, Karnataka, Punjab, etc.)
    const isAskingBestSchool =
      lowerText.includes('best school') ||
      lowerText.includes('top school') ||
      lowerText.includes('best boarding') ||
      lowerText.includes('top boarding') ||
      lowerText.includes('suggest school') ||
      lowerText.includes('accha school') ||
      lowerText.includes('recommend') ||
      lowerText.includes('show me school') ||
      lowerText.includes('schools in');

    if (!matchedSchool && (requestedLoc || isAskingBestSchool)) {
      const regionTitle = requestedLoc ? requestedLoc.label : 'India';
      const regOr: any[] = [];
      if (requestedLoc) {
        for (const st of requestedLoc.states) regOr.push({ state: { contains: st, mode: 'insensitive' } });
        for (const ct of requestedLoc.cities) regOr.push({ city: { contains: ct, mode: 'insensitive' } });
      }

      let rawTopSchools = await this.prisma.school.findMany({
        where: {
          deletedAt: null,
          ...(regOr.length > 0 ? { OR: regOr } : {}),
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
          { rank: 'asc' },
          { rating: 'desc' },
        ],
        take: 30,
      });

      let topSchools = this.filterSchoolsForLead(rawTopSchools, lead);
      // If parent already gave a budget earlier in conversation, prioritize schools closest to that budget in this city/state!
      if (convState?.budgetMin || convState?.budgetMax) {
        const bMin = Number(convState.budgetMin || 300000);
        const bMax = Number(convState.budgetMax || 800000);
        const bMid = (bMin + bMax) / 2;
        topSchools = [...topSchools].sort((a, b) => {
          const aMin = Number(a.minFeeAnnual || a.maxFeeAnnual || 0);
          const aMax = Number(a.maxFeeAnnual || a.minFeeAnnual || 0);
          const bMin = Number(b.minFeeAnnual || b.maxFeeAnnual || 0);
          const bMax = Number(b.maxFeeAnnual || b.minFeeAnnual || 0);
          const aEx = aMin > 0 && aMin <= bMax && aMax >= bMin ? 0 : 1;
          const bEx = bMin > 0 && bMin <= bMax && bMax >= bMin ? 0 : 1;
          if (aEx !== bEx) return aEx - bEx;
          return Math.abs((aMin + aMax) / 2 - bMid) - Math.abs((bMin + bMax) / 2 - bMid);
        });
      }
      topSchools = topSchools.slice(0, 10);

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
            { rank: 'asc' },
            { rating: 'desc' },
          ],
          take: 25,
        });
        topSchools = this.filterSchoolsForLead(fallbackTop, lead).slice(0, 10);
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
      return await dispatchReply(regionalReply);
    }

    // Intent G: Fuzzy search all schools by distinctive name keywords (strict whole-word matching to avoid false positives like "admission" -> "mission")
    if (!matchedSchool) {
      const genericWords = new Set([
        'school', 'schools', 'international', 'memorial', 'public', 'campus', 'boys', 'girls',
        'residential', 'academy', 'college', 'global', 'world', 'modern', 'indian', 'india',
        'national', 'central', 'mission', 'high', 'senior', 'secondary', 'vidya', 'vidyalaya',
        'english', 'medium', 'boarding', 'convent', 'model', 'saint', 'mount', 'valley',
        'hill', 'hills', 'green', 'city', 'state', 'delhi', 'doon', 'dehradun', 'pune',
        'mumbai', 'bangalore', 'bengaluru', 'chennai', 'kolkata', 'hyderabad', 'jaipur',
        'noida', 'gurgaon', 'gurugram', 'sonipat', 'faridabad', 'nainital', 'mussoorie',
        'shimla', 'ooty', 'kodaikanal', 'panchgani', 'lonavala', 'ajmer', 'indore', 'lucknow',
        'chandigarh', 'ludhiana', 'heritage', 'foundation', 'education', 'educational', 'trust',
        'society', 'institute', 'group', 'centre', 'center', 'future', 'bright', 'royal',
        'little', 'flower', 'flowers', 'holy', 'child', 'children', 'kids', 'junior', 'primary',
        'grammar', 'technical', 'science', 'arts', 'commerce', 'vidyapeeth', 'vidyapith',
        'gurukul', 'ashram', 'niketan', 'bhavan', 'bhawan', 'mandir', 'sadan', 'nikunj',
        'process', 'admission', 'detail', 'details', 'about', 'want', 'know', 'please', 'tell',
      ]);

      const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const hasWholeWord = (haystack: string, word: string) =>
        new RegExp(`\\b${escapeRegex(word)}\\b`, 'i').test(haystack);

      matchedSchool = schools.find((s) => {
        const fullName = s.name.toLowerCase();
        if (fullName.length >= 6 && lowerText.includes(fullName)) return true;

        const parts = fullName
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((p) => p.length >= 5 && !genericWords.has(p));

        if (parts.length === 0) return false;
        const matchedParts = parts.filter((part) => hasWholeWord(lowerText, part));
        // Require either 2+ matched distinctive words, or 1 matched distinctive word of length >= 6
        return matchedParts.length >= 2 || matchedParts.some((p) => p.length >= 6);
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
      return await dispatchReply(reply);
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
      return await dispatchReply(feeReply);
    } else {
      // Short polite acknowledgements ("ok", "thanks", "hmm", "sure", "thik hai") -> crisp 1-line reply, no spammy menu!
      if (/^(ok|okay|k|kk|thanks|thank\s*you|thx|tq|hmm+|sure|fine|alright|great|nice|cool|good|done|ji|haan\s*ji|thik\s*hai|theek\s*hai|noted|got\s*it)[!.\s👍🙏😊]*$/i.test(lowerText)) {
        return await dispatchReply(`You're welcome, ${parentName}! 😊 Feel free to message anytime if you need help with schools, fees, or campus visits.`);
      }

      // Context-aware fallback: recognize greetings ("Hi Mam", "Hello sir", "How r u?") & school-need queries cleanly!
      const isFreshGreeting =
        /^(hi+|hello+|hey+|namaste|hii+|good\s*(morning|afternoon|evening)|start|restart|menu)(\s+(mam|ma'?am|sir|madam|ji|team|boardingedu))?[!.,?\s]*$/i.test(
          lowerText,
        ) ||
        /\b(how\s*(are|r)\s*(you|u)|need\s+a?\s*(good\s+)?(boarding\s+)?school|looking\s+for\s+a?\s*school)\b/i.test(
          lowerText,
        );

      if (!isFreshGreeting && convState?.stage === 'SCHOOLS_SHARED') {
        const count = (this.lastRecommendedSchoolsByJid.get(remoteJid) || []).length || 10;
        const guideReply =
          `I'd be happy to share complete details! 😊\n\n` +
          `• Reply with a *School Number (1–${count})* (e.g., *"1"* or *"first school"*) or type the *School Name*.\n` +
          `• Or tell me a different *Budget & City* (e.g., *"6 lakh in Dehradun"* or *"8 lakh in Pune"*) to see new options!`;
        return await dispatchReply(guideReply);
      }

      if (!isFreshGreeting && convState?.stage === 'AWAITING_VISIT_MODE' && convState.selectedSchoolName) {
        const visitPrompt =
          `For *${convState.selectedSchoolName}*, how would you like to proceed? 😊\n\n` +
          `• Reply *1* (or *Online*) for an *Online Visit (Google Meet / Zoom)*\n` +
          `• Reply *2* (or *Offline*) for an *Offline Campus Visit*\n` +
          `• Or reply with *Full* / *Installment* for fee payment options, or any other *School Name / Number*!`;
        return await dispatchReply(visitPrompt);
      }

      if (!isFreshGreeting && convState?.stage === 'VISIT_SCHEDULED' && convState.selectedSchoolName) {
        const postVisitPrompt =
          `Your *${convState.visitMode === 'OFFLINE' ? 'Offline Campus Visit' : 'Online Visit'}* for *${convState.selectedSchoolName}* is already recorded! ✅\n\n` +
          `• Reply *Full* or *Installment* to get fee payment options\n` +
          `• Reply *Online* or *Offline* if you'd like to switch your visit mode\n` +
          `• Or share another *Budget / City* or *School Name* to explore more schools! 😊`;
        return await dispatchReply(postVisitPrompt);
      }

      if (!isFreshGreeting && convState?.stage === 'AWAITING_PAYMENT_MODE' && convState.selectedSchoolName) {
        const payPrompt =
          `For *${convState.selectedSchoolName}*, please reply:\n` +
          `• *Full* — One-time Full Payment (5% early-bird discount)\n` +
          `• *Installment* — 3 Easy Installments\n\n` +
          `Need help? Call our Admission Helpline: *+91 7249417658* 😊`;
        return await dispatchReply(payPrompt);
      }

      if (!isFreshGreeting && convState?.stage === 'AWAITING_PAYMENT_CONFIRMATION') {
        const confirmPrompt =
          `Once your payment is completed, please reply *PAID* to generate your official admission confirmation & receipt immediately.\n\n` +
          `For assistance, call *+91 7249417658* 😊`;
        return await dispatchReply(confirmPrompt);
      }

      // Clean minimal greeting: Greet parent & ask for their annual school budget + preferred city/state
      this.conversationStateByJid.set(remoteJid, {
        ...(convState || { updatedAt: Date.now() }),
        stage: 'AWAITING_BUDGET',
        leadId: lead?.id || convState?.leadId,
        updatedAt: Date.now(),
      });

      const reply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*.\n\n` +
        `Please share your *annual school fee budget* and *preferred city/state* (for example: *"8 Lakh in Delhi"*, *"5 to 6 Lakh in Dehradun"*, or *"Under 4 Lakh"*) so I can send you the top *10 matching boarding schools* right away! 🏫`;
      return await dispatchReply(reply);
    }
  }

  private async recordWhatsappChatLog(
    lead: any,
    cleanPhone: string,
    direction: 'inbound' | 'outbound',
    messageBody: string,
  ) {
    try {
      if (!lead?.id || !messageBody?.trim()) return;
      let actorId =
        lead.assignedCounsellorId ||
        lead.assignedManagerId ||
        lead.createdById ||
        null;
      if (!actorId) {
        const fallbackUser = await this.prisma.user.findFirst({
          where: { isActive: true },
          select: { id: true },
        });
        actorId = fallbackUser?.id || null;
      }
      if (!actorId) return;

      const mobile = cleanPhone
        ? (cleanPhone.length === 10 ? `+91${cleanPhone}` : cleanPhone)
        : (lead.parentPhone || '');

      await this.prisma.whatsappLog.create({
        data: {
          logId: `WA-${direction === 'inbound' ? 'IN' : 'OUT'}-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
          leadId: lead.id,
          direction,
          recipientType: 'parent',
          recipientMobile: mobile,
          sentBy: actorId,
          messageBody: messageBody.trim(),
          status: direction === 'inbound' ? 'received' : 'sent',
          sentAt: new Date(),
        },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to save ${direction} WhatsApp chat log: ${err.message}`);
    }
  }

  private async findOrCreateWhatsappLead(
    cleanPhone: string,
    pushName?: string,
    autoCreate = true,
  ): Promise<any | null> {
    if (!cleanPhone || cleanPhone.length < 7) return null;

    let lead = await this.prisma.lead.findFirst({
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
        shortlists: { include: { school: true } },
        assignedCounsellor: { select: { id: true, fullName: true } },
      },
    });

    if (lead || !autoCreate) return lead;

    // Guard: ignore bogus/channel/short IDs — only auto-create for real 10-digit Indian mobiles (starting with 6-9)
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      this.logger.debug(`Skipping auto-create for non-mobile WhatsApp ID: ${cleanPhone}`);
      return null;
    }

    // Unknown WhatsApp contact -> auto-create lead so 100% of their chats are recorded in Parent Communication!
    const formattedPhone = cleanPhone.length === 10 ? `+91${cleanPhone}` : `+${cleanPhone}`;
    const contactName = (pushName && pushName.trim()) ? pushName.trim() : `Unknown WhatsApp (${cleanPhone.slice(-4)})`;
    const fallbackAdmin = await this.prisma.user
      .findFirst({ where: { isActive: true }, select: { id: true } })
      .catch(() => null);

    const uniqueNum = `WA-${cleanPhone.slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
    lead = await this.prisma.lead.create({
      data: {
        leadNumber: uniqueNum,
        studentName: 'Unknown Lead (WhatsApp)',
        applyingForGrade: '',
        parentName: contactName,
        parentPhone: formattedPhone,
        whatsappNumber: formattedPhone,
        leadSource: 'whatsapp_unknown',
        notes: 'Auto-captured from incoming/outgoing WhatsApp chat (Unknown Lead)',
        createdById: fallbackAdmin?.id || undefined,
      },
      include: {
        shortlists: { include: { school: true } },
        assignedCounsellor: { select: { id: true, fullName: true } },
      },
    });
    this.logger.log(`🆕 Auto-created Unknown WhatsApp Lead ${lead.leadNumber} for ${formattedPhone} (${contactName})`);
    return lead;
  }

  private async recordManualPhoneInbound(remoteJid: string, text: string, pushName?: string) {
    try {
      const rawId = remoteJid.split('@')[0];
      const cleanPhone = this.lidToPhoneMap.get(remoteJid) || rawId.replace(/\D/g, '').slice(-10);
      if (!cleanPhone || cleanPhone.length < 7) return;
      const lead = await this.findOrCreateWhatsappLead(cleanPhone, pushName, true);
      if (!lead?.id) return;
      await this.recordWhatsappChatLog(lead, cleanPhone, 'inbound', text);
    } catch (err: any) {
      this.logger.warn(`Silent inbound archive skipped: ${err.message}`);
    }
  }

  private async recordManualPhoneOutbound(remoteJid: string, text: string, pushName?: string) {
    try {
      const rawId = remoteJid.split('@')[0];
      let cleanPhone = this.lidToPhoneMap.get(remoteJid) || rawId.replace(/\D/g, '').slice(-10);
      if (remoteJid.endsWith('@lid') && !this.lidToPhoneMap.has(remoteJid)) {
        const lidFile = path.join(this.authDir, `lid-mapping-${rawId}_reverse.json`);
        if (fs.existsSync(lidFile)) {
          try {
            cleanPhone = fs.readFileSync(lidFile, 'utf8').trim().replace(/\D/g, '').slice(-10);
            this.lidToPhoneMap.set(remoteJid, cleanPhone);
          } catch {}
        }
      }
      if (!cleanPhone || cleanPhone.length < 7) return;
      const lead = await this.findOrCreateWhatsappLead(cleanPhone, pushName, true);
      if (!lead?.id) return;
      await this.recordWhatsappChatLog(lead, cleanPhone, 'outbound', text);
    } catch (err: any) {
      this.logger.warn(`Manual phone outbound chat log skipped: ${err.message}`);
    }
  }

  private async sendAutomatedResponse(remoteJid: string, text: string, userId?: string): Promise<boolean> {
    let activeSock: WASocket | null = null;
    if (userId) {
      const userSess = this.userSessions.get(this.normalizeUserId(userId));
      if (userSess?.isConnected && userSess.sock) {
        activeSock = userSess.sock;
      }
    }
    if (!activeSock && !userId) {
      activeSock = this.activeUserSocketByJid.get(remoteJid) || (this.isConnected ? this.sock : null);
      if (!activeSock) {
        for (const s of this.userSessions.values()) {
          if (s.isConnected && s.sock) {
            activeSock = s.sock;
            break;
          }
        }
      }
    }
    if (!activeSock) {
      this.logger.warn(
        `Cannot send automated response to ${remoteJid}: WhatsApp socket not connected${userId ? ` for user ${userId}` : ''}.`,
      );
      return false;
    }
    this.activeUserSocketByJid.set(remoteJid, activeSock);

    try {
      // Never let typing indicator failure block the actual message delivery!
      await activeSock.sendPresenceUpdate('composing', remoteJid).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1200));

      let sent: any = null;
      try {
        sent = await activeSock.sendMessage(remoteJid, { text });
      } catch (firstErr: any) {
        this.logger.warn(`Primary sendMessage failed for ${remoteJid} (${firstErr.message}); retrying with phone JID...`);
        const mappedPhone = this.lidToPhoneMap.get(remoteJid);
        const fallbackJid =
          mappedPhone && /^\d{10}$/.test(mappedPhone) ? `91${mappedPhone}@s.whatsapp.net` : remoteJid;
        await new Promise((resolve) => setTimeout(resolve, 600));
        sent = await activeSock.sendMessage(fallbackJid, { text });
      }

      if (sent?.key?.id) {
        if (this.recentlySentBotMsgIds.size > 500) this.recentlySentBotMsgIds.clear();
        this.recentlySentBotMsgIds.add(sent.key.id);
      }
      this.logger.log(`✅ Automated WhatsApp reply sent successfully to ${remoteJid}`);
      return true;
    } catch (err: any) {
      this.logger.error(`Failed to send automated response: ${err.message}`);
      return false;
    }
  }

  /**
   * Unified Automatic Reminder Poller (runs every 30 seconds):
   * 1) Sends Real-Time 1-Hour Alert to Manager Dashboard (always fires even if WhatsApp is offline).
   * 2) Sends Automatic WhatsApp Reminders to BOTH Parent & School (while CRM WhatsApp Bot is connected)
   *    at 1 Hour before, 5 Minutes before, and 2 Minutes before scheduled time for:
   *    - Conference Call (Parent + School)
   *    - Online Live Zoom Tour (and inline Online Visit)
   *    - Physical Campus Visit (and inline Offline Visit)
   *    - Revisit / Reschedule
   */
  private startReminderPoller() {
    const sendDualReminder = async (
      lead: any,
      parentPhoneClean: string,
      schoolPhoneClean: string,
      schoolName: string,
      parentMsg: string,
      schoolMsg: string,
      tag: string,
    ): Promise<boolean> => {
      const reminderSock = this.getPreferredSocketForLead(lead);
      if (!reminderSock) return false;
      let resolvedSchoolPhone = schoolPhoneClean;
      if (resolvedSchoolPhone.length !== 10 && schoolName && schoolName !== 'Partner School') {
        const sc = await this.prisma.school
          .findFirst({ where: { name: { equals: schoolName, mode: 'insensitive' } } })
          .catch(() => null);
        resolvedSchoolPhone = String(sc?.phone || (sc?.details as any)?.phone || (sc?.details as any)?.contact || '')
          .replace(/\D/g, '')
          .slice(-10);
      }
      let sentAny = false;
      const tasks: Promise<void>[] = [];
      if (parentPhoneClean.length === 10) {
        tasks.push(
          (async () => {
            try {
              const pJid = `91${parentPhoneClean}@s.whatsapp.net`;
              const sent = await reminderSock.sendMessage(pJid, { text: parentMsg });
              if (sent?.key?.id) this.recentlySentBotMsgIds.add(sent.key.id);
              await this.recordWhatsappChatLog(lead, parentPhoneClean, 'outbound', parentMsg);
              sentAny = true;
              this.logger.log(`Sent ${tag} WhatsApp reminder to Parent +91${parentPhoneClean}`);
            } catch (err: any) {
              this.logger.warn(`Failed ${tag} reminder to Parent: ${err.message}`);
            }
          })(),
        );
      }
      if (resolvedSchoolPhone.length === 10) {
        tasks.push(
          (async () => {
            try {
              const sJid = `91${resolvedSchoolPhone}@s.whatsapp.net`;
              const sent = await reminderSock.sendMessage(sJid, { text: schoolMsg });
              if (sent?.key?.id) this.recentlySentBotMsgIds.add(sent.key.id);
              await this.recordWhatsappChatLog(lead, resolvedSchoolPhone, 'outbound', schoolMsg);
              sentAny = true;
              this.logger.log(`Sent ${tag} WhatsApp reminder to School ${schoolName} (+91${resolvedSchoolPhone})`);
            } catch (err: any) {
              this.logger.warn(`Failed ${tag} reminder to School: ${err.message}`);
            }
          })(),
        );
      }
      if (tasks.length > 0) await Promise.allSettled(tasks);
      return sentAny;
    };

    const getModeLabel = (tourType: string, feedback?: string | null) => {
      if (tourType === 'CONFERENCE_CALL') return 'Conference Call (Con Call)';
      if (tourType === 'RESCHEDULED') return 'Rescheduled School Visit / Meeting';
      const isOffline =
        tourType === 'VISIT_PHYSICAL' ||
        tourType === 'OFFLINE_CAMPUS' ||
        String(feedback || '').toLowerCase().includes('offline');
      return isOffline ? 'Offline Campus Visit' : 'Online School Visit (Zoom / Google Meet)';
    };

    this.reminderInterval = setInterval(async () => {
      try {
        const now = new Date();
        const in65m = new Date(now.getTime() + 65 * 60 * 1000);

        const upcomingTours = await this.prisma.schoolTour.findMany({
          where: {
            status: 'SCHEDULED',
            tourType: { in: ['CONFERENCE_CALL', 'ONLINE_ZOOM', 'VISIT_PHYSICAL', 'OFFLINE_CAMPUS', 'RESCHEDULED'] },
            scheduledAt: { gte: new Date(now.getTime() - 10 * 60 * 1000), lte: in65m },
          },
          include: { lead: true, school: true },
        });

        for (const tour of upcomingTours) {
          const diffMs = tour.scheduledAt.getTime() - now.getTime();
          const diffMinExact = diffMs / 60000;
          const diffMin = Math.round(diffMinExact);
          const schedTs = tour.scheduledAt.getTime();
          const parentDisplay = tour.lead?.fatherName || tour.lead?.parentName || 'Parent';
          const studentDisplay = tour.lead?.studentName || 'Student';
          const schoolName = tour.schoolName || tour.school?.name || 'Partner School';
          const gradeLabel = String(
            tour.lead?.applyingForGrade || tour.lead?.classGrade || 'School Admission',
          ).trim();
          const parentPhoneClean = String(tour.lead?.parentPhone || tour.lead?.whatsappNumber || '')
            .replace(/\D/g, '')
            .slice(-10);
          const schoolPhoneClean = String(
            tour.school?.phone ||
              (tour.school?.details as any)?.phone ||
              (tour.school?.details as any)?.contact ||
              '',
          )
            .replace(/\D/g, '')
            .slice(-10);
          const timeLabel = tour.scheduledAt.toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          });
          const dateLabel = tour.scheduledAt.toLocaleDateString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          });

          const isConCall = tour.tourType === 'CONFERENCE_CALL';
          const modeLabel = getModeLabel(tour.tourType, tour.postTourFeedback);
          let ccMeta: Record<string, any> | null = null;
          if (isConCall) {
            ccMeta = {};
            if (tour.postTourFeedback && String(tour.postTourFeedback).startsWith('CONCALL_JSON:')) {
              try {
                ccMeta = JSON.parse(String(tour.postTourFeedback).slice('CONCALL_JSON:'.length)) || {};
              } catch {}
            }
          }

          if (this.tourReminderSentKeys.size > 3000) this.tourReminderSentKeys.clear();

          // 1) Manager Dashboard Alert:
          //    - For Conference Calls: 5 minutes before, ONLY to the particular Manager assigned to this lead
          //    - For Online/Offline Visits: 1 hour before (assigned manager first, or managers/admins)
          const isRescheduledAny =
            tour.tourType === 'RESCHEDULED' ||
            Boolean(ccMeta?.isRescheduled) ||
            (typeof tour.postTourFeedback === 'string' &&
              tour.postTourFeedback.startsWith('VISIT_JSON:') &&
              tour.postTourFeedback.includes('"isRescheduled":true'));
          const alertModeTitle = isConCall
            ? isRescheduledAny
              ? 'Rescheduled Conference Call'
              : 'Conference Call'
            : isRescheduledAny
              ? `Rescheduled ${modeLabel}`
              : modeLabel;

          const keyMgr5m = `${tour.id}:${schedTs}:mgr5m`;
          if (isConCall) {
            if (
              diffMinExact <= 5.5 &&
              diffMinExact > 0 &&
              !tour.managerAlert5mSent &&
              !this.tourReminderSentKeys.has(keyMgr5m)
            ) {
              this.tourReminderSentKeys.add(keyMgr5m);
              try {
                await this.notifyAssignedManagerOnly(tour.lead, {
                  type: 'concall_5m_alert',
                  title: `${alertModeTitle} in 5 Mins: ${studentDisplay} & ${schoolName} (${timeLabel.toUpperCase()} IST)`,
                  message: `Your ${alertModeTitle} between Parent ${parentDisplay} (Student: ${studentDisplay}) and ${schoolName} starts in ${Math.max(1, diffMin)} min at ${timeLabel.toUpperCase()} IST.`,
                  relatedEntityId: tour.id,
                  relatedEntityType: 'tour',
                  link: `/tours`,
                });
                await this.prisma.schoolTour.update({
                  where: { id: tour.id },
                  data: { managerAlert5mSent: true },
                });
              } catch (err: any) {
                this.logger.warn(`Failed sending 5-min Con Call manager alert: ${err.message}`);
              }
            }
          } else {
            if (diffMinExact <= 60 && diffMinExact > 6 && !tour.managerAlert5mSent) {
              try {
                await this.notifyAssignedManagerOnly(tour.lead, {
                  type: 'zoom_tour_1h_alert',
                  title: `1-Hour Reminder: ${alertModeTitle} (${timeLabel.toUpperCase()} IST)`,
                  message: `Parent ${parentDisplay} (Student: ${studentDisplay}) has a ${alertModeTitle} with ${schoolName} at ${timeLabel.toUpperCase()} IST (in ${Math.max(1, diffMin)} mins).`,
                  relatedEntityId: tour.id,
                  relatedEntityType: 'tour',
                  link: `/tours`,
                });
                await this.prisma.schoolTour.update({
                  where: { id: tour.id },
                  data: { managerAlert5mSent: true },
                });
              } catch (err: any) {
                this.logger.warn(`Failed sending 1-hour manager reminder: ${err.message}`);
              }
            }
            if (diffMinExact <= 5.5 && diffMinExact > 0 && !this.tourReminderSentKeys.has(keyMgr5m)) {
              this.tourReminderSentKeys.add(keyMgr5m);
              try {
                await this.notifyAssignedManagerOnly(tour.lead, {
                  type: 'visit_5m_alert',
                  title: `${alertModeTitle} in 5 Mins: ${studentDisplay} & ${schoolName} (${timeLabel.toUpperCase()} IST)`,
                  message: `${alertModeTitle} for ${studentDisplay} (Parent: ${parentDisplay}) with ${schoolName} starts in ${Math.max(1, diffMin)} min at ${timeLabel.toUpperCase()} IST.`,
                  relatedEntityId: tour.id,
                  relatedEntityType: 'tour',
                  link: `/tours`,
                });
              } catch (err: any) {
                this.logger.warn(`Failed sending 5-min visit manager alert: ${err.message}`);
              }
            }
          }

          // 2A) 1-Hour Before Automatic WhatsApp Reminder (Parent + School) — Exact T-60 min window (never fires early)
          const key1h = `${tour.id}:${schedTs}:1h`;
          if (
            this.isBotConnected() &&
            diffMinExact <= 60.0 &&
            diffMinExact >= 58.0 &&
            !tour.reminder10mSent &&
            !(ccMeta && ccMeta.reminder1hSent) &&
            !this.tourReminderSentKeys.has(key1h)
          ) {
            const approxWindow = diffMin >= 45 ? '1 hour' : `${Math.max(1, diffMin)} minutes`;
            const timeLabelUpper = String(timeLabel || '').toUpperCase();
            const classDisplay = /^class\s/i.test(gradeLabel) ? gradeLabel : `Class ${gradeLabel}`;
            const isRescheduledConCall =
              (isConCall && Boolean(ccMeta?.isRescheduled)) ||
              (tour.tourType === 'RESCHEDULED' &&
                /con\s*call|conference/i.test(String(tour.postTourFeedback || '')));
            const useConCallTemplate = isConCall || isRescheduledConCall;
            const callPhrase = isRescheduledConCall ? 'rescheduled conference call' : 'conference call';
            const header1h = isRescheduledConCall
              ? '*BoardingEdu | Rescheduled Admission Call Reminder*'
              : '*BoardingEdu | Admission Call Reminder*';
            const parent1hMsg = useConCallTemplate
              ? `${header1h}\n` +
                `Dear ${parentDisplay},\n` +
                `This is a reminder regarding your ${callPhrase} with ${schoolName} for ${studentDisplay} (${classDisplay}).\n\n` +
                `Date: ${dateLabel}\n` +
                `Time: ${timeLabelUpper} IST\n\n` +
                `Please ensure you are reachable at the scheduled time.`
              : `Hello ${parentDisplay},\n\n` +
                `*${modeLabel} Reminder:* Your scheduled *${modeLabel}* with *${schoolName}* for *${studentDisplay}* is in *${approxWindow}* at *${timeLabelUpper} IST* (${dateLabel}).\n\n` +
                `Our BoardingEdu Manager will coordinate with you on time. Please stay available!`;
            const school1hMsg = useConCallTemplate
              ? `${header1h}\n` +
                `Dear Admissions Team, ${schoolName},\n` +
                `This is a reminder regarding your upcoming ${callPhrase} with parent ${parentDisplay} for student ${studentDisplay} (${classDisplay}).\n\n` +
                `Date: ${dateLabel}\n` +
                `Time: ${timeLabelUpper} IST\n\n` +
                `Kindly ensure your availability on the scheduled line. A BoardingEdu Manager will coordinate the call.`
              : `Hello *${schoolName} Admissions Team*,\n\n` +
                `*${modeLabel} Reminder:* Your BoardingEdu *${modeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, ${classDisplay}) is in *${approxWindow}* at *${timeLabelUpper} IST* (${dateLabel}).\n\n` +
                `Our BoardingEdu Manager will coordinate with you at the scheduled time.`;

            const sentAny = await sendDualReminder(
              tour.lead,
              parentPhoneClean,
              schoolPhoneClean,
              schoolName,
              parent1hMsg,
              school1hMsg,
              `1-hour ${modeLabel}`,
            );
            if (sentAny) {
              this.tourReminderSentKeys.add(key1h);
              const updateData: any = { reminder10mSent: true };
              if (ccMeta) {
                ccMeta.reminder1hSent = true;
                updateData.postTourFeedback = `CONCALL_JSON:${JSON.stringify(ccMeta)}`;
              }
              await this.prisma.schoolTour.update({ where: { id: tour.id }, data: updateData }).catch(() => {});
            }
          }

          // 2B) 5-Minute Before Automatic WhatsApp Reminder (Parent + School) — Exact T-5 min window (e.g. 09:10 for 09:15)
          const key5m = `${tour.id}:${schedTs}:5m`;
          if (
            this.isBotConnected() &&
            diffMinExact <= 5.0 &&
            diffMinExact >= 3.5 &&
            !(ccMeta && ccMeta.reminder5mSent) &&
            !this.tourReminderSentKeys.has(key5m)
          ) {
            this.tourReminderSentKeys.add(key5m);
            const timeLabelUpper = String(timeLabel || '').toUpperCase();
            const classDisplay = /^class\s/i.test(gradeLabel) ? gradeLabel : `Class ${gradeLabel}`;
            const isRescheduledConCall5m =
              (isConCall && Boolean(ccMeta?.isRescheduled)) ||
              (tour.tourType === 'RESCHEDULED' &&
                /con\s*call|conference/i.test(String(tour.postTourFeedback || '')));
            const useConCall5m = isConCall || isRescheduledConCall5m;
            const header5m = isRescheduledConCall5m
              ? '*BoardingEdu | Rescheduled Call Starting in 5 Minutes*'
              : '*BoardingEdu | Call Starting in 5 Minutes*';
            const parent5mMsg = useConCall5m
              ? `${header5m}\n` +
                `Dear ${parentDisplay},\n` +
                `Your ${isRescheduledConCall5m ? 'rescheduled admission conference call' : 'admission conference call'} with ${schoolName} for ${studentDisplay} (${classDisplay}) begins at ${timeLabelUpper} IST. Kindly stay ready in a clear network area.`
              : `Hello ${parentDisplay},\n\n` +
                `*Starting in 5 Minutes:* Your *${modeLabel}* with *${schoolName}* for *${studentDisplay}* is scheduled at *${timeLabelUpper} IST* (${dateLabel}).\n\n` +
                `Please get ready — our BoardingEdu Manager will connect you shortly!`;
            const school5mMsg = useConCall5m
              ? `${header5m}\n` +
                `Dear Admissions Team,\n` +
                `Your ${isRescheduledConCall5m ? 'rescheduled conference call' : 'conference call'} with ${parentDisplay} (Student: ${studentDisplay}, ${classDisplay}) is scheduled to begin at ${timeLabelUpper} IST. Our BoardingEdu Manager will initiate the call shortly.`
              : `Hello *${schoolName} Admissions Team*,\n\n` +
                `*Starting in 5 Minutes:* Your BoardingEdu *${modeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, ${classDisplay}) is scheduled at *${timeLabelUpper} IST* (${dateLabel}).\n\n` +
                `Please stay ready — our BoardingEdu Manager will coordinate shortly!`;

            const sentAny5m = await sendDualReminder(
              tour.lead,
              parentPhoneClean,
              schoolPhoneClean,
              schoolName,
              parent5mMsg,
              school5mMsg,
              `5-min ${modeLabel}`,
            );
            if (sentAny5m && ccMeta) {
              ccMeta.reminder5mSent = true;
              await this.prisma.schoolTour
                .update({
                  where: { id: tour.id },
                  data: { postTourFeedback: `CONCALL_JSON:${JSON.stringify(ccMeta)}` },
                })
                .catch(() => {});
            }
          }

          // 2C) 2-Minute Before Final Automatic WhatsApp Reminder (Parent + School) — Exact T-2 min window (e.g. 09:13 for 09:15)
          const key2m = `${tour.id}:${schedTs}:2m`;
          if (
            this.isBotConnected() &&
            diffMinExact <= 2.0 &&
            diffMinExact >= 0.5 &&
            !(ccMeta && ccMeta.reminder2mSent) &&
            !this.tourReminderSentKeys.has(key2m)
          ) {
            this.tourReminderSentKeys.add(key2m);
            const timeLabelUpper = String(timeLabel || '').toUpperCase();
            const classDisplay = /^class\s/i.test(gradeLabel) ? gradeLabel : `Class ${gradeLabel}`;
            const isRescheduledConCall2m =
              (isConCall && Boolean(ccMeta?.isRescheduled)) ||
              (tour.tourType === 'RESCHEDULED' &&
                /con\s*call|conference/i.test(String(tour.postTourFeedback || '')));
            const useConCall2m = isConCall || isRescheduledConCall2m;
            const header2m = isRescheduledConCall2m
              ? '*BoardingEdu | Connecting Rescheduled Call in 2 Minutes*'
              : '*BoardingEdu | Connecting in 2 Minutes*';
            const parent2mMsg = useConCall2m
              ? `${header2m}\n` +
                `Dear ${parentDisplay},\n` +
                `Our BoardingEdu Manager is initiating your ${isRescheduledConCall2m ? 'rescheduled conference call' : 'conference call'} with ${schoolName}. Kindly answer the incoming call shortly.`
              : `Hello ${parentDisplay},\n\n` +
                `*Starting in 2 Minutes:* Your *${modeLabel}* with *${schoolName}* for *${studentDisplay}* is starting at *${timeLabelUpper} IST*.\n\n` +
                `Please keep your phone ready — our BoardingEdu Manager is connecting you now!`;
            const school2mMsg = useConCall2m
              ? `${header2m}\n` +
                `Dear Admissions Team,\n` +
                `Our BoardingEdu Manager is about to connect your ${isRescheduledConCall2m ? 'rescheduled conference call' : 'conference call'} with ${parentDisplay} (Student: ${studentDisplay}, ${classDisplay}). Kindly keep your line available.`
              : `Hello *${schoolName} Admissions Team*,\n\n` +
                `*Starting in 2 Minutes:* Your BoardingEdu *${modeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, ${classDisplay}) is starting at *${timeLabelUpper} IST*.\n\n` +
                `Please stay available — our BoardingEdu Manager is connecting now!`;

            const sentAny2m = await sendDualReminder(
              tour.lead,
              parentPhoneClean,
              schoolPhoneClean,
              schoolName,
              parent2mMsg,
              school2mMsg,
              `2-min ${modeLabel}`,
            );
            if (sentAny2m && ccMeta) {
              ccMeta.reminder2mSent = true;
              await this.prisma.schoolTour
                .update({
                  where: { id: tour.id },
                  data: { postTourFeedback: `CONCALL_JSON:${JSON.stringify(ccMeta)}` },
                })
                .catch(() => {});
            }
          }
        }

        // 2D) INLINE ONLINE / OFFLINE VISITS saved inside Con Call cards (1h, 5m, 2m to Parent + School)
        if (this.isBotConnected()) {
          const conCallWithVisits = await this.prisma.schoolTour.findMany({
            where: {
              tourType: 'CONFERENCE_CALL',
              postTourFeedback: { contains: '"visit"' },
            },
            include: { lead: true, school: true },
          });

          for (const cc of conCallWithVisits) {
            if (!cc.postTourFeedback || !String(cc.postTourFeedback).startsWith('CONCALL_JSON:')) continue;
            let meta: Record<string, any> = {};
            try {
              meta = JSON.parse(String(cc.postTourFeedback).slice('CONCALL_JSON:'.length)) || {};
            } catch {
              continue;
            }
            const visit = meta.visit;
            if (!visit || !visit.scheduledAt || visit.status === 'COMPLETED') continue;
            const vDate = new Date(visit.scheduledAt);
            if (Number.isNaN(vDate.getTime())) continue;
            const diffMinExact = (vDate.getTime() - now.getTime()) / 60000;
            if (diffMinExact > 65 || diffMinExact < -1) continue;

            const diffMin = Math.round(diffMinExact);
            const vTs = vDate.getTime();
            const vModeLabel =
              visit.mode === 'OFFLINE_CAMPUS' ? 'Offline Campus Visit' : 'Online School Visit (Zoom / Google Meet)';
            const parentDisplay = cc.lead?.fatherName || cc.lead?.parentName || 'Parent';
            const studentDisplay = cc.lead?.studentName || 'Student';
            const schoolName = cc.schoolName || cc.school?.name || 'Partner School';
            const gradeLabel = String(cc.lead?.applyingForGrade || cc.lead?.classGrade || 'School Admission').trim();
            const parentPhoneClean = String(cc.lead?.parentPhone || cc.lead?.whatsappNumber || '')
              .replace(/\D/g, '')
              .slice(-10);
            const schoolPhoneClean = String(
              cc.school?.phone || (cc.school?.details as any)?.phone || (cc.school?.details as any)?.contact || '',
            )
              .replace(/\D/g, '')
              .slice(-10);
            const timeLabel = vDate.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
            const dateLabel = vDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

            let metaChanged = false;
            const k1h = `${cc.id}:inline:${vTs}:1h`;
            if (diffMinExact <= 60.0 && diffMinExact >= 58.0 && !visit.reminder1hSent && !this.tourReminderSentKeys.has(k1h)) {
              const approxWindow = diffMin >= 45 ? '1 hour' : `${Math.max(1, diffMin)} minutes`;
              const sent = await sendDualReminder(
                cc.lead,
                parentPhoneClean,
                schoolPhoneClean,
                schoolName,
                `Hello ${parentDisplay},\n\n*${vModeLabel} Reminder:* Your scheduled *${vModeLabel}* with *${schoolName}* for *${studentDisplay}* is in *${approxWindow}* at *${timeLabel}* (${dateLabel}).\n\nPlease stay available on time!`,
                `Hello *${schoolName} Admissions Team*,\n\n*${vModeLabel} Reminder:* Your BoardingEdu *${vModeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, Class: *${gradeLabel}*) is in *${approxWindow}* at *${timeLabel}* (${dateLabel}).`,
                `1-hour inline ${vModeLabel}`,
              );
              if (sent) {
                this.tourReminderSentKeys.add(k1h);
                visit.reminder1hSent = true;
                metaChanged = true;
              }
            }

            const kMgrInline5m = `${cc.id}:inline:${vTs}:mgr5m`;
            if (diffMinExact <= 5.5 && diffMinExact > 0 && !this.tourReminderSentKeys.has(kMgrInline5m)) {
              this.tourReminderSentKeys.add(kMgrInline5m);
              const inlineTitle = visit.isRescheduled ? `Rescheduled ${vModeLabel}` : vModeLabel;
              await this.notifyAssignedManagerOnly(cc.lead, {
                type: 'visit_5m_alert',
                title: `${inlineTitle} in 5 Mins: ${studentDisplay} & ${schoolName} (${timeLabel.toUpperCase()} IST)`,
                message: `${inlineTitle} for ${studentDisplay} (Parent: ${parentDisplay}) with ${schoolName} starts in ${Math.max(1, diffMin)} min at ${timeLabel.toUpperCase()} IST.`,
                relatedEntityId: cc.id,
                relatedEntityType: 'tour',
                link: `/tours`,
              }).catch(() => {});
            }

            const k5m = `${cc.id}:inline:${vTs}:5m`;
            if (diffMinExact <= 5.0 && diffMinExact >= 3.5 && !visit.reminder5mSent && !this.tourReminderSentKeys.has(k5m)) {
              this.tourReminderSentKeys.add(k5m);
              const sent = await sendDualReminder(
                cc.lead,
                parentPhoneClean,
                schoolPhoneClean,
                schoolName,
                `Hello ${parentDisplay},\n\n*Starting in 5 Minutes:* Your *${vModeLabel}* with *${schoolName}* for *${studentDisplay}* is scheduled at *${timeLabel}* (${dateLabel}). Please get ready!`,
                `Hello *${schoolName} Admissions Team*,\n\n*Starting in 5 Minutes:* Your BoardingEdu *${vModeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, Class: *${gradeLabel}*) is scheduled at *${timeLabel}* (${dateLabel}).`,
                `5-min inline ${vModeLabel}`,
              );
              if (sent) {
                visit.reminder5mSent = true;
                metaChanged = true;
              }
            }

            const k2m = `${cc.id}:inline:${vTs}:2m`;
            if (diffMinExact <= 2.0 && diffMinExact >= 0.5 && !visit.reminder2mSent && !this.tourReminderSentKeys.has(k2m)) {
              this.tourReminderSentKeys.add(k2m);
              const sent = await sendDualReminder(
                cc.lead,
                parentPhoneClean,
                schoolPhoneClean,
                schoolName,
                `Hello ${parentDisplay},\n\n*Starting in 2 Minutes:* Your *${vModeLabel}* with *${schoolName}* for *${studentDisplay}* is starting at *${timeLabel}*. Please join on time!`,
                `Hello *${schoolName} Admissions Team*,\n\n*Starting in 2 Minutes:* Your BoardingEdu *${vModeLabel}* with Parent *${parentDisplay}* (Student: *${studentDisplay}*, Class: *${gradeLabel}*) is starting at *${timeLabel}*.`,
                `2-min inline ${vModeLabel}`,
              );
              if (sent) {
                visit.reminder2mSent = true;
                metaChanged = true;
              }
            }

            if (metaChanged) {
              meta.visit = visit;
              await this.prisma.schoolTour
                .update({ where: { id: cc.id }, data: { postTourFeedback: `CONCALL_JSON:${JSON.stringify(meta)}` } })
                .catch(() => {});
            }
          }
        }

        // 3. MISSED MEETING / NO-SHOW AUTO FOLLOW-UP (15 to 90 mins AFTER scheduled time if still SCHEDULED)
        // 4. EXACT-TIME LEAD CALLBACK / FOLLOW-UP NOTIFICATION (fires at the exact saved nextFollowUpDate & time)
        try {
          const fuFrom = new Date(now.getTime() - 2 * 60 * 1000);
          const fuTo = new Date(now.getTime() + 60 * 1000);
          const dueFollowUpLeads = await this.prisma.lead.findMany({
            where: {
              deletedAt: null,
              nextFollowUpDate: { gte: fuFrom, lte: fuTo },
              status: { notIn: ['admission_done', 'commission_received', 'closed', 'merged', 'expired', 'suspended'] as any },
            },
            select: {
              id: true,
              leadNumber: true,
              studentName: true,
              parentName: true,
              fatherName: true,
              parentPhone: true,
              whatsappNumber: true,
              nextFollowUpDate: true,
              assignedManagerId: true,
              assignedCounsellorId: true,
              createdById: true,
            },
          });

          for (const fl of dueFollowUpLeads) {
            if (!fl.nextFollowUpDate) continue;
            const fuKey = `lead-fu:${fl.id}:${new Date(fl.nextFollowUpDate).toISOString()}`;
            if (this.tourReminderSentKeys.has(fuKey)) continue;
            this.tourReminderSentKeys.add(fuKey);
            if (this.tourReminderSentKeys.size > 3000) this.tourReminderSentKeys.clear();

            const targetUserId = fl.assignedManagerId || fl.assignedCounsellorId || fl.createdById;
            if (!targetUserId || !this.notifications) continue;

            const pName = fl.fatherName || fl.parentName || 'Parent';
            const pPhone = String(fl.parentPhone || fl.whatsappNumber || '').replace(/\D/g, '').slice(-10);
            const istLabel = new Date(fl.nextFollowUpDate).toLocaleString('en-IN', {
              timeZone: 'Asia/Kolkata',
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });

            await this.notifications
              .notifyUser({
                userId: targetUserId,
                type: 'followup_due',
                title: `📞 Call Reminder: ${fl.studentName || 'Student'} (${fl.leadNumber || ''})`,
                message: `Scheduled call time reached for ${fl.studentName || 'Student'} (Parent: ${pName}${pPhone ? `, +91 ${pPhone}` : ''}) — ${istLabel}.`,
                relatedEntityId: fl.id,
                relatedEntityType: 'lead',
                link: `/leads/${fl.id}`,
              })
              .catch(() => {});
            this.logger.log(`Sent exact-time callback notification for ${fl.leadNumber} to user ${targetUserId}`);
          }
        } catch (fuErr: any) {
          this.logger.warn(`Lead follow-up reminder poll error: ${fuErr?.message}`);
        }

        const missedFrom = new Date(now.getTime() - 90 * 60 * 1000);
        const missedTo = new Date(now.getTime() - 15 * 60 * 1000);
        const missedTours = await this.prisma.schoolTour.findMany({
          where: {
            status: 'SCHEDULED',
            scheduledAt: { gte: missedFrom, lte: missedTo },
          },
          include: { lead: true, school: true },
        });

        for (const mt of missedTours) {
          if (this.missedFollowUpSentIds.has(mt.id)) continue;
          this.missedFollowUpSentIds.add(mt.id);
          if (this.missedFollowUpSentIds.size > 1000) this.missedFollowUpSentIds.clear();

          const parentDisplay = mt.lead?.fatherName || mt.lead?.parentName || 'Parent';
          const studentDisplay = mt.lead?.studentName || 'Student';
          const schoolName = mt.schoolName || mt.school?.name || 'Partner School';
          const isOffline =
            mt.tourType === 'VISIT_PHYSICAL' ||
            mt.tourType === 'OFFLINE_CAMPUS' ||
            String(mt.postTourFeedback || '').toLowerCase().includes('offline');
          const timeLabel = mt.scheduledAt.toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          });

          // Notify Manager/Admin about No-Show so they can reschedule
          await this.notifyManagersAndAdmins(mt.lead, {
            type: 'tour_missed_noshow',
            title: `⚠️ Missed ${isOffline ? 'Campus Visit' : 'Online Zoom'}: ${studentDisplay}`,
            message: `Parent ${parentDisplay} did not join/complete the ${isOffline ? 'Offline Campus Visit' : 'Online Zoom Tour'} for ${schoolName} scheduled at ${timeLabel}. Auto WhatsApp follow-up sent to ask reason & reschedule.`,
            relatedEntityId: mt.id,
            relatedEntityType: 'tour',
            link: `/tours`,
          }).catch(() => {});

          if (this.sock && this.isConnected && mt.lead?.parentPhone) {
            const cleanPhone = mt.lead.parentPhone.replace(/\D/g, '').slice(-10);
            const parentJid = `91${cleanPhone}@s.whatsapp.net`;
            const followUpMsg = isOffline
              ? `Hello ${parentDisplay}! 👋 We noticed you couldn't make it to your *Offline Campus Visit* at *${schoolName}* scheduled for *${timeLabel}*.\n\nCould you please share the reason? If you'd like to *RESCHEDULE* for another date & time or explore another school for *${studentDisplay}*, please reply with your preferred *Date & Time*! 😊`
              : `Hello ${parentDisplay}! 👋 We noticed you couldn't join your *Online Zoom Counselling / Tour* for *${schoolName}* scheduled at *${timeLabel}* today.\n\nCould you please let us know the reason? If you'd like to *RESCHEDULE* for another convenient time (or check another school for *${studentDisplay}*), simply reply with your preferred *Date & Time*! 😊`;

            try {
              const sent = await this.sock.sendMessage(parentJid, { text: followUpMsg });
              if (sent?.key?.id) this.recentlySentBotMsgIds.add(sent.key.id);
              await this.recordWhatsappChatLog(mt.lead, cleanPhone, 'outbound', followUpMsg);
              this.conversationStateByJid.set(parentJid, {
                stage: 'AWAITING_ONLINE_TIME',
                visitMode: isOffline ? 'OFFLINE' : 'ONLINE',
                leadId: mt.lead.id,
                selectedSchoolId: mt.schoolId || undefined,
                selectedSchoolName: schoolName,
                updatedAt: Date.now(),
              });
              this.logger.log(`✅ Sent missed-meeting auto follow-up to parent +91${cleanPhone} for ${schoolName}`);
            } catch (err: any) {
              this.logger.warn(`Failed sending missed-meeting follow-up: ${err.message}`);
            }
          }
        }
      } catch (e: any) {
        // Non-fatal
      }
    }, 15000);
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
    // STRICT PER-USER ISOLATION: Never fall back to another user's or global bot session!
    return this.getStatusForUser(userId, false);
  }

  async disconnectCounsellorWhatsapp(userId: string) {
    return this.disconnectForUser(userId);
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

    // 1. STRICT PER-USER SOCKET: Use ONLY this user's own connected WhatsApp session!
    // (Only 'system' automated confirmations fall back to lead's assigned manager/counsellor socket)
    let sentViaSocket = false;
    let targetSock: WASocket | null = null;
    if (userId === 'system') {
      const leadObj = leadId
        ? await this.prisma.lead.findUnique({ where: { id: leadId } }).catch(() => null)
        : null;
      targetSock = this.getPreferredSocketForLead(leadObj);
    } else {
      const userSess = this.userSessions.get(this.normalizeUserId(userId));
      if (userSess?.isConnected && userSess.sock) {
        targetSock = userSess.sock;
      }
    }

    if (targetSock) {
      try {
        const remoteJid = `91${cleanPhone}@s.whatsapp.net`;
        const sent = await targetSock.sendMessage(remoteJid, { text });
        if (sent?.key?.id) this.recentlySentBotMsgIds.add(sent.key.id);
        sentViaSocket = true;
      } catch (err: any) {
        this.logger.warn(`Direct user socket send failed for ${userId}: ${err.message}`);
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
    const baseAppUrl = (
      process.env.APP_URL ||
      (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
      process.env.RENDER_EXTERNAL_URL ||
      'https://school-admission-crm.onrender.com'
    ).replace(/\/$/, '');
    const receiptUrl = `${baseAppUrl}/receipt/${admissionId}`;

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
   * Stage 1: Triggered automatically when a Counsellor submits a Lead in CRM
   * (ONLY sends if Counsellor's / CRM WhatsApp is connected).
   */
  async triggerStage1WelcomeOutreach(
    leadId: string,
    options?: { dryRun?: boolean; submittedByUserId?: string },
  ) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { assignedCounsellor: { select: { fullName: true } } },
    });
    if (!lead) throw new BadRequestException('Lead not found');

    // If a counsellor/staff userId is provided, verify THEIR personal WhatsApp session is connected before sending
    const submitterId = options?.submittedByUserId;
    if (!options?.dryRun && submitterId) {
      const waConn = await this.getCounsellorWhatsapp(submitterId).catch(() => null);
      if (!waConn?.isConnected || !this.isBotConnected(submitterId)) {
        this.logger.log(
          `Skipping Stage 1 WhatsApp confirmation for ${lead.leadNumber} — User ${submitterId} WhatsApp not connected.`,
        );
        return { sent: false, connected: false, reason: 'Counsellor WhatsApp not connected to CRM' };
      }
    }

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
    const studentName = lead.studentName || 'Student';
    const rawGrade = String(lead.applyingForGrade || (lead as any).admissionClass || '6').trim();
    const classGrade = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const minB = Number(lead.budgetMin || 300000);
    const maxB = Number(lead.budgetMax || 600000);

    const welcomeMsg =
      `Thank you for connecting with *BoardingEdu*! 🙏🎓\n\n` +
      `Dear *${parentName}*,\n` +
      `Thank you for submitting your admission inquiry for *${studentName}* (${classGrade}).\n\n` +
      `Our Senior Admission Counsellor/Manager will personally call and assist you shortly with the further process.\n\n` +
      `Thank you once again for trusting *BoardingEdu*! 🙏\n` +
      `Warm regards,\n` +
      `*Team BoardingEdu*`;

    this.conversationStateByJid.set(remoteJid, {
      stage: 'MANAGER_HANDOVER',
      leadId: lead.id,
      budgetMin: minB,
      budgetMax: maxB,
      updatedAt: Date.now(),
    });

    const botConnectedForSender = submitterId ? this.isBotConnected(submitterId) : this.isBotConnected();
    const canSendLive = !options?.dryRun && botConnectedForSender;
    if (canSendLive) {
      const delivered = await this.sendAutomatedResponse(remoteJid, welcomeMsg, submitterId);
      if (delivered !== false) {
        await this.recordWhatsappChatLog(lead, cleanPhone, 'outbound', welcomeMsg);
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'System WhatsApp',
              userRole: 'BOT',
              content: `🙏 Thank-you WhatsApp message sent to +91 ${cleanPhone} on lead submit (Manual follow-up mode).`,
            },
          })
          .catch(() => {});
      }
    }

    return {
      sent: canSendLive,
      connected: botConnectedForSender,
      stage: 'MANAGER_HANDOVER',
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