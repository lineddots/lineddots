import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { GITHUB_URL } from '../links';
import './download.css';

// ── Hero footage ─────────────────────────────────────────────────────────
// Add the clips once they're cut: drop the files in public/video/ and list
// them here. The banner cross-fades through them in order, muted, and loops.
// Empty today, so the banner shows its still gradient stand-in.
const CLIPS: string[] = [];
// const CLIPS = ['/video/clip1.mp4', '/video/clip2.mp4', '/video/clip3.mp4'];

const RELEASES_URL = `${GITHUB_URL}/releases`;

type Release = { tag: string | null; exe: string | null; dmg: string | null };

type Load =
  | { status: 'loading' }
  | { status: 'ready'; release: Release }
  | { status: 'error' };

function macUserAgent(): boolean {
  const ua = navigator.userAgent;
  return /Mac/.test(ua) && !/iPhone|iPad/.test(ua);
}

// The latest installer, fetched once from our own server (the CSP is
// same-origin; /api/release caches the GitHub lookup for everyone).
function useDesktopRelease(): Load {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/release', { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`release lookup failed: ${res.status}`);
        return res.json() as Promise<Release>;
      })
      .then((release) => setLoad({ status: 'ready', release }))
      .catch(() => {
        // An aborted fetch is the page unmounting, not a failure.
        if (!ctrl.signal.aborted) setLoad({ status: 'error' });
      });
    return () => ctrl.abort();
  }, []);
  return load;
}

function HeroReels({ clips }: { clips: string[] }) {
  const [current, setCurrent] = useState(0);
  const videos = useRef<Array<HTMLVideoElement | null>>([]);

  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    videos.current.forEach((video, index) => {
      if (!video) return;
      if (still || index !== current) {
        video.pause();
        return;
      }
      video.currentTime = 0;
      void video.play().catch(() => {});
    });
  }, [current, clips]);

  if (clips.length === 0) return <div className="dl-media" aria-hidden="true" />;

  return (
    <div className="dl-media" aria-hidden="true">
      {clips.map((src, index) => (
        <video
          key={src}
          ref={(el) => {
            videos.current[index] = el;
          }}
          className={index === current ? 'dl-reel on' : 'dl-reel'}
          src={src}
          muted
          playsInline
          preload={index === 0 ? 'auto' : 'metadata'}
          onEnded={() => setCurrent((n) => (n + 1) % clips.length)}
        />
      ))}
    </div>
  );
}

function PlatformButton({ url, alt, children }: { url: string | null; alt?: boolean; children: ReactNode }) {
  const className = alt ? 'dl-btn alt' : 'dl-btn';
  if (!url) {
    return (
      <span className={className} aria-disabled="true">
        {children}
      </span>
    );
  }
  return (
    <a className={className} href={url}>
      {children}
    </a>
  );
}

function noteFor(load: Load): string {
  if (load.status === 'loading') return 'Checking the latest release…';
  if (load.status === 'error') return 'Downloads are unavailable right now. Please try again soon.';
  const { tag, exe, dmg } = load.release;
  if (!exe && !dmg) return 'Downloads are coming soon.';
  return `Free. Windows and Mac.${tag ? ` Version ${tag}` : ''}`;
}

type Weapon = { name: string; blurb: string; stats: Array<[string, number]>; icon: ReactNode };

const WEAPONS: Weapon[] = [
  {
    name: 'Railgun',
    blurb: 'One shot, one line, no spread. Hold your breath and make it count.',
    icon: (
      <>
        <path d="M8 28h150" />
        <path d="M30 20h100M30 36h100" />
        <path d="M158 28l32 0" />
      </>
    ),
    stats: [
      ['Damage', 95],
      ['Fire rate', 15],
      ['Range', 100],
    ],
  },
  {
    name: 'Pulse rifle',
    blurb: 'Rapid bursts that reward steady aim. The all-rounder for mid-range fights.',
    icon: (
      <>
        <path d="M8 28h60" />
        <path d="M90 28h14M120 28h14M150 28h14M176 28h14" />
      </>
    ),
    stats: [
      ['Damage', 40],
      ['Fire rate', 80],
      ['Range', 65],
    ],
  },
  {
    name: 'Shotgun',
    blurb: 'Devastating up close, useless from across the room. Get in their face.',
    icon: (
      <>
        <path d="M8 28h70" />
        <path d="M78 28l100-18M78 28h112M78 28l100 18" />
      </>
    ),
    stats: [
      ['Damage', 85],
      ['Fire rate', 25],
      ['Range', 20],
    ],
  },
];

const FAQ: Array<[string, string]> = [
  ['Is Lined free?', 'Yes. Download it from this page and play.'],
  [
    'Which systems does it run on?',
    'Windows and Mac. Use the buttons above; the one for your system is shown first.',
  ],
  [
    'Why does my computer warn me when I open the installer?',
    'Windows and macOS show a warning for apps from developers they don’t recognize yet. The steps in the Installing section get you past it.',
  ],
  [
    'How do I get the latest version?',
    'The download buttons always point to the newest release, and the version number appears under them. Download again to update.',
  ],
  [
    'The download buttons are greyed out. What now?',
    'The release files couldn’t be loaded. Refresh the page in a minute, or get the files from the releases page on GitHub.',
  ],
];

