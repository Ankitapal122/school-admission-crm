import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private isReconnecting = false;
  private lastReconnectAt = 0;

  constructor() {
    super({
      transactionOptions: {
        maxWait: 15_000,
        timeout: 45_000,
      },
    });
  }

  async safeReconnect(): Promise<void> {
    if (this.isReconnecting) return;
    const now = Date.now();
    if (now - this.lastReconnectAt < 5000) return;
    this.isReconnecting = true;
    this.lastReconnectAt = now;
    try {
      console.warn('[PrismaService] Resetting stale database connection pool...');
      await this.$disconnect().catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
      await this.$connect();
      await this.$queryRaw`SELECT 1`;
      console.log('[PrismaService] Reconnected to PostgreSQL cleanly.');
    } catch (err: any) {
      console.error('[PrismaService] Reconnect attempt failed:', err?.message || err);
    } finally {
      this.isReconnecting = false;
    }
  }

  async executeWithRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
    let attempt = 0;
    while (attempt < maxRetries) {
      try {
        return await fn();
      } catch (err: any) {
        attempt++;
        const code = String(err?.code || '');
        const msg = String(err?.message || '');
        const isConnErr =
          ['P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(code) ||
          msg.includes('Server has closed the connection') ||
          msg.includes('Connection pool timeout') ||
          msg.includes('Timed out fetching a new connection') ||
          msg.includes("Can't reach database server") ||
          msg.includes('connection is closed') ||
          msg.includes('ECONNRESET');
        if (isConnErr && attempt < maxRetries) {
          console.warn(`[PrismaService] Transient DB connection drop (${code || 'conn'}). Reconnecting & retrying (attempt ${attempt}/${maxRetries})...`);
          await this.safeReconnect();
          continue;
        }
        throw err;
      }
    }
    return await fn();
  }

  private async ensureSequences(): Promise<void> {
    const seqs = [
      'seq_lead_id',
      'seq_school_code',
      'seq_app_id',
      'seq_commission_id',
      'seq_wa_log_id',
      'seq_call_log_id',
      'seq_lifecycle_log_id',
    ];
    for (const s of seqs) {
      await this.$executeRawUnsafe(`CREATE SEQUENCE IF NOT EXISTS ${s} START 1`).catch(() => {});
    }
  }

  onModuleInit() {
    // Non-blocking background DB warmup so HTTP port binds in ~2s on Render (prevents port-scan timeout)
    const connectWithRetry = async () => {
      let retries = 5;
      while (retries > 0) {
        try {
          await this.$connect();
          console.log('[PrismaService] Connected to PostgreSQL cleanly.');
          await this.ensureSequences().catch(() => {});
          break;
        } catch (err: any) {
          retries--;
          console.warn(`[PrismaService] Connect retry (${retries} left):`, err?.message || err);
          if (retries > 0) {
            await new Promise((r) => setTimeout(r, 2000));
          }
        }
      }
    };
    connectWithRetry().catch(() => {});

    // Keep connection warm every 45 seconds without overlapping reconnects
    this.keepAliveTimer = setInterval(async () => {
      if (this.isReconnecting) return;
      try {
        await this.$queryRaw`SELECT 1`;
      } catch {
        console.warn('[PrismaService] Keepalive ping failed. Resetting database pool...');
        await this.safeReconnect();
      }
    }, 45000);
  }

  async onModuleDestroy() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
    }
    await this.$disconnect();
  }
}
