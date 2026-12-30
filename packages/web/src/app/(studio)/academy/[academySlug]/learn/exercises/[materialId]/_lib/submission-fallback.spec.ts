// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSubmissionFallback } from './submission-fallback';

afterEach(() => vi.useRealTimers());

describe('createSubmissionFallback', () => {
  it('repeats only read recovery after quiet streams, within a finite bound', () => {
    vi.useFakeTimers();
    const fetchOnce = vi.fn();
    const fallback = createSubmissionFallback(fetchOnce, 15_000);

    fallback.touch();
    vi.advanceTimersByTime(15_000);
    fallback.touch();
    vi.advanceTimersByTime(30_000);

    expect(fetchOnce.mock.calls.length).toBeGreaterThan(1);
    vi.runAllTimers();
    expect(fetchOnce).toHaveBeenCalledTimes(36);
    expect(fetchOnce).toHaveBeenLastCalledWith(true);
  });

  it('slows down after 24 reads and signals the last read once', () => {
    vi.useFakeTimers();
    const read = vi.fn();
    const fallback = createSubmissionFallback(read, 15_000);
    fallback.lost();
    vi.advanceTimersByTime(232_000);
    expect(read).toHaveBeenCalledTimes(24);
    vi.advanceTimersByTime(29_999);
    expect(read).toHaveBeenCalledTimes(24);
    vi.advanceTimersByTime(1);
    expect(read).toHaveBeenCalledTimes(25);
    vi.runAllTimers();
    fallback.touch();
    vi.runAllTimers();
    expect(read.mock.calls.filter(([last]) => last)).toHaveLength(1);
  });

  it('measures inactivity from the latest progress event', () => {
    vi.useFakeTimers();
    const fetchOnce = vi.fn();
    const fallback = createSubmissionFallback(fetchOnce, 15_000);

    fallback.touch();
    vi.advanceTimersByTime(14_000);
    fallback.touch();
    vi.advanceTimersByTime(14_000);
    expect(fetchOnce).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(fetchOnce).toHaveBeenCalledOnce();
  });

  it('can be cancelled after a result arrives', () => {
    vi.useFakeTimers();
    const fetchOnce = vi.fn();
    const fallback = createSubmissionFallback(fetchOnce, 15_000);
    fallback.touch();
    fallback.cancel();
    vi.runAllTimers();
    expect(fetchOnce).not.toHaveBeenCalled();
  });
});
