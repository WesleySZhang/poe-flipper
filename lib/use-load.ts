"use client";

import { useCallback, useEffect, useState, type DependencyList } from "react";

// A page panel's data load. Use this, not `startTransition(async () => { await fetch(...) })`:
// React 19 entangles every pending transition, and Next's router navigates in a transition, so a
// click on another page waited for the panel's fetch - and never happened if the fetch hung.
// Here the load runs outside any transition: leaving the page aborts it, a newer load (a slider
// moved, a tab changed) aborts the older one so results can't land out of order, and a load that
// takes longer than LOAD_TIMEOUT_MS fails instead of spinning forever.

export const LOAD_TIMEOUT_MS = 45_000;

export interface LoadState {
  /** A load is in flight (true from the first render, so the first paint shows the spinner). */
  isPending: boolean;
  /** The latest load failed or timed out. */
  failed: boolean;
  /** Runs the load again. */
  retry: () => void;
}

/** Runs `load` whenever `deps` change (and on mount), unless `enabled` is false. `load` sets the
 *  panel's own state; pass `signal` to its fetches. Throwing marks the load failed. */
export function useLoad(load: (signal: AbortSignal) => Promise<void>, deps: DependencyList, enabled = true): LoadState {
  const [attempt, setAttempt] = useState(0);
  // A new token whenever the deps change (React's "adjust state while rendering" pattern); a run
  // reports back under its own token, so "pending" is simply "the current run hasn't reported
  // yet" - derived, never set from inside the effect.
  const key = [...deps, enabled, attempt];
  const [runState, setRunState] = useState(() => ({ key, token: {} }));
  let run = runState.token;
  if (key.length !== runState.key.length || key.some((d, i) => !Object.is(d, runState.key[i]))) {
    const next = { key, token: {} };
    setRunState(next);
    run = next.token;
  }
  const [settled, setSettled] = useState<{ run: object; failed: boolean } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), LOAD_TIMEOUT_MS);
    let current = true;
    load(controller.signal).then(
      () => current && setSettled({ run, failed: false }),
      (err) => {
        if (!current) return;
        console.warn("Load failed:", err);
        setSettled({ run, failed: true });
      }
    );
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
    // `load` is a fresh closure every render; `run` changes exactly when it should run again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const done = settled?.run === run;
  return { isPending: enabled && !done, failed: enabled && done && settled.failed, retry };
}

/** fetch + JSON that throws on a non-2xx answer (a timed-out Vercel function answers 504 with an
 *  HTML page, which `res.json()` would also throw on, just less clearly). */
export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/** For a one-off fetch outside useLoad: gives up after LOAD_TIMEOUT_MS, like useLoad does. */
export const loadTimeoutSignal = (): AbortSignal => AbortSignal.timeout(LOAD_TIMEOUT_MS);
