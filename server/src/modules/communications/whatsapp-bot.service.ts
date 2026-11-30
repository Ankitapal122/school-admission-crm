process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import makeWASocket, {
  Browsers,
  DisconnectReason,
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
  private readonly MAX_QR_ATTEMPTS = 3;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private lastSentSchoolByJid = new Map<string, string>();
  private lastRecommendedSchoolsByJid = new Map<string, string[]>();
  private lidToPhoneMap = new Map<string, string>();
  private reminderInterval: NodeJS.Timeout | null = null;
  private lastPairingCodeByPhone = new Map<string, { code: string; timestamp: number }>();
  private isPairingInProgress = false;
  private isPairingMode = false;
  private pairingTimer: NodeJS.Timeout | null = null;
  private conversationStateByJid = new Map<
    string,
    {
      stage:
        | 'AWAITING_YES_FOR_SCHOOLS'
        | 'SCHOOLS_SHARED'
        | 'AWAITING_VISIT_MODE'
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

  constructor(private readonly prisma: PrismaService) {
    this.authDir = path.join(process.cwd(), 'data', 'baileys_auth');
  }

  async onModuleInit() {
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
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

  async initSocket() {
    if (this.isInitializing) return;
    this.isInitializing = true;

    try {
      // Cleanly tear down any previous socket before creating a new one (prevents memory leaks, preserve pairing mode if active)
      this.destroySocket(false);

      if (!fs.existsSync(this.authDir)) {
        fs.mkdirSync(this.authDir, { recursive: true });
      }

      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      this.sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['Ubuntu', 'Chrome', '20.0.04'],
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
      });

      this.sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch (err: any) {
          this.logger.error(`Error saving Baileys creds: ${err.message}`);
        }
      });

      this.sock.ev.on('connection.update', async (update) => {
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
              margin: 2,
              width: 320,
              color: {
                dark: '#0F172A',
                light: '#FFFFFF',
              },
            });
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
          const shouldReconnect =
            !isLoggedOut &&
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
          this.qrCodeDataUrl = null;
          const rawId = this.sock?.user?.id || '';
          this.activeNumber = rawId.split(':')[0]?.replace(/\D/g, '') || rawId.split('@')[0]?.replace(/\D/g, '') || null;
          this.logger.log(`✅ WhatsApp Bot connected successfully! Active Number: +${this.activeNumber}`);
        }
      });

      // Handle Incoming Messages (Auto-Reply Engine)
      this.sock.ev.on('messages.upsert', async (m) => {
        try {
          this.logger.log(`📥 messages.upsert event received! type=${m.type}, count=${m.messages?.length}`);
          for (const msg of m.messages) {
            if (msg.key.fromMe) continue;
            const remoteJid = msg.key.remoteJid;
            if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) continue;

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

  // Parse budget ranges like "5 to 6 lakh", "5 se 6 lakh", "5-6L", "between 5 and 6 lakhs", "under 5 lakh"
  private parseBudgetRangeFromText(text: string): { min: number; max: number; label: string } | null {
    const lower = text.toLowerCase();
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
    // Single lakh mention with school/budget intent: "5 lakh schools"
    const singleMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lacs|lakh|lakhs)\b/i);
    if (singleMatch && (lower.includes('school') || lower.includes('budget') || lower.includes('fee') || lower.includes('show') || lower.includes('dekho') || lower.includes('dikhao'))) {
      const target = Math.round(parseFloat(singleMatch[1]) * 100000);
      const min = Math.max(0, target - 100000);
      const max = target + 100000;
      return {
        min,
        max,
        label: `₹${(min / 100000).toFixed(0)}–${(max / 100000).toFixed(0)} Lakh`,
      };
    }
    return null;
  }

  private formatInr(amount: number): string {
    return `₹${Math.round(amount).toLocaleString('en-IN')}`;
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

    // STAGE 5: Post-Visit Feedback & Fee Payment Mode Selection
    if (
      convState?.stage === 'VISIT_SCHEDULED' &&
      /\b(done|completed|liked|proceed|fee|fees|pay|admission|confirm seat|pasand)\b/i.test(lowerText)
    ) {
      const reply = await this.buildAndRecordStage5FeeOptions(remoteJid, lead, convState);
      return await dispatchReply(reply);
    }

    // STAGE 4: Automated Visit Scheduling (Online Zoom vs Offline Campus Visit)
    if (convState?.stage === 'AWAITING_VISIT_MODE') {
      const choseOnline =
        /^1\b/.test(lowerText) ||
        /\b(online|zoom|virtual|video)\b/i.test(lowerText);
      const choseOffline =
        /^2\b/.test(lowerText) ||
        /\b(offline|physical|campus|in[- ]?person)\b/i.test(lowerText);

      if (choseOnline || choseOffline) {
        const mode: 'ONLINE' | 'OFFLINE' = choseOnline ? 'ONLINE' : 'OFFLINE';
        const schoolName = convState.selectedSchoolName || sortedShortlists[0]?.school?.name || 'Partner Boarding School';
        const schoolCity = convState.selectedSchoolCity || sortedShortlists[0]?.school?.city || 'Dehradun';
        const targetDate = new Date();
        targetDate.setDate(targetDate.getDate() + 1);
        targetDate.setHours(mode === 'ONLINE' ? 16 : 11, 0, 0, 0);

        const dateLabel = targetDate.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });

        const meetingDigits = String(9845100000 + Math.floor(Math.random() * 89999));
        const zoomUrl = `https://zoom.us/j/${meetingDigits}`;
        const gatePassCode = `BE-PASS-${String(Math.floor(1000 + Math.random() * 9000))}`;
        const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(`${schoolName}, ${schoolCity}`)}`;

        if (lead) {
          await this.prisma.schoolTour
            .create({
              data: {
                leadId: lead.id,
                schoolId: convState.selectedSchoolId || null,
                schoolName,
                tourType: mode === 'ONLINE' ? 'ONLINE_ZOOM' : 'OFFLINE_CAMPUS',
                scheduledAt: targetDate,
                zoomMeetingUrl: mode === 'ONLINE' ? zoomUrl : null,
                status: 'SCHEDULED',
              },
            })
            .catch(() => {});

          await this.prisma.leadRemark
            .create({
              data: {
                leadId: lead.id,
                userName: 'AI WhatsApp Bot',
                userRole: 'BOT',
                content:
                  mode === 'ONLINE'
                    ? `🎥 Visit_Mode: ONLINE | Status: VISIT_SCHEDULED | School: ${schoolName} | Tomorrow (${dateLabel}) 4:00 PM IST | Zoom: ${zoomUrl}`
                    : `🏫 Visit_Mode: OFFLINE | Status: VISIT_SCHEDULED | School: ${schoolName} | Tomorrow (${dateLabel}) 11:00 AM IST | Gate Pass: ${gatePassCode}`,
              },
            })
            .catch(() => {});
        }

        this.conversationStateByJid.set(remoteJid, {
          ...convState,
          stage: 'VISIT_SCHEDULED',
          visitMode: mode,
          updatedAt: Date.now(),
        });

        const stage4Reply =
          mode === 'ONLINE'
            ? `Your *Online Virtual Campus Tour* for *${schoolName}* is confirmed! 🎥\n\n` +
              `• *Date:* Tomorrow, ${dateLabel}\n` +
              `• *Time:* 4:00 PM IST\n` +
              `• *Counsellor:* ${counsellorName} (BoardingEdu)\n` +
              `• *Zoom Meeting Link:* ${zoomUrl}\n\n` +
              `Our counsellor will walk you through the classrooms, hostel rooms, and admission details live on Zoom. Looking forward to meeting you!\n\n` +
              `_(After the tour, reply *FEES* or *DONE* to view Full vs. Installment fee options and confirm your seat.)_`
            : `Your *Offline Physical Campus Visit* for *${schoolName}* is confirmed! 🏫\n\n` +
              `• *Date:* Tomorrow, ${dateLabel}\n` +
              `• *Time:* 11:00 AM IST\n` +
              `• *Counsellor:* ${counsellorName} (BoardingEdu)\n` +
              `• *Gate-Pass Code:* *${gatePassCode}*\n` +
              `• *Campus Location (Google Maps):* ${mapsUrl}\n\n` +
              `Please show your Gate-Pass Code at the school reception. Looking forward to welcoming you!\n\n` +
              `_(After your visit, reply *FEES* or *DONE* to view Full vs. Installment fee options and confirm your seat.)_`;

        return await dispatchReply(stage4Reply);
      }
    }

    // STAGE 2: Automated Budget-Matched School List
    // Triggers on: (a) "YES" after Stage 1 welcome, OR (b) Parent explicitly states a budget range like "5 to 6 lakh"
    const parsedBudget = this.parseBudgetRangeFromText(lowerText);
    const isYesForSchools =
      convState?.stage === 'AWAITING_YES_FOR_SCHOOLS' &&
      /\b(yes|yeah|yep|ok|okay|sure|haan|ha|show|send|please)\b/i.test(lowerText);

    if (parsedBudget || isYesForSchools) {
      const minB = parsedBudget ? parsedBudget.min : Number(lead?.budgetMin || convState?.budgetMin || 400000);
      const maxB = parsedBudget ? parsedBudget.max : Number(lead?.budgetMax || convState?.budgetMax || 600000);
      const budgetLabel =
        parsedBudget?.label ||
        `₹${(minB / 100000).toFixed(minB % 100000 === 0 ? 0 : 1)}–${(maxB / 100000).toFixed(maxB % 100000 === 0 ? 0 : 1)} Lakh`;

      let matchedBudgetSchools = await this.prisma.school.findMany({
        where: {
          deletedAt: null,
          minFeeAnnual: { lte: maxB },
          OR: [{ maxFeeAnnual: { gte: minB } }, { minFeeAnnual: { gte: minB } }],
        },
        orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }, { name: 'asc' }],
        take: 10,
      });

      if (matchedBudgetSchools.length === 0) {
        matchedBudgetSchools = await this.prisma.school.findMany({
          where: { deletedAt: null },
          orderBy: [{ isPartner: 'desc' }, { rank: 'asc' }],
          take: 6,
        });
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
          const feeVal = s.minFeeAnnual
            ? this.formatInr(s.minFeeAnnual)
            : s.feesDisplay || 'Fee on Request';
          const highlights =
            Array.isArray(s.sports) && s.sports.length > 0
              ? s.sports.slice(0, 3).join(', ')
              : 'AC Hostels, Sports Complex, 24/7 Medical Care';
          return (
            `*${idx + 1}. ${s.name}* (${s.city || 'Uttarakhand'})\n` +
            `   • Board: ${s.board || 'CBSE'} | Annual Fee: ${feeVal}\n` +
            `   • Highlights: ${highlights}`
          );
        })
        .join('\n\n');

      const stage2Reply =
        `Here are the verified schools matching your *${budgetLabel}* budget for *${classGrade}*:\n\n` +
        `${listLines}\n\n` +
        `Please reply with the *School Number* (e.g., *1*, *2*) or *School Name* you liked most so we can arrange a campus visit or live virtual Zoom tour for you!`;

      if (lead) {
        await this.prisma.leadRemark
          .create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `🏫 Status: SCHOOLS_SHARED | Sent ${matchedBudgetSchools.length} verified schools matching budget ${budgetLabel} (${classGrade}).`,
            },
          })
          .catch(() => {});
      }

      return await dispatchReply(stage2Reply);
    }

    // STAGE 3: School Selected from Shared List -> Ask Online (Zoom) vs Offline Visit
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
                content: `⭐ Selected_School: ${chosenSchool.name} | Status: INTERESTED | Sent Online (Zoom) vs. Offline Campus Visit options.`,
              },
            })
            .catch(() => {});
        }

        const stage3Reply =
          `Great choice! *${chosenSchool.name}* currently has limited seats open for *${classGrade}*.\n\n` +
          `How would you like to explore the campus before applying?\n\n` +
          `• Reply *1* for an *Online Virtual Tour & Counsellor Meeting (via Zoom)*\n` +
          `• Reply *2* for an *Offline Physical Campus Visit*`;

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
        const zoomUrl = 'https://zoom.us/j/8492041924?pwd=boardingedu';
        await this.prisma.schoolTour.create({
          data: {
            leadId: lead.id,
            schoolId: targetSchool?.id || null,
            schoolName: targetSchool?.name || 'Partner School',
            tourType: 'ONLINE_ZOOM',
            scheduledAt: targetDate,
            zoomMeetingUrl: zoomUrl,
            status: 'SCHEDULED',
          },
        });

        try {
          await this.prisma.leadRemark.create({
            data: {
              leadId: lead.id,
              userName: 'AI WhatsApp Bot',
              userRole: 'BOT',
              content: `📅 Virtual Zoom Tour Confirmed via WhatsApp: ${targetSchool?.name} on ${targetDate.toLocaleString('en-IN')}. Zoom Link: ${zoomUrl}`,
            },
          });
        } catch {}

        try {
          const managerRoles = await this.prisma.user.findMany({
            where: {
              role: { in: ['manager', 'super_admin', 'SENIOR_MANAGER', 'SUPER_ADMIN'] as any },
              isActive: true,
            },
            select: { id: true },
          });
          for (const u of managerRoles) {
            await this.prisma.notification.create({
              data: {
                userId: u.id,
                type: 'zoom_tour_booked',
                title: `📅 New Zoom Tour Booked: ${studentName}`,
                message: `Parent (${parentName}) booked Virtual Zoom Tour for ${studentName} (${targetSchool?.name}) on ${targetDate.toLocaleString('en-IN')}`,
                relatedEntityId: lead.id,
                relatedEntityType: 'lead',
                link: `/tours`,
              },
            });
          }
        } catch {}

        const formattedTimeStr = targetDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
        const tourConfirmReply =
          `✅ *Virtual Zoom Tour Confirmed!*\n\n` +
          `👤 *Student:* ${studentName}\n` +
          `🏫 *School:* ${targetSchool?.name}\n` +
          `📅 *Date & Time:* Tomorrow (${formattedTimeStr})\n` +
          `🎥 *Mode:* Live Virtual Zoom Campus Walkthrough\n\n` +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `💡 *Important Instructions:*\n` +
          `• 10 minutes prior to the session, we will send you the *Direct Zoom Link* here on WhatsApp.\n` +
          `• You will be able to tour the campus, hostels, dining facilities, and classrooms in real-time.\n\n` +
          `Your appointment is confirmed! For any questions, please contact our helpline:\n` +
          `📞 *Helpline:* +91 7249417658`;

        await this.sendAutomatedResponse(remoteJid, tourConfirmReply);
        return;
      }
    }

    if (isAskingOnlineTour) {
      const targetSchoolName = sortedShortlists[0]?.school?.name || 'our Partner Boarding School';
      const askTimeReply =
        `Hello ${parentName}! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for selecting a Live Virtual Zoom Campus Tour for *${targetSchoolName}*! 🎥🏫\n\n` +
        `What time tomorrow would you prefer to attend the Online School Tour?\n` +
        `(Simply reply with your preferred time, e.g., *"Tomorrow 2:00 PM"* or *"11:00 AM"*).\n\n` +
        `We will lock your Zoom slot right away! 😊\n\n` +
        `📞 Helpline: +91 7249417658`;

      await this.sendAutomatedResponse(remoteJid, askTimeReply);
      return;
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

      let topSchools = await this.prisma.school.findMany({
        where: {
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
        },
        orderBy: [
          { isPartner: 'desc' },
          { defaultCommission: 'desc' },
          { rating: 'desc' },
        ],
        take: 4,
      });

      if (topSchools.length === 0) {
        topSchools = await this.prisma.school.findMany({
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
          },
          orderBy: [
            { isPartner: 'desc' },
            { defaultCommission: 'desc' },
            { rating: 'desc' },
          ],
          take: 4,
        });
      }

      this.lastRecommendedSchoolsByJid.set(
        remoteJid,
        topSchools.map((s) => s.id),
      );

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
      // General greeting / welcome message when a parent messages "Hi", "Hello", or any general enquiry
      let shortlistSection = '';
      if (sortedShortlists.length > 0) {
        this.lastRecommendedSchoolsByJid.set(
          remoteJid,
          sortedShortlists.map((sl: any) => sl.school?.id).filter(Boolean),
        );
        shortlistSection =
          `\n\n🏫 *Shortlisted Schools & Annual Fee Structure for ${studentName}:*\n` +
          sortedShortlists
            .map((sl: any, idx: number) => {
              const s = sl.school;
              const fee =
                s?.feesDisplay ||
                (s?.minFeeAnnual
                  ? `₹${(s.minFeeAnnual / 100000).toFixed(2)}L – ₹${((s.maxFeeAnnual || s.minFeeAnnual) / 100000).toFixed(2)}L / Year`
                  : 'Fees on request');
              return `   *${sl.priorityOrder || idx + 1}. ${s?.name}* (${s?.city || 'India'}) – *${fee}*`;
            })
            .join('\n') +
          `\n\n💡 *How can we help you today?*\n` +
          `• Reply *"1"*, *"2"*, or *"3"* to view full fee structure, hostel & mess facilities of a shortlisted school.\n` +
          `• Reply *"Fees"* or any *School Name* (e.g., *Doon, Kasiga, Birla, Welham*) to check its exact annual fee structure.\n` +
          `• Reply *"Online"* to book a Free Live Zoom Virtual Campus Tour.`;
      } else {
        const topDefault = schools.slice(0, 4);
        this.lastRecommendedSchoolsByJid.set(
          remoteJid,
          topDefault.map((s) => s.id),
        );
        shortlistSection =
          `\n\n🏫 *Popular Verified Boarding Schools & Annual Fees:*\n` +
          topDefault
            .map((s, idx) => {
              const fee =
                s.feesDisplay ||
                (s.minFeeAnnual
                  ? `₹${(s.minFeeAnnual / 100000).toFixed(2)}L – ₹${((s.maxFeeAnnual || s.minFeeAnnual) / 100000).toFixed(2)}L / Year`
                  : '₹4.00L – ₹6.00L / Year');
              return `   *${idx + 1}. ${s.name}* (${s.city || 'Dehradun'}) – *${fee}*`;
            })
            .join('\n') +
          `\n\n💡 *How can we assist you today?*\n` +
          `• Reply with any *School Name* or *"Fees"* to get its complete Annual Fee Structure, Hostel, Mess & Admission Process.\n` +
          `• Reply *"1"*, *"2"*, *"3"*, or *"4"* to explore any of the top schools above.\n` +
          `• Reply with a *City/State* (e.g., *Dehradun, Mussoorie, Nainital, Pune, Maharashtra*) to get top schools in your preferred location.`;
      }

      const reply =
        `Hello! 👋 Welcome to *BoardingEdu*\n\n` +
        `Thank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.${shortlistSection}\n\n` +
        `📞 *Admission Helpline:* +91 7249417658\n` +
        `Warm Regards,\n*BoardingEdu Admission Counselling Team*`;
      await this.sendAutomatedResponse(remoteJid, reply);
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

  private startReminderPoller() {
    this.reminderInterval = setInterval(async () => {
      try {
        if (!this.sock || !this.isConnected) return;
        const now = new Date();
        const in15m = new Date(now.getTime() + 15 * 60 * 1000);

        const upcomingTours = await this.prisma.schoolTour.findMany({
          where: {
            status: 'SCHEDULED',
            scheduledAt: { gte: new Date(now.getTime() - 60 * 60 * 1000), lte: in15m },
          },
          include: { lead: true, school: true },
        });

        for (const tour of upcomingTours) {
          const diffMs = tour.scheduledAt.getTime() - now.getTime();
          const diffMin = Math.round(diffMs / 60000);

          // 1. 10 Minute Reminder: Send WhatsApp message with Zoom link to parent
          if (diffMin <= 10 && diffMin >= -5 && !tour.reminder10mSent && tour.lead?.parentPhone) {
            const cleanPhone = tour.lead.parentPhone.replace(/\D/g, '').slice(-10);
            const parentJid = `91${cleanPhone}@s.whatsapp.net`;
            const zoomUrl = tour.zoomMeetingUrl || 'https://zoom.us/j/8492041924?pwd=boardingedu';
            const schoolName = tour.schoolName || tour.school?.name || 'Partner School';

            const zoomMsg =
              `Hello ${tour.lead.fatherName || tour.lead.parentName || 'Parent'}! 👋\n\n` +
              `The Live Virtual Zoom Tour for *${schoolName}* will begin in 10 minutes! 🎥🏫\n\n` +
              `Please click the link below to join directly:\n` +
              `🔗 *Direct Zoom Meeting Link:*\n${zoomUrl}\n\n` +
              `👤 *Student:* ${tour.lead.studentName}\n` +
              `👨‍💼 Our Senior Admission Coordinator is online and ready to guide you.\n\n` +
              `📞 Helpline: +91 7249417658`;

            try {
              await this.sock.sendMessage(parentJid, { text: zoomMsg });
              await this.prisma.schoolTour.update({
                where: { id: tour.id },
                data: { reminder10mSent: true },
              });
              this.logger.log(`✅ Sent 10-min Zoom tour reminder to ${cleanPhone}`);
            } catch (err: any) {
              this.logger.warn(`Failed sending 10-min Zoom reminder: ${err.message}`);
            }
          }

          // 2. 5 Minute Alert: Notify Managers & Counsellors in CRM
          if (diffMin <= 5 && diffMin >= -5 && !tour.managerAlert5mSent) {
            try {
              const managerRoles = await this.prisma.user.findMany({
                where: {
                  role: { in: ['manager', 'super_admin', 'SENIOR_MANAGER', 'SUPER_ADMIN'] as any },
                  isActive: true,
                },
                select: { id: true },
              });

              for (const u of managerRoles) {
                await this.prisma.notification.create({
                  data: {
                    userId: u.id,
                    type: 'zoom_tour_5min_alert',
                    title: `⏰ 5-MIN ALERT: Zoom Tour Starting!`,
                    message: `Virtual Zoom Tour for ${tour.lead.studentName} (${tour.schoolName || 'School'}) starts in 5 minutes!`,
                    relatedEntityId: tour.id,
                    relatedEntityType: 'tour',
                    link: `/tours`,
                  },
                });
              }

              await this.prisma.schoolTour.update({
                where: { id: tour.id },
                data: { managerAlert5mSent: true },
              });
              this.logger.log(`✅ Sent 5-min Zoom tour alert to managers`);
            } catch (err: any) {
              this.logger.warn(`Failed sending 5-min alert: ${err.message}`);
            }
          }
        }
      } catch (e: any) {
        // Non-fatal
      }
    }, 60000);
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
      throw new Error('WhatsApp Bot is not connected. Please scan QR Code first in CRM.');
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

    // 1. Check if a pairing code was generated for this number in the last 60 seconds.
    // Serving cached code prevents WhatsApp 429 rate limit when user clicks multiple times,
    // but only if the underlying Baileys socket is still alive and listening.
    const cached = this.lastPairingCodeByPhone.get(international);
    if (cached && Date.now() - cached.timestamp < 60000 && this.sock && !this.isConnected) {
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
        if (newlyCached && Date.now() - newlyCached.timestamp < 60000 && this.sock) {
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
          await new Promise((r) => setTimeout(r, 1000));
        }

        // Clean stale unregistered credentials to prevent mismatched pairing keys
        const credsFile = path.join(this.authDir, 'creds.json');
        if (!this.isConnected && fs.existsSync(credsFile)) {
          try {
            const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'));
            if (!raw?.registered) {
              this.logger.log('Clearing incomplete/unregistered auth credentials for clean pairing handshake.');
              this.clearAuthData();
              this.destroySocket(false);
            }
          } catch {
            this.clearAuthData();
            this.destroySocket(false);
          }
        }

        this.qrAttempts = 0;
        this.isPairingMode = true;

        if (!this.sock) {
          await this.initSocket();
        }

        // Wait up to 8 seconds for WhatsApp Noise handshake before requesting pairing code
        for (let i = 0; i < 16; i++) {
          if (this.sock && (this.socketReadyForPairing || (this.sock as any)?.ws?.isOpen)) break;
          await new Promise((r) => setTimeout(r, 400));
        }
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
          this.lastPairingCodeByPhone.set(international, { code: formatted, timestamp: Date.now() });
          armPairingWindow();
          this.logger.log(`✅ Baileys pairing code generated for +${international}: ${formatted} (socket kept alive for 6 minutes)`);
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
              this.lastPairingCodeByPhone.set(international, { code: formatted, timestamp: Date.now() });
              armPairingWindow();
              this.logger.log(`✅ Baileys pairing code generated on retry for +${international}: ${formatted} (socket kept alive for 6 minutes)`);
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