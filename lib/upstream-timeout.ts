// Every server-side call to poe.ninja, GGG or GitHub gives up after this long. Without it one stuck
// upstream request held its route open until the function was killed, and the page that asked for
// it showed its spinner the whole time. Each caller already treats a failed fetch as "no data".
export const UPSTREAM_TIMEOUT_MS = 30_000;

export const upstreamSignal = (): AbortSignal => AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
