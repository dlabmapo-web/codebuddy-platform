import { afterEach, describe, expect, it, vi } from 'vitest';
import { retryMonitoringCommand } from './retry-command';
import type { MonitoringAckResult } from './types';

afterEach(() => vi.useRealTimers());

describe('monitoring command recovery', () => {
  it('recovers a temporarily unavailable student only when watch-start opts in', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const send = vi.fn(reply => reply(++attempts < 3
      ? { ok: false, eventId: 'x', code: 'MONITORING_STUDENT_UNAVAILABLE' }
      : { ok: true, eventId: 'x', data: 'attached' }));
    const onResult = vi.fn();
    const onRetry = vi.fn();
    retryMonitoringCommand({ send, onResult, onRetry, retryUnavailableStudent: true });
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(3);
    expect(onResult).toHaveBeenCalledExactlyOnceWith({ ok: true, eventId: 'x', data: 'attached' });
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ code: 'MONITORING_STUDENT_UNAVAILABLE' }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['MONITORING_STUDENT_UNAVAILABLE', 'MONITORING_ACCESS_DENIED', 'MONITORING_REFRESH_REQUIRED'] as const)(
    'bounds opt-in retries and respects terminal refusal %s', async code => {
      vi.useFakeTimers();
      const send = vi.fn(reply => reply({ ok: false, eventId: 'x', code }));
      const onResult = vi.fn();
      retryMonitoringCommand({ send, onResult, onRetry: vi.fn(), retryUnavailableStudent: true });
      await vi.runAllTimersAsync();
      expect(send).toHaveBeenCalledTimes(code === 'MONITORING_STUDENT_UNAVAILABLE' ? 4 : 1);
      expect(onResult).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('recovers an unanswered sync without a socket reconnect and ignores its late ack', async () => {
    vi.useFakeTimers();
    const replies: ((ack: MonitoringAckResult<string>) => void)[] = [];
    const onResult = vi.fn();
    const onRetry = vi.fn();
    retryMonitoringCommand<string>({ send: (reply) => replies.push(reply), onResult, onRetry });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(replies).toHaveLength(2);
    replies[0]({ ok: true, eventId: 'old', data: 'stale' });
    expect(onResult).not.toHaveBeenCalled();
    replies[1]({ ok: true, eventId: 'new', data: 'current' });
    expect(onResult).toHaveBeenCalledExactlyOnceWith({ ok: true, eventId: 'new', data: 'current' });
    expect(onRetry).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds outage retries and reports exhaustion for a manual retry', async () => {
    vi.useFakeTimers();
    const send = vi.fn((reply) => reply({ ok: false, eventId: 'x', code: 'MONITORING_REALTIME_UNAVAILABLE' }));
    const onResult = vi.fn();
    retryMonitoringCommand({ send, onResult, onRetry: vi.fn() });
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(4);
    expect(onResult).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['MONITORING_ACCESS_DENIED', 'MONITORING_REFRESH_REQUIRED', 'MONITORING_STUDENT_UNAVAILABLE'] as const)(
    'does not retry %s', async (code) => {
      vi.useFakeTimers();
      const send = vi.fn((reply) => reply({ ok: false, eventId: 'x', code }));
      const onResult = vi.fn();
      retryMonitoringCommand({ send, onResult, onRetry: vi.fn() });
      await vi.runAllTimersAsync();
      expect(send).toHaveBeenCalledOnce();
      expect(onResult).toHaveBeenCalledOnce();
    },
  );

  it('resynchronizes an open watch after a prolonged outage without a click', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const send = vi.fn(reply => reply(++attempts <= 6
      ? { ok: false, code: 'MONITORING_REALTIME_UNAVAILABLE' }
      : { ok: true, data: 'ready' }));
    const onResult = vi.fn();
    retryMonitoringCommand({ send, onResult, onRetry: vi.fn(), keepRetrying: true });
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(7);
    expect(onResult).toHaveBeenCalledExactlyOnceWith({ ok: true, data: 'ready' });
  });

  it('cancels retries and late callbacks on navigation or a newer watch', async () => {
    vi.useFakeTimers();
    let reply!: (ack: MonitoringAckResult<string>) => void;
    const onResult = vi.fn();
    const send = vi.fn((ack) => { reply = ack; });
    const cancel = retryMonitoringCommand<string>({ send, onResult, onRetry: vi.fn() });
    cancel();
    reply({ ok: true, eventId: 'late', data: 'old exercise' });
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledOnce();
    expect(onResult).not.toHaveBeenCalled();
  });
});
