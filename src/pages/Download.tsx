import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { GITHUB_URL } from '../links';
import './download.css';

// ── Hero footage ─────────────────────────────────────────────────────────
// The banner plays a replay clip hosted with the app: drop the file at
// public/media/replay.mp4 and it is served from /media/replay.mp4. List more
// paths to cycle through them; a path that 404s is skipped, and with nothing
// loaded the banner keeps its still gradient.
const CLIPS: string[] = ['/media/replay.mp4'];

const RELEASES_URL = `${GITHUB_URL}/releases`;

type Release = { tag: string | null; exe: string | null; dmg: string | null };

type Load =
  | { status: 'loading' }
  | { status: 'ready'; release: Release }
  | { status: 'error' };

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
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const videos = useRef<Record<string, HTMLVideoElement | null>>({});

  const playable = clips.filter((src) => !failed.includes(src));
  const current = playable.length > 0 ? playable[index % playable.length] : null;

  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    for (const [src, video] of Object.entries(videos.current)) {
      if (!video) continue;
      if (still || src !== current) {
        video.pause();
        continue;
      }
      video.currentTime = 0;
      void video.play().catch(() => {});
    }
  }, [current]);

  if (!current) return <div className="dl-media" aria-hidden="true" />;

  return (
    <div className="dl-media" aria-hidden="true">
      {playable.map((src) => (
        <video
          key={src}
          ref={(el) => {
            videos.current[src] = el;
          }}
          className={src === current ? 'dl-reel on' : 'dl-reel'}
          src={src}
          muted
          playsInline
          loop={playable.length === 1}
          preload={src === current ? 'auto' : 'metadata'}
          onError={() => setFailed((prev) => (prev.includes(src) ? prev : [...prev, src]))}
          onEnded={() => setIndex((n) => n + 1)}
        />
      ))}
    </div>
  );
}

function PlatformButton({ url, children }: { url: string | null; children: ReactNode }) {
  if (!url) {
    return (
      <span className="dl-btn" aria-disabled="true">
        {children}
      </span>
    );
  }
  return (
    <a className="dl-btn" href={url}>
      {children}
    </a>
  );
}

function noteFor(load: Load): string {
  if (load.status === 'loading') return 'Checking the latest release…';
  if (load.status === 'error') return 'Downloads are unavailable right now. Please try again soon.';
  const { tag, exe } = load.release;
  if (!exe) return 'The Windows build is coming soon.';
  return `Free. Windows.${tag ? ` Version ${tag}` : ''}`;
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
  ['Which systems does it run on?', 'Windows 10 and 11.'],
  [
    'Why does my computer warn me when I open the installer?',
    'Windows shows a warning for apps from developers it doesn’t recognize yet. The steps in the Installing section get you past it.',
  ],
  [
    'How do I get the latest version?',
    'The download button always points to the newest release, and the version number appears under it. Download again to update.',
  ],
  [
    'The download button is greyed out. What now?',
    'The release file couldn’t be loaded. Refresh the page in a minute, or get the installer from the releases page on GitHub.',
  ],
];

export default function Download() {
  const [stuck, setStuck] = useState(false);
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
                <PlatformButton url={release?.exe ?? null}>Download for Windows</PlatformButton>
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
              <div className="dl-card dl-rv dl-install-card" style={{ '--d': 0 } as CSSProperties}>
                <h3>Windows</h3>
                <p>Run the setup file and follow the steps.</p>
                <p>
                  If Windows says “Windows protected your PC,” click <b>More info</b>, then <b>Run anyway</b>.
                </p>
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