export default function Download() {
  const [stuck, setStuck] = useState(false);
  const [macFirst] = useState(macUserAgent);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const load = useDesktopRelease();
  const release = load.status === 'ready' ? load.release : null;

  // Cards and stat bars rise in as they enter the fold.
  useEffect(() => {
    const nodes = scrollRef.current?.querySelectorAll<HTMLElement>('.dl-rv');
    if (!nodes || nodes.length === 0) return;
    if (!('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('dl-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('dl-in');
          io.unobserve(entry.target);
        }
      },
      { threshold: 0.2 },
    );
    nodes.forEach((node) => io.observe(node));
    return () => io.disconnect();
  }, []);

  const win = (
    <PlatformButton url={release?.exe ?? null} alt={macFirst}>
      Download for Windows
    </PlatformButton>
  );
  const mac = (
    <PlatformButton url={release?.dmg ?? null} alt={!macFirst}>
      Download for Mac
    </PlatformButton>
  );

  return (
    <div className="dl-page">
      <nav className={stuck ? 'dl-nav stuck' : 'dl-nav'}>
        <div className="dl-wrap">
          <Link to="/" className="dl-brand">
            Lined
          </Link>
          <ul className="dl-navlinks">
            <li>
              <a href="#weapons">Weapons</a>
            </li>
            <li>
              <a href="#install">Installing</a>
            </li>
            <li>
              <a href="#faq">FAQ</a>
            </li>
          </ul>
          <a className="dl-mini" href="#get">
            Download
          </a>
        </div>
      </nav>

      <div
        className="dl-scroll"
        ref={scrollRef}
        onScroll={(e) => setStuck(e.currentTarget.scrollTop > 40)}
      >
        <header className="dl-banner">
          <HeroReels clips={CLIPS} />
          <div className="dl-scan" aria-hidden="true" />
          <div className="dl-wrap">
            <div className="dl-beam" aria-hidden="true" />
            <h1 className="dl-wordmark" aria-label="Lined">
              {['L', 'I', 'N', 'E', 'D'].map((letter, i) => (
                <span key={letter} className="dl-ch" style={{ '--i': i } as CSSProperties} aria-hidden="true">
                  {letter}
                </span>
              ))}
            </h1>
            <div className="dl-sub">
              <i aria-hidden="true" />
              Arena shooter
            </div>
          </div>
        </header>

        <main>
          <section className="dl-get" id="get">
            <div className="dl-wrap">
              <p className="dl-tag">Railgun. Pulse rifle. Shotgun. One arena.</p>
              <div className="dl-btns">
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
              </div>
              <p role="status" className="dl-note">
                {noteFor(load)}
              </p>
              <p className="dl-inbrowser">
                Not sure yet?{' '}
                <Link to="/play">Play free in the browser</Link> — no install.
              </p>
            </div>
          </section>

          <section className="dl-section dl-weapons" id="weapons">
            <div className="dl-wrap">
              <h2 className="dl-h2">Three weapons. Pick your range.</h2>
              <p className="dl-lede">
                Every fight in the arena comes down to which gun you’re holding and how far away the other player
                is.
              </p>
              <div className="dl-grid">
                {WEAPONS.map((weapon, index) => (
                  <article
                    key={weapon.name}
                    className="dl-card dl-rv"
                    style={{ '--d': index } as CSSProperties}
                    onPointerMove={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
                      e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
                    }}
                  >
                    <svg className="dl-ico" viewBox="0 0 200 56" aria-hidden="true">
                      {weapon.icon}
                    </svg>
                    <h3>{weapon.name}</h3>
                    <p>{weapon.blurb}</p>
                    <ul className="dl-stats">
                      {weapon.stats.map(([label, value]) => (
                        <li key={label}>
                          {label}
                          <div className="dl-bar" aria-hidden="true">
                            <span style={{ '--v': value, '--d': index } as CSSProperties} />
                          </div>
                          <em>{value}</em>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="dl-section" id="install">
            <div className="dl-wrap">
              <h2 className="dl-h2">Installing</h2>
              <div className="dl-grid two">
                <div className="dl-card dl-rv" style={{ '--d': 0 } as CSSProperties}>
                  <h3>Windows</h3>
                  <p>Run the setup file and follow the steps.</p>
                  <p>
                    If Windows says “Windows protected your PC,” click <b>More info</b>, then{' '}
                    <b>Run anyway</b>.
                  </p>
                </div>
                <div className="dl-card dl-rv" style={{ '--d': 1 } as CSSProperties}>
                  <h3>Mac</h3>
                  <p>Open the .dmg and drag Lined into Applications.</p>
                  <p>
                    If macOS says the developer can’t be verified, right-click the app, choose <b>Open</b>, then{' '}
                    <b>Open</b> again.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="dl-section dl-faq" id="faq">
            <div className="dl-wrap">
              <h2 className="dl-h2">Questions</h2>
              <div className="dl-list">
                {FAQ.map(([question, answer]) => (
                  <details key={question}>
                    <summary>{question}</summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>
        </main>

        <footer className="dl-footer">
          <div className="dl-wrap">
            <span>© Lined. All rights reserved.</span>
            <nav>
              <Link to="/">Home</Link>
              <Link to="/play">Play in browser</Link>
              <a href={RELEASES_URL} target="_blank" rel="noreferrer">
                All releases on GitHub
              </a>
            </nav>
          </div>
        </footer>
      </div>
    </div>
  );
}
