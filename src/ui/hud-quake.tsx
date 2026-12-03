import { memo, useState } from 'react';
import { TEAM_NAMES, WEAPONS, WEAPON_ORDER, type GameMode, type WeaponId } from '../game/constants';
import { OFFLINE_XP_SCALE, XP_PER_HEADSHOT, XP_PER_KILL, XP_PER_STREAK } from '../game/progression';
import type { KillConfirm, ModeState, PlayerScore } from '../game/types';
import { useHudSlice } from '../hud-store';
import { ordinal, standingOf } from './match-info';

// Quake-style HUD pieces: the score boxes (big numerals, top-centre), the
// compact killfeed, the Tab scoreboard, and the "Fight!" call. All are plain
// presentational components: the store-connected wrappers live with the HUD
// layout in LinedClient, and every animation is CSS keyed by an id or a
// value (src/hud.css) — nothing here re-renders per frame.

export type HudMatchInfo = {
  mapName: string;
  modeLine: string; // "Free-for-all · first to 25 frags"
  fragLimit: number | null;
};

/* ── Score boxes ────────────────────────────────────────────────────────── */

function ScoreBox({ value, label, tone }: { value: number; label: string; tone: 'self' | 'other' | 'red' | 'blue' }) {
  return (
    <div className={`hud-panel hud-sbox hud-sbox-${tone}`}>
      {/* Keyed on the value: every frag ticks the numeral in. */}
      <span key={value} className='hud-sbox-num hud-tick hud-tick-center'>
        {value}
      </span>
      <span className='hud-sbox-label'>{label}</span>
    </div>
  );
}

// You vs the best other player (FFA / Duel), or Red vs Blue (TDM), with the
// frag limit under them. Your box carries your placement.
export const ScoreBoxes = memo(function ScoreBoxes({
  scores,
  mode,
  teamScores,
  localTeam,
  fragLimit,
  modeState,
  localGgTier,
}: {
  scores: PlayerScore[];
  mode: GameMode;
  teamScores: [number, number] | null;
  localTeam: number | null;
  fragLimit: number | null;
  modeState: ModeState | null;
  localGgTier: number;
}) {
  let boxes: React.ReactNode;
  if ((mode === 'tdm' || mode === 'ctf') && teamScores) {
    boxes = ([0, 1] as const).map((t) => (
      <ScoreBox
        key={t}
        value={teamScores[t]}
        label={localTeam === t ? `${TEAM_NAMES[t]} · you` : TEAM_NAMES[t]}
        tone={t === 0 ? 'red' : 'blue'}
      />
    ));
  } else {
    const st = standingOf(scores);
    if (!st || st.of < 2) return null;
    boxes = (
      <>
        <ScoreBox value={st.frags} label={st.tied ? `Tied ${ordinal(st.place)}` : ordinal(st.place)} tone='self' />
        <ScoreBox value={st.leaderFrags} label={st.leaderName} tone='other' />
      </>
    );
  }
  // Mode-specific line under the boxes (the frag limit is meaningless in the
  // objective modes; LMS shows the survivors, Gun Game your ladder step).
  let objective: string | null = null;
  if (mode === 'ctf') {
    objective = `First to ${modeState?.ctf?.toWin ?? 3} captures`;
  } else if (mode === 'lms') {
    objective = `${modeState?.lms?.alive ?? 0} alive · no respawns`;
  } else if (mode === 'gungame') {
    objective = `Tier ${localGgTier} / ${modeState?.gungame?.toWin ?? 10}`;
  } else if (fragLimit != null) {
    objective = `First to ${fragLimit}`;
  }
  return (
    <div className='absolute inset-x-0 top-3 flex flex-col items-center'>
      <div className='flex items-stretch gap-[3px]'>{boxes}</div>
      {objective && <div className='hud-panel hud-sbox-limit'>{objective}</div>}
      {mode === 'ctf' && modeState?.ctf && (
        <div className='hud-panel hud-sbox-limit mt-1 flex gap-3'>
          {modeState.ctf.flags.map((f) => (
            <span key={f.team} style={{ color: f.team === 0 ? '#ff8f8f' : '#8fb6ff' }}>
              {TEAM_NAMES[f.team]} flag {f.state === 'base' ? 'home' : f.state === 'dropped' ? 'dropped' : 'taken'}
            </span>
          ))}
        </div>
      )}
    </div>
  );
});

/* ── Health + current weapon ────────────────────────────────────────────── */

