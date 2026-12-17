import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MenuBackdropView } from '../menu/MenuBackdropView';
import { readMenuPrefs } from '../menu/prefs';
import { CONTROLS } from '../controls';
import { useLiveCount } from '../live';
import { FeedbackModal } from '../FeedbackModal';
import { BrandMark } from '../lobby/shared';
import { DISCORD_URL, GITHUB_URL } from '../links';
import './landing.css';

// Coarse pointer (phone/tablet) → this is a keyboard+mouse FPS; say so near the
// call to action so a phone player does not tap into a game they cannot drive.
function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    const update = () => setCoarse(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return coarse;
}

const STATS: ReadonlyArray<readonly [string, string]> = [
  ['7', 'guns across 4 slots'],
  ['4', 'characters, one ability each'],
  ['100', 'HP, no regen'],
  ['0', 'downloads to play'],
];

const PILLARS: ReadonlyArray<readonly [string, string, string]> = [
  [
    '01',
    'Aim decides',
    'The railgun always kills. Seven guns across four slots — railgun, pulse rifle, shotgun, sniper, RPG, handgun, revolver — plus a blade and a thrown frag. Everyone has 100 HP and nothing regenerates.',
  ],
  [
    '02',
    'Movement decides',
    'Strafe-jump acceleration, air control, a directional dash, double-jump, wall-jump, boost-jump and a ground slide that carries momentum. Aim is half the fight; the other half is how you move.',
  ],
  [
    '03',
    'The server decides',
    'Hit detection, health, scores and Elo run on the server. Your browser sends inputs, not results. The same rules apply to every player in every match.',
  ],
];

const MODES: ReadonlyArray<readonly [string, string]> = [
  ['Free-for-all', 'Every player for themselves. First to the frag limit wins.'],
  ['Team deathmatch', 'Two teams, one arena. Hold together and push.'],
  ['Duel', '1v1. No team to hide behind — pure aim and movement.'],
  ['Ranked duel', '1v1 with an Elo ladder and seasonal standings.'],
  ['Capture the flag', 'Take the flag home and keep yours safe.'],
  ['Last man standing', 'No respawns. Outlast the lobby.'],
  ['Gun game', 'Every frag moves you to the next weapon.'],
  ['Practice & bots', 'Offline range, bomb defusal and matches against bots.'],
];

const ARSENAL = ['Railgun', 'Pulse rifle', 'Shotgun', 'Sniper', 'RPG', 'Handgun', 'Revolver', 'Blade', 'Frag'];
const MOVES = ['Strafe-jump', 'Air control', 'Dash', 'Double-jump', 'Wall-jump', 'Boost-jump', 'Slide'];

const FAIR_PLAY: ReadonlyArray<readonly [string, string]> = [
  [
    'Server authority',
    'Hit detection, health, scores and Elo run on the server. Your browser only sends inputs, so a modified client cannot rewrite a match.',
  ],
  [
    'Continuous session checks',
    'Session verification watches for bots and tampering during play — not only at login.',
  ],
  [
    'Human review',
    'Flagged accounts and reports go to a review queue with recorded matches, so a person makes the final call.',
  ],
  [
    'One ladder for everyone',
    'Ranked duels use one Elo ladder with seasonal standings, and public leaderboards show only online matches.',
  ],
];

// Section heading: small mono kicker + display title + short lede.
function SectionHead({ kicker, title, children }: { kicker: string; title: string; children?: string }) {
  return (
    <div className="ld-head">
      <p className="ld-kicker">{kicker}</p>
      <h2 className="ld-h2">{title}</h2>
      {children && <p className="ld-lede-sm">{children}</p>}
    </div>
  );
}

