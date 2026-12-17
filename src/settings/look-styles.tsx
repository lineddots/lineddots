import { sfxProps } from '../deck-core';

export type LookStyle = 'deck' | 'neon' | 'glow' | 'clean' | 'flat' | 'low';

export type LookDef = {
  id: LookStyle;
  name: string;
  desc: string;
  patch: {
    lowSpec: boolean;
    bloom?: boolean;
    bloomIntensity?: number;
    vignette?: boolean;
    shadows?: boolean;
    antialias?: boolean;
  };
};

// Visual-style presets shared by the onboarding Look & Feel page and
// Settings → Video. Each one sets real Video settings, so picking it changes
// the arena glow, shadows and corners right away.
export const LOOK_STYLES: ReadonlyArray<LookDef> = [
  {
    id: 'deck',
    name: 'Deck',
    desc: 'Full effects: bloom, shadows and vignette.',
    patch: { lowSpec: false, bloom: true, bloomIntensity: 0.8, vignette: true, shadows: true, antialias: true },
  },
  {
    id: 'neon',
    name: 'Neon',
    desc: 'Strong bloom and dark corners: vivid lighting.',
    patch: { lowSpec: false, bloom: true, bloomIntensity: 1.4, vignette: true, shadows: true, antialias: true },
  },
  {
    id: 'glow',
    name: 'Glow',
    desc: 'Soft bloom with open edges: no vignette.',
    patch: { lowSpec: false, bloom: true, bloomIntensity: 0.8, vignette: false, shadows: true, antialias: true },
  },
  {
    id: 'clean',
    name: 'Clean',
    desc: 'No bloom or vignette: a clear view.',
    patch: { lowSpec: false, bloom: false, vignette: false, shadows: true, antialias: true },
  },
  {
    id: 'flat',
    name: 'Flat',
    desc: 'No glow, corners or shadows: even light.',
    patch: { lowSpec: false, bloom: false, vignette: false, shadows: false, antialias: true },
  },
  {
    id: 'low',
    name: 'Low-spec',
    desc: 'Lighter rendering for slower machines.',
    patch: { lowSpec: true },
  },
];

export type LookState = {
  lowSpec: boolean;
  bloom: boolean;
  bloomIntensity?: number;
  vignette: boolean;
  shadows: boolean;
  antialias: boolean;
};

// True when the current look settings match this preset exactly.
export function matchesLook(s: LookDef, st: LookState): boolean {
  if (s.id === 'low') return st.lowSpec;
  if (st.lowSpec) return false;
  const p = s.patch;
  return (
    p.bloom === st.bloom &&
    (p.bloomIntensity === undefined || Math.abs(p.bloomIntensity - (st.bloomIntensity ?? 0.8)) < 0.03) &&
    p.vignette === st.vignette &&
    p.shadows === st.shadows &&
    p.antialias === st.antialias
  );
}

// The active preset id, or null when the settings are custom.
export function lookIdFor(st: LookState): LookStyle | null {
  if (st.lowSpec) return 'low';
  return LOOK_STYLES.find((s) => matchesLook(s, st))?.id ?? null;
}

// Mini mock screen for the visual-style cards. Glow, dark corners and floor
// shadows show what each preset changes.
export function StylePreview({ look }: { look: LookDef }) {
  const p = look.patch;
  const low = p.lowSpec;
  const glow = !low && p.bloom ? (p.bloomIntensity ?? 0.8) : 0;
  const vignette = !low && !!p.vignette;
  const shadows = !low && !!p.shadows;
  const bg = low
    ? 'bg-[linear-gradient(180deg,#0b0d11,#161a21)]'
    : glow > 0
      ? 'bg-[linear-gradient(135deg,#1a2a47,#080f1c)]'
      : 'bg-[linear-gradient(135deg,#22314d,#0c1525)]';
  return (
    <div className={`relative mb-2 h-[70px] overflow-hidden border border-white/10 ${bg}`} aria-hidden='true'>
      {glow > 0 && (
        <span
          className='absolute -left-3 top-1 h-9 w-2/3 rounded-full bg-cyan-300/45 blur-md'
          style={{ opacity: Math.min(1, glow * 0.7) }}
        />
      )}
      {vignette && (
        <span className='absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.7)_100%)]' />
      )}
      <div className='absolute inset-0 flex gap-1.5 p-2'>
        <div className='flex w-[32%] flex-col gap-1'>
          <span className='h-1.5 w-3/4 bg-white/80' />
          <span className='h-1 w-full bg-white/25' />
          <span className='h-1 w-5/6 bg-white/20' />
          <span
            className={`mt-auto h-3.5 w-full border ${
              low ? 'border-white/25 bg-white/10' : 'border-cyan-300/40 bg-cyan-400/15'
            }`}
          />
        </div>
        <div className='relative flex-1 border border-white/10 bg-[#060a11]/70'>
          {low ? (
            <span className='absolute left-2 top-2 h-2 w-1/2 bg-white/50' />
          ) : (
            <span
              className={`absolute left-2 top-2 h-1.5 w-2/3 ${
                glow >= 1.2 ? 'bg-white shadow-[0_0_12px_3px_rgba(103,232,249,0.9)]' : 'bg-cyan-300/70'
              }`}
            />
          )}
          {shadows && <span className='absolute bottom-2 left-3 h-1 w-1/3 rounded-full bg-black/70 blur-[2px]' />}
          <span className='absolute bottom-2 right-2 h-1.5 w-1/3 bg-emerald-300/60' />
        </div>
      </div>
    </div>
  );
}

// The visual-style card grid for Settings → Video. Uses the same preview cards
// as the onboarding page.
export function LookStylePicker({
  settings,
  onPick,
}: {
  settings: LookState;
  onPick: (patch: LookDef['patch']) => void;
}) {
  const lookId = lookIdFor(settings);
  return (
    <div className='st-looks' role='group' aria-label='Visual styles'>
      {LOOK_STYLES.map((s) => {
        const active = lookId === s.id;
        return (
          <button
            key={s.id}
            type='button'
            aria-pressed={active}
            onClick={() => onPick(s.patch)}
            {...sfxProps('uiClick')}
            className='st-look'
          >
            <StylePreview look={s} />
            <span className='st-look-name'>{s.name}</span>
            <span className='st-look-desc'>{s.desc}</span>
          </button>
        );
      })}
    </div>
  );
}
