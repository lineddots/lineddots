import { sfxProps } from '../deck-core';
import type { UiStyle } from '../app-types';

export type UiStyleDef = {
  id: UiStyle;
  name: string;
  desc: string;
  accent: string;
  accentSoft: string;
  panel: string;
  bg: string;
  glow: number;
};

// UI themes for menus and the HUD (Settings → Video → UI style). The CSS
// variables live in src/ui-theme.css; these values drive the preview cards.
export const UI_STYLES: ReadonlyArray<UiStyleDef> = [
  {
    id: 'deck',
    name: 'Deck',
    desc: 'Cyan command deck: grid, glow and clipped panels.',
    accent: '#22d3ee',
    accentSoft: '#67e8f9',
    panel: '#0b0c0f',
    bg: '#070708',
    glow: 1,
  },
  {
    id: 'neon',
    name: 'Neon',
    desc: 'Magenta glow and deep violet panels.',
    accent: '#e879f9',
    accentSoft: '#f0abfc',
    panel: '#12081a',
    bg: '#0a0612',
    glow: 1.5,
  },
  {
    id: 'glow',
    name: 'Glow',
    desc: 'Mint glow with soft teal panels.',
    accent: '#34d399',
    accentSoft: '#6ee7b7',
    panel: '#07110e',
    bg: '#050b09',
    glow: 1.25,
  },
  {
    id: 'clean',
    name: 'Clean',
    desc: 'Silver text and crisp panels, no glow.',
    accent: '#cbd5e1',
    accentSoft: '#e2e8f0',
    panel: '#0e1014',
    bg: '#08090b',
    glow: 0,
  },
  {
    id: 'flat',
    name: 'Flat',
    desc: 'Blue accent, solid panels, no glow or grid.',
    accent: '#60a5fa',
    accentSoft: '#93c5fd',
    panel: '#0b0d12',
    bg: '#07080b',
    glow: 0,
  },
];

function UiStylePreview({ style }: { style: UiStyleDef }) {
  return (
    <div
      className='relative mb-2 h-[70px] overflow-hidden border border-white/10'
      style={{ background: style.bg }}
      aria-hidden='true'
    >
      {style.glow > 0 && (
        <span
          className='absolute -left-3 top-1 h-9 w-2/3 rounded-full blur-md'
          style={{ background: style.accent, opacity: Math.min(0.6, style.glow * 0.35) }}
        />
      )}
      <div className='absolute inset-0 flex gap-1.5 p-2'>
        <div className='flex w-[32%] flex-col gap-1'>
          <span className='h-1.5 w-3/4 bg-white/80' />
          <span className='h-1 w-full bg-white/25' />
          <span className='h-1 w-5/6 bg-white/20' />
          <span
            className='mt-auto h-3.5 w-full border'
            style={{ borderColor: style.accent, background: `${style.accent}22` }}
          />
        </div>
        <div className='relative flex-1 border border-white/10' style={{ background: style.panel }}>
          <span
            className='absolute left-2 top-2 h-1.5 w-2/3'
            style={{
              background: style.accentSoft,
              boxShadow: style.glow > 0 ? `0 0 ${8 * style.glow}px ${style.accent}` : undefined,
            }}
          />
          <span className='absolute bottom-2 right-2 h-1.5 w-1/3 bg-emerald-300/60' />
        </div>
      </div>
    </div>
  );
}

export function UiStylePicker({ value, onPick }: { value: UiStyle; onPick: (id: UiStyle) => void }) {
  return (
    <div className='st-looks' role='group' aria-label='UI styles'>
      {UI_STYLES.map((s) => {
        const active = value === s.id;
        return (
          <button
            key={s.id}
            type='button'
            aria-pressed={active}
            onClick={() => onPick(s.id)}
            {...sfxProps('uiClick')}
            className='st-look'
          >
            <UiStylePreview style={s} />
            <span className='st-look-name'>{s.name}</span>
            <span className='st-look-desc'>{s.desc}</span>
          </button>
        );
      })}
    </div>
  );
}