// Quake-style vitals: your remaining HP bottom-left, the active weapon and the
// 1/2/3 slot list bottom-right. Presentational — the store wrapper in
// LinedClient selects primitives, so this only re-renders when HP or the
// weapon actually changes.
export const Vitals = memo(function Vitals({
  health,
  maxHealth,
  weapon,
}: {
  health: number;
  maxHealth: number;
  weapon: WeaponId;
}) {
  const hp = Math.max(0, Math.min(maxHealth, Math.round(health)));
  const pct = maxHealth > 0 ? (hp / maxHealth) * 100 : 0;
  const tone = pct > 60 ? '#7cf3a0' : pct > 30 ? '#ffd36e' : '#ff7a7a';
  return (
    <>
      <div className='pointer-events-none absolute bottom-5 left-5 flex flex-col gap-1.5'>
        <div className='hud-panel flex items-end gap-2 px-3 py-2'>
          <span className='font-display text-[32px] leading-none tabular-nums' style={{ color: tone }}>
            {hp}
          </span>
          <span className='pb-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45'>
            Health
          </span>
        </div>
        <div className='h-[5px] w-[168px] overflow-hidden rounded-sm bg-white/10'>
          <div
            className='h-full rounded-sm transition-[width] duration-150'
            style={{ width: `${pct}%`, background: tone }}
          />
        </div>
      </div>
      <div className='pointer-events-none absolute bottom-5 right-5 hud-panel px-3 py-2 text-right'>
        <div className='font-display text-[14px] uppercase tracking-[0.08em] text-white/85'>
          {WEAPONS[weapon].name}
        </div>
        <div className='mt-1 flex justify-end gap-2 text-[10px] uppercase tracking-[0.12em]'>
          {WEAPON_ORDER.map((id, i) => (
            <span key={id} className={id === weapon ? 'text-cyan-200' : 'text-white/35'}>
              {i + 1} {WEAPONS[id].name.replace('Pulse ', '')}
            </span>
          ))}
        </div>
      </div>
    </>
  );
});

/* ── Killfeed + Tab scoreboard ──────────────────────────────────────────── */

// Extracted into src/ui/hud/ (killfeed.tsx, scoreboard.tsx); re-exported so
// existing imports keep working.
export { Killfeed } from './hud/killfeed';
export { QuakeScoreboard } from './hud/scoreboard';

/* ── Fight! ─────────────────────────────────────────────────────────────── */

// The warmup's last word: one CSS stamp-and-fade, unmounted on animation end.
export function FightCall({ onDone }: { onDone: () => void }) {
  return (
    <div className='pointer-events-none absolute inset-x-0 top-[36%] flex justify-center'>
      <span className='hud-fight' onAnimationEnd={onDone}>
        Fight!
      </span>
    </div>
  );
}

/* ── XP ticker ──────────────────────────────────────────────────────────── */

// Frags landing inside this window stack into one running "+N" (CoD style).
const XP_CHAIN_MS = 1400;

type XpTickState = {
  id: number; // the KillConfirm id this tick answers (0 = none yet)
  total: number; // running total of the current chain
  at: number; // performance.now() of the last frag in the chain
  lastBest: number; // best streak already paid for
  headshot: boolean;
  streak: boolean;
};

// A small "+16 XP" beside the crosshair on every frag, the XP counterpart of
// the centre-print. A PRESENTATIONAL ESTIMATE from the progression constants
// (kill + headshot + each new best-streak step, halved offline): the server
// computes the real number at match end, and bonuses like the win, accuracy
// or first-win only land there. One CSS animation keyed by the chain step
// (.hud-xp in src/hud.css); React re-renders only when a frag lands.
export const XpTicker = memo(function XpTicker({
  confirm,
  bestStreak,
  offline,
}: {
  confirm: KillConfirm | null;
  bestStreak: number;
  offline: boolean;
}) {
  const [st, setSt] = useState<XpTickState>(() => ({
    id: confirm?.id ?? 0,
    total: 0,
    at: 0,
    lastBest: bestStreak,
    headshot: false,
    streak: false,
  }));
  // Derived from props during render (the documented "previous props" pattern):
  // a new confirm id is a new frag; a best streak that went DOWN is a new match.
  let cur = st;
  if (confirm && confirm.id !== st.id) {
    const scale = offline ? OFFLINE_XP_SCALE : 1;
    const steps = Math.max(0, bestStreak - st.lastBest);
    const raw = XP_PER_KILL + (confirm.headshot ? XP_PER_HEADSHOT : 0) + steps * XP_PER_STREAK;
    const xp = Math.max(1, Math.round(raw * scale));
    const now = performance.now();
    cur = {
      id: confirm.id,
      total: st.total > 0 && now - st.at < XP_CHAIN_MS ? st.total + xp : xp,
      at: now,
      lastBest: bestStreak,
      headshot: confirm.headshot,
      streak: steps > 0 && bestStreak >= 2,
    };
    setSt(cur);
  } else if (bestStreak < st.lastBest) {
    cur = { ...st, lastBest: bestStreak };
    setSt(cur);
  }
  if (!confirm || cur.total <= 0) return null;
  const tags = [cur.headshot && 'Headshot', cur.streak && 'Streak'].filter(Boolean).join(' · ');
  return (
    <div className='hud-xp-anchor'>
      <div key={cur.id} className='hud-xp'>
        <span className='hud-xp-num'>+{cur.total}</span>
        <span className='hud-xp-unit'>XP</span>
        {tags && <div className='hud-xp-tag'>{tags}</div>}
      </div>
    </div>
  );
});

// Store-connected ticker, ready to mount inside the HUD root next to the frag
// centre-print. `enabled` = false for matches that never grant XP (weekly
// challenge, training range); spectators never frag, so they never see it.
export function HudXpTicker({ enabled = true }: { enabled?: boolean }) {
  const confirm = useHudSlice((s) => s.killConfirm);
  const bestStreak = useHudSlice((s) => s.bestStreak);
  const offline = useHudSlice((s) => s.netStatus === 'off');
  const training = useHudSlice((s) => s.training !== null);
  if (!enabled || training) return null;
  return <XpTicker confirm={confirm} bestStreak={bestStreak} offline={offline} />;
}
