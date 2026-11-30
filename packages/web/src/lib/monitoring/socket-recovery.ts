import { monitoringClientEvents, monitoringServerEvents } from '@cove/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';
import type { Socket } from 'socket.io-client';

type MonitoringAuth = Pick<SupabaseClient['auth'], 'getSession' | 'onAuthStateChange'>;
type Recovery = { wake(): void; dispose(): void; synchronized(): void };
const owners = new WeakMap<Socket, Recovery>();

/** Scope retries locally. The gateway verifies the token on every handshake. */
function sessionKey(token: string) {
  const claims = decodeJwt(token);
  return typeof claims.session_id === 'string' ? JSON.stringify([claims.sub, claims.session_id]) : token;
}

export function attachMonitoringRecovery(socket: Socket, auth: MonitoringAuth) {
  let identity: string | undefined;
  let credential: string | null = null;
  let handshake: string | null = null;
  let pendingRenewal: string | null = null;
  let refused: string | null = null;
  let replacement: string | null = null;
  let recovering = false;
  let disposed = false;
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let readFailures = 0;

  const wake = () => {
    // active includes both the initial handshake and Socket.IO's transport backoff.
    if (disposed || retryTimer !== undefined || socket.active || !navigator.onLine || !credential || credential === refused) return;
    socket.connect();
  };
  const observeToken = (token: string) => {
    const key = sessionKey(token);
    if (identity !== undefined && identity !== key) {
      closeMonitoringSocket(socket);
      return false;
    }
    identity = key;
    credential = token;
    return true;
  };

  const renewConnected = () => {
    const token = credential;
    if (disposed || !socket.connected || !token || token === handshake || token === pendingRenewal) return;
    const attempt = generation;
    pendingRenewal = token;
    socket.timeout(5_000).emit(monitoringClientEvents.renewSession, { token }, (error: Error | null, accepted: boolean) => {
      if (disposed || generation !== attempt || pendingRenewal !== token) return;
      pendingRenewal = null;
      if (!error && accepted) {
        if (replacement === handshake) replacement = token;
        handshake = token;
      }
    });
  };

  const renewalDue = () => {
    const attempt = generation;
    const previous = credential;
    // Read once near expiry, including when the tab is idle in the background.
    // The shared Supabase session coordinates concurrent reads from teacher channels.
    void auth.getSession().then(({ data }) => {
      if (disposed || attempt !== generation || !data.session) return;
      if (credential !== previous && credential !== data.session.access_token) return;
      if (observeToken(data.session.access_token)) renewConnected();
    }, () => { /* Expiry falls back to the authenticated reconnect path. */ });
  };

  socket.auth = (send) => {
    const attempt = ++generation;
    const retryRead = () => {
      if (disposed || generation !== attempt) return;
      // A temporary session-store failure has not rejected a credential.
      // Release this pending handshake and back off even if input continues.
      socket.disconnect();
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(readFailures++, 5));
      retryTimer = setTimeout(() => { retryTimer = undefined; wake(); }, delay * (0.75 + Math.random() / 2));
    };
    void auth.getSession().then(({ data, error }) => {
      if (disposed || generation !== attempt) return;
      if (error && (error.name === 'AuthRetryableFetchError' || (error.status ?? 0) >= 500)) {
        retryRead();
        return;
      }
      const token = data.session?.access_token ?? null;
      if (!token || !observeToken(token)) {
        if (!disposed) closeMonitoringSocket(socket);
        return;
      }
      readFailures = 0;
      handshake = token;
      if (recovering) replacement = token;
      send({ token });
    }, retryRead);
  };

  const disconnected = (reason: string) => {
    generation++;
    pendingRenewal = null;
    if (reason !== 'io server disconnect') return;
    if (replacement && replacement === handshake) refused = replacement;
    recovering = true;
    queueMicrotask(wake);
  };
  const failed = () => {
    if (socket.active) return;
    refused = handshake;
    recovering = true;
    queueMicrotask(wake); // A renewal may have arrived while the handshake was in flight.
  };
  const offline = () => {
    // A browser can keep an open WebSocket or a native retry timer while
    // reporting offline. Rejoin with current credentials when it comes back.
    generation++;
    socket.disconnect();
  };
  const visible = () => { if (!document.hidden) wake(); };
  const signals = ['online', 'pageshow', 'pointerdown', 'keydown'] as const;
  const dispose = () => {
    disposed = true;
    generation++;
    clearTimeout(retryTimer);
    subscription.unsubscribe();
    window.removeEventListener('offline', offline);
    for (const event of signals) window.removeEventListener(event, wake, true);
    document.removeEventListener('visibilitychange', visible);
    socket.off('connect', renewConnected);
    socket.off(monitoringServerEvents.sessionRenewalDue, renewalDue);
    socket.off('connect_error', failed);
    socket.off('disconnect', disconnected);
  };
  owners.set(socket, { wake, dispose, synchronized: () => { replacement = null; recovering = false; } });
  socket.on('connect', renewConnected);
  socket.on(monitoringServerEvents.sessionRenewalDue, renewalDue);
  socket.on('connect_error', failed);
  socket.on('disconnect', disconnected);
  window.addEventListener('offline', offline);
  for (const event of signals) window.addEventListener(event, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', visible);
  const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
    if (disposed) return;
    if (event === 'SIGNED_OUT') {
      closeMonitoringSocket(socket);
    } else if (session && observeToken(session.access_token)) {
      // Supabase emits these notifications while holding its session lock.
      queueMicrotask(() => { wake(); renewConnected(); });
    }
  });
}

export function wakeMonitoringSocket(socket: Socket) { owners.get(socket)?.wake(); }

export function monitoringSynchronized(socket: Socket) { owners.get(socket)?.synchronized(); }

export function closeMonitoringSocket(socket: Socket) {
  owners.get(socket)?.dispose();
  owners.delete(socket);
  socket.close();
}
