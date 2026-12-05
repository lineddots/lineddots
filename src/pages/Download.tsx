import { Link } from 'react-router-dom';
import { DesktopDownload } from './DesktopDownload';

// The desktop build lives on its own page: the landing page is the browser
// game's front door, and a download link sitting under its CTA competes with it.
export default function Download() {
  return (
    <div className="deck-bg relative h-full overflow-hidden text-white">
      <div className="menu-scrim pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative h-full overflow-y-auto">
        <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-5 pt-5 sm:px-10">
          <Link
            to="/"
            className="font-display text-[13px] font-semibold uppercase tracking-[0.1em] text-white/75 transition hover:text-white"
          >
            ← Lined
          </Link>
          <Link
            to="/play"
            className="clip-deck-sm border border-white/15 bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-white/75 transition hover:border-cyan-300/60 hover:text-cyan-100"
          >
            Enter the arena
          </Link>
        </header>

        <main className="mx-auto w-full max-w-3xl px-5 pb-16 pt-12 sm:px-10 sm:pt-16">
          <h1 className="font-display text-[clamp(2.1rem,5vw,3.2rem)] font-bold uppercase leading-[0.94] tracking-[0.02em]">
            Lined for desktop
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/65">
            The same arena in its own window — free on Windows and Mac.
          </p>

          <div className="mt-8">
            <DesktopDownload />
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            <section className="border border-white/10 bg-white/[0.02] p-4">
              <h2 className="font-display text-[11px] font-bold uppercase tracking-[0.14em] text-cyan-200/90">
                Windows
              </h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-white/55">
                Run the setup file and follow the steps. If Windows says it protected your PC, choose{' '}
                <span className="text-white/75">More info</span>, then{' '}
                <span className="text-white/75">Run anyway</span>.
              </p>
            </section>
            <section className="border border-white/10 bg-white/[0.02] p-4">
              <h2 className="font-display text-[11px] font-bold uppercase tracking-[0.14em] text-cyan-200/90">
                macOS
              </h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-white/55">
                Open the .dmg and drag Lined into Applications. The first time, right-click the app, choose{' '}
                <span className="text-white/75">Open</span>, then{' '}
                <span className="text-white/75">Open</span> again.
              </p>
            </section>
          </div>

          <p className="mt-8 text-[12px] leading-relaxed text-white/40">
            Would rather not install anything?{' '}
            <Link to="/play" className="text-white/70 underline-offset-4 hover:underline">
              Play in the browser
            </Link>{' '}
            — same arena, no install.
          </p>
        </main>
      </div>
    </div>
  );
}