export default function Landing() {
  const coarse = useCoarsePointer();
  const live = useLiveCount();
  const [showFeedback, setShowFeedback] = useState(false);
  const navigate = useNavigate();
  const heroRef = useRef<HTMLElement | null>(null);
  const [heroActive, setHeroActive] = useState(true);

  // Decide once on mount: no 3D on touch-only devices or Save-Data; a still
  // frame under the player's low-spec / reduced-effects settings.
  const [backdrop, setBackdrop] = useState<{ still: boolean; lowSpec: boolean } | null>(null);
  useEffect(() => {
    const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    if (touch || saveData) return;
    const prefs = readMenuPrefs();
    setBackdrop({ still: prefs.lowSpec || prefs.reducedEffects, lowSpec: prefs.lowSpec });
  }, []);

  // The 3D hero is decoration: pause it when the visitor scrolls past it.
  useEffect(() => {
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setHeroActive(entry.isIntersecting), { threshold: 0.02 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Mail links carry ?reset= or ?verify=, and only the lobby (/play) reads
  // them. New links point there already; this forwards the ones sent before.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (!q.has('reset') && !q.has('verify')) return;
    navigate({ pathname: '/play', search: window.location.search }, { replace: true });
  }, [navigate]);

  return (
    <div className="ld-page">
      <div className="ld-scroll">
        <header className="ld-nav">
          <div className="ld-wrap ld-nav-inner">
            <Link to="/" className="ld-brand" aria-label="Lined — home">
              <BrandMark size={22} />
              Lined
            </Link>
            <nav aria-label="Page sections">
              <ul className="ld-navlinks">
                <li>
                  <a href="#game">The game</a>
                </li>
                <li>
                  <a href="#modes">Modes</a>
                </li>
                <li>
                  <a href="#manual">Field manual</a>
                </li>
                <li>
                  <a href="#fair">Fair play</a>
                </li>
                <li>
                  <a href="#community">Community</a>
                </li>
              </ul>
            </nav>
            <div className="ld-nav-actions">
              <Link to="/docs" className="ld-navlink">
                Docs
              </Link>
              <Link to="/download" className="ld-navlink">
                Download
              </Link>
              <Link to="/play" className="ld-btn primary ld-nav-play">
                Play free
              </Link>
            </div>
          </div>
        </header>

        <section className="ld-hero" ref={heroRef} aria-labelledby="ld-title">
          {/* The hero is the game itself: a live arena flyover behind the copy.
              Lazy (Three.js loads after first paint), skipped on phones and
              Save-Data, one still frame under low-spec / reduced-effects. */}
          {backdrop && (
            <MenuBackdropView delayMs={250} still={backdrop.still} lowSpec={backdrop.lowSpec} active={heroActive} />
          )}
          <div className="ld-hero-shade" aria-hidden="true" />

          <div className="ld-hero-inner">
            <div className="ld-hero-copy">
              <p className="ld-eyebrow">Free browser arena FPS</p>
              <h1 className="ld-title" id="ld-title">
                Lined
              </h1>
              <p className="ld-tagline">One railgun. One shot. One kill.</p>
              <p className="ld-lede">
                A server-authoritative arena shooter you play in your browser. Seven guns, four characters with one
                ability each, and <strong>100 HP with no regen</strong>. No download, no install.
              </p>
              <div className="ld-cta-row">
                <Link to="/play" className="ld-btn primary">
                  Play free in browser
                </Link>
                <Link to="/download" className="ld-btn ghost">
                  Desktop download
                </Link>
              </div>
              <p className="ld-cta-note">
                {coarse
                  ? 'Lined needs a mouse and keyboard — open this page on a desktop to play.'
                  : 'Free to play. No account needed. Best on a desktop with a mouse and keyboard.'}
              </p>
              {live && live.online > 0 ? (
                <span className="ld-live">
                  <span className="ld-live-dot" aria-hidden="true" />
                  <b>{live.online}</b> online
                  {live.inMatch > 0 && <span>· {live.inMatch} in match</span>}
                </span>
              ) : (
                <span className="ld-live">
                  <span className="ld-live-dot off" aria-hidden="true" />
                  Free · no account · no download
                </span>
              )}
            </div>
          </div>

          <div className="ld-stats">
            <div className="ld-stats-inner">
              {STATS.map(([value, label]) => (
                <div key={label} className="ld-stat">
                  <b>{value}</b>
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <main>
          <section className="ld-section no-rule" id="game">
            <div className="ld-wrap">
              <SectionHead kicker="The game" title="Fast fights. Nothing to hide behind.">
                Lined is a Quake-style arena shooter built around one rule: a railgun headshot ends a fight outright,
                and a body shot leaves the target at 20. Cleanup matters. Skill is aim and movement — nothing else.
              </SectionHead>
              <div className="ld-grid three">
                {PILLARS.map(([num, title, body]) => (
                  <article key={num} className="ld-card">
                    <span className="ld-num">{num}</span>
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="ld-section alt" id="modes">
            <div className="ld-wrap">
              <SectionHead kicker="Game modes" title="Pick a way to fight.">
                Public matches, private lobbies and offline practice. Ranked duels run on their own seasonal ladder.
              </SectionHead>
              <div className="ld-modes">
                {MODES.map(([name, desc]) => (
                  <article key={name} className="ld-mode">
                    <h3>{name}</h3>
                    <p>{desc}</p>
                  </article>
                ))}
              </div>
              <p className="ld-after">
                Public matches rotate maps by vote. See the <a href="/maps">arena list</a> or check the{' '}
                <a href="/leaderboard">leaderboard</a>.
              </p>
            </div>
          </section>

          <section className="ld-section" id="manual">
            <div className="ld-wrap">
              <SectionHead kicker="Field manual" title="Learn it in one match.">
                Every key is rebindable in Settings → Controls. The rest is practice.
              </SectionHead>
              <div className="ld-split">
                <div className="ld-card">
                  <h3 className="ld-sub">Default controls</h3>
                  <dl className="ld-keys">
                    {CONTROLS.map(([key, action]) => (
                      <div key={key} className="ld-key">
                        <dt>{key}</dt>
                        <dd>{action}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="ld-card">
                  <h3 className="ld-sub">Arsenal</h3>
                  <ul className="ld-chips">
                    {ARSENAL.map((item) => (
                      <li key={item} className="ld-chip">
                        {item}
                      </li>
                    ))}
                  </ul>
                  <h3 className="ld-sub">Movement kit</h3>
                  <ul className="ld-chips">
                    {MOVES.map((item) => (
                      <li key={item} className="ld-chip">
                        {item}
                      </li>
                    ))}
                  </ul>
                  <p style={{ marginTop: 18 }}>
                    New here? Read <a className="ld-link" href="/how-to-play">how to play</a> or start with{' '}
                    <a className="ld-link" href="/what-is-lined">what is Lined</a>.
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="ld-section alt" id="fair">
            <div className="ld-wrap">
              <SectionHead kicker="Fair play" title="Built so skill is the only advantage.">
                Lined is a competitive shooter first. Cosmetics never change aim, movement, hit detection or visibility,
                and the server owns every result.
              </SectionHead>
              <div className="ld-grid two">
                {FAIR_PLAY.map(([title, body]) => (
                  <article key={title} className="ld-point">
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="ld-section" id="community">
            <div className="ld-wrap">
              <SectionHead kicker="Community" title="Play, follow, or build with us.">
                Lined is free to play and its codebase is source-available. Everything else is one click away.
              </SectionHead>
              <div className="ld-grid four">
                <Link to="/play" className="ld-card link">
                  <h3>Play now</h3>
                  <p>Jump straight into the arena from your browser. No install.</p>
                  <span className="ld-go">Enter →</span>
                </Link>
                <Link to="/leaderboard" className="ld-card link">
                  <h3>Leaderboard</h3>
                  <p>Top players by career frags, updated from live matches.</p>
                  <span className="ld-go">View board →</span>
                </Link>
                <Link to="/chat" className="ld-card link">
                  <h3>Community chat</h3>
                  <p>Talk to other players between matches.</p>
                  <span className="ld-go">Open chat →</span>
                </Link>
                <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="ld-card link">
                  <h3>Source on GitHub</h3>
                  <p>Read the code, report a bug, or follow the project.</p>
                  <span className="ld-go">Open GitHub ↗</span>
                </a>
              </div>
            </div>
          </section>
        </main>

        <footer className="ld-footer">
          <div className="ld-wrap">
            <div className="ld-foot-grid">
              <div className="ld-foot-brand">
                <Link to="/" className="ld-brand" aria-label="Lined — home">
                  <BrandMark size={20} />
                  Lined
                </Link>
                <p>
                  A free, server-authoritative arena FPS for the browser. Built with care by a small independent team.
                </p>
              </div>
              <div className="ld-foot-col">
                <h3>Play</h3>
                <ul>
                  <li>
                    <Link to="/play">Play in browser</Link>
                  </li>
                  <li>
                    <Link to="/download">Desktop download</Link>
                  </li>
                  <li>
                    <a href="/how-to-play">How to play</a>
                  </li>
                  <li>
                    <a href="/maps">Maps</a>
                  </li>
                  <li>
                    <a href="/what-is-lined">What is Lined?</a>
                  </li>
                </ul>
              </div>
              <div className="ld-foot-col">
                <h3>Community</h3>
                <ul>
                  <li>
                    <Link to="/leaderboard">Leaderboard</Link>
                  </li>
                  <li>
                    <Link to="/chat">Community chat</Link>
                  </li>
                  {DISCORD_URL && (
                    <li>
                      <a href={DISCORD_URL} target="_blank" rel="noreferrer">
                        Discord
                      </a>
                    </li>
                  )}
                  <li>
                    <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                      Source on GitHub
                    </a>
                  </li>
                  <li>
                    <button type="button" onClick={() => setShowFeedback(true)}>
                      Send feedback
                    </button>
                  </li>
                </ul>
              </div>
              <div className="ld-foot-col">
                <h3>Support</h3>
                <ul>
                  <li>
                    <Link to="/docs">Documentation</Link>
                  </li>
                  <li>
                    <a href="/support">Support</a>
                  </li>
                  <li>
                    <a href="/status">Status</a>
                  </li>
                  <li>
                    <a href="/terms">Terms</a>
                  </li>
                  <li>
                    <a href="/privacy">Privacy</a>
                  </li>
                </ul>
              </div>
            </div>
            <div className="ld-foot-bottom">
              <span>© {new Date().getFullYear()} Lined. All rights reserved.</span>
              <span>Lined 1.0 · Source available · Desktop: Chrome / Edge</span>
            </div>
          </div>
        </footer>
      </div>

      {showFeedback && <FeedbackModal onClose={() => setShowFeedback(false)} />}
    </div>
  );
}
