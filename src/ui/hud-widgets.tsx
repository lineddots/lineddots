// Shared presentational HUD widgets: the smaller in-match pieces (streak,
// cooldown cluster, voice panel, net status, captions). The store-connected
// wrappers live in LinedClient and the HUD editor preview reuses these with
// sample props, so both views always render the same markup.
import { memo } from 'react';
import type { NetStatus, VoiceHud } from '../game/types';
import { cssVars } from '../hud-store';

/* ── Streak (bottom-left) ───────────────────────────────────────────────── */

export const StreakReadout = memo(function StreakReadout({ streak }: { streak: number }) {
  if (streak < 2) return null;
  return (
    <div className='absolute bottom-6 left-6 flex items-end gap-6'>
      <div>
        <div className='hud-num-label text-amber-300/90'>Streak</div>
        {/* Keyed on the count so every increment ticks in. */}
        <div key={streak} className='hud-tick hud-num text-amber-200'>
          {streak}
        </div>
      </div>
    </div>
  );
});

/* ── Cooldown cluster (bottom-right) ────────────────────────────────────── */

export type CooldownPipProps = {
  label: string;
  eventId: number;
  ready: boolean;
  text: string;
  total: number; // seconds
  elapsedMs: number;
  accent: string;
};

export type CooldownClusterProps = {
  ability: CooldownPipProps & { active?: boolean };
  rail: CooldownPipProps;
  dash: CooldownPipProps;
  airLeft: number;
  airMax: number;
};

// Ring pip. While cooling, the ring fill is a CSS stroke-dashoffset animation
// over the cooldown keyed on the use (`eventId`) and joined mid-way through
// `elapsedMs`; only the tenths readout in the middle updates from React. On
// ready the dot ticks in.
export const CooldownPip = memo(function CooldownPip({
  label,
  eventId,
  ready,
  text,
  total,
  elapsedMs,
  accent,
}: CooldownPipProps) {
  // A charge gauge, not a hollow ring: a dim track, and while cooling a pie
  // that fills (a stroke as wide as its radius) under a bright rim arc. Both
  // are the same CSS dashoffset animation over the cooldown, keyed on the use
  // and joined mid-way via --cd-elapsed — React never drives the fill. When
  // charged the whole disc lights up and pops once.
  const R = 14; // rim radius
  const C = 2 * Math.PI * R;
  const P = R / 2; // pie radius (stroke-width R covers 0..R)
  const CP = 2 * Math.PI * P;
  const timing = {
    '--cd-total': `${total}s`,
    '--cd-elapsed': `${Math.max(0, Math.round(elapsedMs))}ms`,
  } as const;
  return (
    <div className='flex flex-col items-center gap-1'>
      <div className='relative h-[52px] w-[52px]'>
        <svg viewBox='0 0 32 32' overflow='visible' className='h-full w-full -rotate-90' aria-hidden>
          <circle cx='16' cy='16' r={R} fill='rgba(0,0,0,0.45)' stroke={accent} strokeOpacity='0.22' strokeWidth='3' />
          {ready ? (
            <g key={eventId} className='hud-tick hud-tick-center'>
              {/* Soft halo as a wide faint stroke (a CSS filter on SVG
                  groups paints a boxy bounding region in Chrome). */}
              <circle cx='16' cy='16' r={R + 1.2} fill='none' stroke={accent} strokeOpacity='0.22' strokeWidth='2.5' />
              <circle cx='16' cy='16' r={R - 1.5} fill={accent} fillOpacity='0.32' />
              <circle cx='16' cy='16' r={R} fill='none' stroke={accent} strokeWidth='3' />
            </g>
          ) : (
            <g key={eventId}>
              <circle
                className='hud-cd-ring'
                cx='16'
                cy='16'
                r={P}
                fill='none'
                stroke={accent}
                strokeOpacity='0.38'
                strokeWidth={R}
                strokeDasharray={CP}
                style={cssVars({ '--cd-c': CP, ...timing })}
              />
              <circle
                className='hud-cd-ring'
                cx='16'
                cy='16'
                r={R}
                fill='none'
                stroke={accent}
                strokeWidth='3'
                strokeDasharray={C}
                style={cssVars({ '--cd-c': C, ...timing })}
              />
            </g>
          )}
        </svg>
        {!ready && (
          <div className='absolute inset-0 flex items-center justify-center font-mono text-[11px] font-bold tabular-nums text-white'>
            {text}
          </div>
        )}
      </div>
      <div className='font-display text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70'>{label}</div>
    </div>
  );
});

export const AirJumpPip = memo(function AirJumpPip({ left, max }: { left: number; max: number }) {
  return (
    <div className='flex flex-col items-center gap-1'>
      <div className='flex h-[52px] items-center gap-1'>
        {Array.from({ length: max }).map((_, i) => (
          <div
            key={i}
            className={`h-3 w-3 rounded-full transition-colors ${
              i < left ? 'bg-emerald-300 shadow-[0_0_6px_rgba(110,231,183,0.7)]' : 'bg-white/15'
            }`}
          />
        ))}
      </div>
      <div className='font-display text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70'>Air</div>
    </div>
  );
});

