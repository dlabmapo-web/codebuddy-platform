import type { SupabaseIdentity } from '../auth/auth.types.js';
import type { SupabaseAuthService } from '../auth/supabase-auth.service.js';

type Auth = Pick<SupabaseAuthService, 'verifyAccessToken' | 'watchAccessToken'>;

// Supabase getSession refreshes within its 90-second expiry margin. A
// server reminder also reaches running background tabs whose timers slowed.
const renewalLeadMs = 60_000;
const maxTimerMs = 2_147_483_647;

/** Credentials are process-local and never stored in Socket.IO recovery data. */
export class MonitoringCredential {
  private token: string;
  private expiresAt: number;
  private readonly stopWatching: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(
    private readonly auth: Auth,
    token: string,
    private readonly identity: SupabaseIdentity,
    private readonly remind: () => void,
    private readonly disconnect: () => void,
  ) {
    this.token = token;
    this.expiresAt = identity.accessTokenExpiresAt ?? 0;
    this.stopWatching = auth.watchAccessToken(() => this.token, disconnect, identity.authUserId);
    this.scheduleExpiry(false);
  }

  async renew(token: string): Promise<boolean> {
    if (this.stopped || Date.now() >= this.expiresAt || !this.identity.sessionId) return false;
    if (token === this.token) return true;
    let next: SupabaseIdentity;
    try { next = await this.auth.verifyAccessToken(token); } catch { return false; }
    if (this.stopped || Date.now() >= this.expiresAt || next.authUserId !== this.identity.authUserId ||
        next.sessionId !== this.identity.sessionId || !next.accessTokenExpiresAt) return false;
    if (token === this.token) return true;
    // Concurrent verifications can finish out of order.
    if (!Number.isFinite(next.accessTokenExpiresAt) || next.accessTokenExpiresAt <= this.expiresAt) return false;
    clearTimeout(this.timer);
    this.token = token;
    this.expiresAt = next.accessTokenExpiresAt;
    this.scheduleExpiry(false);
    return true;
  }

  // Both deadlines derive from verified expiry. Activity cannot extend them.
  private scheduleExpiry(reminded: boolean) {
    const remaining = this.expiresAt - Date.now();
    const delay = reminded ? remaining : remaining - renewalLeadMs;
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      if (Date.now() >= this.expiresAt) { this.disconnect(); return; }
      if (!reminded && this.expiresAt - Date.now() <= renewalLeadMs) {
        this.remind();
        this.scheduleExpiry(true);
      } else this.scheduleExpiry(reminded);
    }, Math.min(maxTimerMs, Math.max(0, delay)));
    this.timer.unref();
  }

  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.stopWatching();
  }
}
