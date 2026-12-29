import { useCallback, useEffect, useRef, useState } from 'react';

const MIN_INTERVAL_MS = 10000; // Hardware constraint: never poll faster than 10s
const MAX_BACKOFF_MS = 60000;

/**
 * Reusable polling hook with:
 *   - Minimum 10s interval floor
 *   - Automatic exponential backoff on HTTP 429 (slows polling until recovery)
 *   - Automatic pause when browser tab is hidden (saves CPU on dual-core hosts)
 *   - Manual pause/resume toggle and immediate refresh
 *
 * @param {() => Promise<void>} callback - Async loader; may throw ApiError
 * @param {object} options
 * @param {number} [options.intervalMs=10000]
 * @param {boolean} [options.enabled=true]
 */
export function usePolling(callback, { intervalMs = 10000, enabled = true } = {}) {
  const baseInterval = Math.max(intervalMs, MIN_INTERVAL_MS);
  const [currentIntervalMs, setCurrentIntervalMs] = useState(baseInterval);
  const [rateLimited, setRateLimited] = useState(false);

  const callbackRef = useRef(callback);
  const timerRef = useRef(null);
  const activeRef = useRef(true);
  const inFlightRef = useRef(false);
  const intervalRef = useRef(baseInterval);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleNext = useCallback(
    (delayMs) => {
      clearTimer();
      if (!activeRef.current || !enabled) return;
      timerRef.current = setTimeout(() => {
        runOnce();
      }, delayMs);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clearTimer, enabled]
  );

  const runOnce = useCallback(async () => {
    if (!activeRef.current || inFlightRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) {
      // Wait quietly while tab is backgrounded
      scheduleNext(intervalRef.current);
      return;
    }

    inFlightRef.current = true;
    try {
      await callbackRef.current();
      // Recover back to base interval once requests succeed again
      if (intervalRef.current !== baseInterval) {
        intervalRef.current = baseInterval;
        setCurrentIntervalMs(baseInterval);
      }
      setRateLimited(false);
    } catch (err) {
      if (err?.status === 429) {
        const retryMs = err.retryAfter ? err.retryAfter * 1000 : 0;
        const nextDelay = Math.min(
          Math.max(intervalRef.current * 2, retryMs, baseInterval * 2),
          MAX_BACKOFF_MS
        );
        intervalRef.current = nextDelay;
        setCurrentIntervalMs(nextDelay);
        setRateLimited(true);
      }
    } finally {
      inFlightRef.current = false;
      if (enabled && activeRef.current) {
        scheduleNext(intervalRef.current);
      }
    }
  }, [baseInterval, enabled, scheduleNext]);

  // Run immediately on mount / dependency change (callback identity change)
  useEffect(() => {
    activeRef.current = true;
    intervalRef.current = baseInterval;
    setCurrentIntervalMs(baseInterval);
    runOnce();

    return () => {
      activeRef.current = false;
      clearTimer();
    };
  }, [baseInterval, clearTimer, runOnce]);

  // Resume promptly when tab becomes visible again (if enabled)
  useEffect(() => {
    if (!enabled) {
      clearTimer();
      return undefined;
    }

    const handleVisibility = () => {
      if (!document.hidden && activeRef.current) {
        runOnce();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [clearTimer, enabled, runOnce]);

  return {
    refresh: runOnce,
    rateLimited,
    currentIntervalMs,
  };
}