export const CooldownCluster = memo(function CooldownCluster({
  ability,
  rail,
  dash,
  airLeft,
  airMax,
}: CooldownClusterProps) {
  const { active, ...abilityPip } = ability;
  return (
    <div className='absolute bottom-6 right-6 flex items-end gap-3'>
      <div className='relative'>
        <CooldownPip {...abilityPip} />
        {active && (
          <span
            className='absolute -top-1 right-0 px-1 font-mono text-[8px] font-bold uppercase tracking-[0.1em] text-black'
            style={{ background: ability.accent }}
          >
            on
          </span>
        )}
      </div>
      <CooldownPip {...rail} />
      <CooldownPip {...dash} />
      <AirJumpPip left={airLeft} max={airMax} />
    </div>
  );
});

/* ── Voice chat panel (bottom-left) ─────────────────────────────────────── */

// The voice mesh status: mic state plus who is in it. Hidden until voice chat
// is on (Settings → Audio); the panel sits above the health readout and below
// chat.
const VOICE_ERROR_TEXT: Record<NonNullable<VoiceHud['error']>, string> = {
  denied: 'Microphone blocked — allow it in the browser',
  unavailable: 'Voice chat is not available in this browser',
  failed: 'Could not open the microphone',
};

export const VoicePanel = memo(function VoicePanel({ voice }: { voice: VoiceHud }) {
  const status = !voice.enabled
    ? 'Voice off'
    : voice.muted
      ? 'Mic muted'
      : voice.talking
        ? 'Talking'
        : 'Voice · hold to talk';
  return (
    <div className='pointer-events-none absolute bottom-24 left-6 z-20 flex w-[16rem] flex-col gap-[3px] font-mono text-[10px]'>
      <div className='hud-panel flex items-center gap-2 px-2 py-1'>
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            voice.talking ? 'bg-emerald-300' : voice.enabled ? 'bg-white/35' : 'bg-rose-400'
          }`}
        />
        <span className='uppercase tracking-[0.16em] text-white/70'>{status}</span>
        {voice.enabled && <span className='ml-auto text-white/30'>mute key</span>}
      </div>
      {voice.error && (
        <div className='hud-panel px-2 py-1 text-rose-300'>{VOICE_ERROR_TEXT[voice.error]}</div>
      )}
      {voice.peers.map((p) => (
        <div key={p.id} className='hud-panel flex items-center gap-2 px-2 py-[2px] text-white/70'>
          <span
            className={`h-1 w-1 rounded-full ${p.speaking ? 'bg-emerald-300' : p.connected ? 'bg-white/30' : 'bg-white/15'}`}
          />
          <span className='min-w-0 flex-1 truncate'>{p.name}</span>
          {!p.connected && <span className='text-white/25'>linking</span>}
        </div>
      ))}
    </div>
  );
});

/* ── Net status pill (bottom-left) ──────────────────────────────────────── */

export const NetStatusPill = memo(function NetStatusPill({
  status,
  peers,
  rttMs,
}: {
  status: NetStatus;
  peers: number;
  rttMs: number;
}) {
  const dot =
    status === 'open' ? 'bg-emerald-400' :
    status === 'connecting' ? 'bg-amber-400' :
    status === 'closed' || status === 'error' ? 'bg-rose-400' :
    'bg-white/40';
  const label =
    status === 'open' ? `LIVE · ${peers} · ${rttMs}ms` :
    status === 'connecting' ? 'connecting…' :
    status === 'closed' ? 'reconnecting' :
    status === 'error' ? 'error' :
    'offline';
  // Bottom-left (above the Streak readout): the top-right column is the killfeed +
  // FPS, and the pill used to paint over the 2nd killfeed row in any live match (#12).
  return (
    <div className='hud-panel absolute bottom-[5.5rem] left-6 flex items-center gap-1.5 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-white/85'>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </div>
  );
});

/* ── Accessibility: announcer captions ──────────────────────────────────── */

// The medal/drama/match callouts are otherwise audio + transient visuals only.
// This mirrors the current callout into an always-on screen-reader live region
// (so AT users hear "Double Kill", "Victory", etc.) and, when captions are on,
// shows it as on-screen text for deaf/HoH players.
export const CaptionBanner = memo(function CaptionBanner({ text }: { text: string }) {
  return (
    <div
      key={text}
      className='hud-caption pointer-events-none absolute bottom-28 left-1/2 -translate-x-1/2'
    >
      <span className='rounded-md bg-black/70 px-3 py-1.5 font-mono text-sm font-semibold uppercase tracking-[0.16em] text-white/90 shadow-lg'>
        {text}
      </span>
    </div>
  );
});

export const CaptionLayer = memo(function CaptionLayer({
  text,
  captions,
}: {
  text: string;
  captions: boolean;
}) {
  return (
    <>
      {/* Always present so screen readers announce callouts regardless of the
          visible-captions toggle. Only re-announces when the text changes. */}
      <div aria-live='assertive' aria-atomic='true' className='sr-only'>
        {text}
      </div>
      {captions && text && <CaptionBanner text={text} />}
    </>
  );
});
