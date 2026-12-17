// Session guard client: a continuous, privacy-light behaviour reporter.
//
// It attaches passive listeners for pointer, key timing, wheel and visibility,
// plus a requestAnimationFrame counter, and every ~12 s posts one aggregate
// window to /api/session-guard/beacon (kept in sync with server/session-guard.ts).
// Only counts and timing statistics leave the page — never key values, pointer
// coordinates or page content. The server scores the session and may ask for a
// proof-of-work check on the next page load when Armed mode flags it.

const BEACON_MS = 12_000;

type Sample = { n: number; mean: number; m2: number };

function addSample(s: Sample, x: number): void {
  s.n += 1;
  const d = x - s.mean;
  s.mean += d / s.n;
  s.m2 += d * (x - s.mean);
}

function stdOf(s: Sample): number {
  return s.n > 0 ? Math.sqrt(s.m2 / s.n) : 0;
}

const round2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

export function installSessionGuard(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const flag = window as typeof window & { __linedSessionGuard?: boolean };
  if (flag.__linedSessionGuard) return;
  flag.__linedSessionGuard = true;

  let visibleSince = document.visibilityState === 'visible' ? performance.now() : 0;
  let visibleAcc = 0;
  let frames = 0;
  let pointerMoves = 0;
  let pointerTurns = 0;
  let keys = 0;
  let clicks = 0;
  let touches = 0;
  let wheel = 0;
  let untrusted = 0;
  const ptrSpeed: Sample = { n: 0, mean: 0, m2: 0 };
  const keyGap: Sample = { n: 0, mean: 0, m2: 0 };
  let lastX = 0;
  let lastY = 0;
  let lastT = 0;
  let lastAngle: number | null = null;
  let lastKeyT = 0;

  const reset = () => {
    frames = 0;
    pointerMoves = 0;
    pointerTurns = 0;
    keys = 0;
    clicks = 0;
    touches = 0;
    wheel = 0;
    untrusted = 0;
    ptrSpeed.n = 0;
    ptrSpeed.mean = 0;
    ptrSpeed.m2 = 0;
    keyGap.n = 0;
    keyGap.mean = 0;
    keyGap.m2 = 0;
    lastT = 0;
    lastAngle = null;
    lastKeyT = 0;
  };

  window.addEventListener(
    'pointermove',
    (ev: PointerEvent) => {
      if (!ev.isTrusted) untrusted += 1;
      pointerMoves += 1;
      if (ev.pointerType === 'touch') touches += 1;
      const now = performance.now();
      const x = ev.clientX;
      const y = ev.clientY;
      if (lastT > 0) {
        const dx = x - lastX;
        const dy = y - lastY;
        const dist = Math.hypot(dx, dy);
        if (dist >= 1) {
          const dt = Math.min(200, Math.max(1, now - lastT));
          addSample(ptrSpeed, Math.min(5000, (dist / dt) * 1000));
          const angle = Math.atan2(dy, dx);
          if (lastAngle !== null) {
            let diff = Math.abs(angle - lastAngle);
            if (diff > Math.PI) diff = 2 * Math.PI - diff;
            if (diff > 0.35) pointerTurns += 1;
          }
          lastAngle = angle;
        }
      }
      lastX = x;
      lastY = y;
      lastT = now;
    },
    { passive: true },
  );

  window.addEventListener(
    'pointerdown',
    (ev: PointerEvent) => {
      if (!ev.isTrusted) untrusted += 1;
      clicks += 1;
      if (ev.pointerType === 'touch') touches += 1;
    },
    { passive: true },
  );

  window.addEventListener(
    'keydown',
    (ev: KeyboardEvent) => {
      if (!ev.isTrusted) untrusted += 1;
      if (ev.repeat) return;
      keys += 1;
      const now = performance.now();
      if (lastKeyT > 0) addSample(keyGap, Math.min(60_000, now - lastKeyT));
      lastKeyT = now;
    },
    { passive: true },
  );

  window.addEventListener('wheel', (ev: WheelEvent) => {
    if (!ev.isTrusted) untrusted += 1;
    wheel += 1;
  }, { passive: true });

  const tick = () => {
    if (!document.hidden) frames += 1;
    window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);

  const hasActivity = (row: Record<string, unknown>): boolean =>
    (row.pointerMoves as number) > 0 ||
    (row.keys as number) > 0 ||
    (row.clicks as number) > 0 ||
    (row.touches as number) > 0 ||
    (row.wheel as number) > 0 ||
    (row.untrusted as number) > 0 ||
    row.webdriver === true;

  const flush = (final: boolean) => {
    const now = performance.now();
    if (visibleSince > 0) {
      visibleAcc += now - visibleSince;
      visibleSince = final || document.hidden ? 0 : now;
    }
    const row = {
      visibleMs: Math.round(visibleAcc),
      frames,
      pointerMoves,
      pointerTurns,
      pointerSpeedMean: round2(ptrSpeed.mean),
      pointerSpeedStd: round2(stdOf(ptrSpeed)),
      keys,
      keyIntervalMean: round2(keyGap.mean),
      keyIntervalStd: round2(stdOf(keyGap)),
      clicks,
      touches,
      wheel,
      untrusted,
      webdriver: !!(navigator as Navigator & { webdriver?: boolean }).webdriver,
      page: (location.pathname || '/').slice(0, 80),
    };
    visibleAcc = 0;
    reset();
    if (row.visibleMs < 500 && !hasActivity(row as unknown as Record<string, unknown>)) return;

    const url = '/api/session-guard/beacon';
    const body = JSON.stringify(row);
    if (final) {
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
          return;
        }
      } catch {
        /* fall through to fetch */
      }
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body,
        keepalive: true,
      }).catch(() => {});
      return;
    }
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body,
    }).catch(() => {});
  };

  window.setInterval(() => {
    if (!document.hidden) flush(false);
  }, BEACON_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flush(true);
    } else if (visibleSince === 0) {
      visibleSince = performance.now();
    }
  });
  window.addEventListener('pagehide', () => flush(true));
}
