import { useEffect, useState } from 'react';
import { GITHUB_URL } from '../links';

// Download section for the desktop build, under the landing hero. The URLs come
// from /api/release (server-side, cached) because the app's CSP is same-origin;
// until a release is published the buttons stay inert and the note says so.

type Release = { tag: string | null; exe: string | null; dmg: string | null };

type Load =
  | { status: 'loading' }
  | { status: 'ready'; release: Release }
  | { status: 'error' };

const RELEASES_URL = `${GITHUB_URL}/releases`;

function macUserAgent(): boolean {
  const ua = navigator.userAgent;
  return /Mac/.test(ua) && !/iPhone|iPad/.test(ua);
}

// Same size and cut as the feedback button, one step louder.
function PlatformLink({ label, ext, url }: { label: string; ext: string; url: string | null }) {
  const className = [
    'clip-deck-sm inline-flex min-w-[13.5rem] items-center justify-between gap-4 border px-4 py-2.5',
    'font-display text-[12px] font-bold uppercase tracking-[0.14em] transition',
    url
      ? 'border-cyan-300/50 bg-cyan-300/10 text-cyan-100 hover:border-cyan-200 hover:bg-cyan-300/20'
      : 'cursor-not-allowed border-white/10 bg-white/[0.03] text-white/35',
  ].join(' ');

  const inner = (
    <>
      <span>{label}</span>
      <span className="font-mono text-[10px] font-normal tracking-normal opacity-60">{ext}</span>
    </>
  );

  if (!url) {
    return (
      <span className={className} aria-disabled="true">
        {inner}
      </span>
    );
  }
  return (
    <a href={url} rel="noreferrer" className={className}>
      {inner}
    </a>
  );
}

function noteFor(load: Load): string {
  if (load.status === 'loading') return 'Checking the latest release…';
  if (load.status === 'error') {
    return 'Downloads are unavailable right now. Try again in a minute, or grab them from the releases page.';
  }
  const { tag, exe, dmg } = load.release;
  if (!exe && !dmg) return 'The desktop build isn’t published yet. Watch the releases page.';
  const systems = [exe ? 'Windows' : null, dmg ? 'Mac' : null].filter(Boolean).join(' and ');
  return `Free · ${tag ?? 'Latest release'} · ${systems}`;
}

export function DesktopDownload() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [macFirst] = useState(macUserAgent);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/release', { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`release lookup failed: ${res.status}`);
        return res.json() as Promise<Release>;
      })
      .then((release) => setLoad({ status: 'ready', release }))
      .catch(() => {
        // An aborted fetch is this component unmounting, not a failure.
        if (!ctrl.signal.aborted) setLoad({ status: 'error' });
      });
    return () => ctrl.abort();
  }, []);

  const release = load.status === 'ready' ? load.release : null;
  const win = <PlatformLink label="Download for Windows" ext=".exe" url={release?.exe ?? null} />;
  const mac = <PlatformLink label="Download for Mac" ext=".dmg" url={release?.dmg ?? null} />;

  return (
    <section aria-labelledby="desktop-build" className="mx-auto w-full max-w-7xl px-5 pb-10 sm:px-10">
      <div className="landing-panel clip-deck p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
          <div className="max-w-sm">
            <h2
              id="desktop-build"
              className="font-display text-[12px] font-bold uppercase tracking-[0.14em] text-cyan-200/90"
            >
              Desktop build
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-white/60">
              The same arena in its own window — free on Windows and Mac.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
            {macFirst ? (
              <>
                {mac}
                {win}
              </>
            ) : (
              <>
                {win}
                {mac}
              </>
            )}
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="self-center px-1 text-[12px] text-white/45 underline-offset-4 transition hover:text-white/80 hover:underline"
            >
              All releases ↗
            </a>
          </div>
        </div>

        <p role="status" className="mt-4 text-[12px] text-white/45">
          {noteFor(load)}
        </p>
        {release?.exe && (
          <p className="mt-1 text-[12px] leading-relaxed text-white/35">
            Windows may say it protected your PC — choose <span className="text-white/55">More info</span>, then{' '}
            <span className="text-white/55">Run anyway</span>.
          </p>
        )}
      </div>
    </section>
  );
}
