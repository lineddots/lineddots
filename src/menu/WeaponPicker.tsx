// Main-menu starting-weapon picker. Normal modes start you on the chosen gun;
// Gun Game ignores it and assigns each tier its own weapon. The in-match HUD's
// 1 / 2 / 3 slots still swap between all three at any time.
import { sfxProps } from '../deck-core';
import { WEAPONS, WEAPON_ORDER, type WeaponId } from '../game/constants';

const ROLE: Record<WeaponId, string> = {
  rail: 'One shot',
  rifle: 'Full auto',
  shotgun: 'Close range',
};

export function WeaponPicker({
  value,
  onChange,
}: {
  value: WeaponId;
  onChange: (w: WeaponId) => void;
}) {
  return (
    <div>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='deck-label'>Starting gun</span>
        <span className='font-mono text-[9px] uppercase tracking-[0.12em] text-white/30'>
          1 / 2 / 3 swaps in match
        </span>
      </div>
      <div className='mt-1.5 grid grid-cols-3 gap-1.5' role='group' aria-label='Starting gun'>
        {WEAPON_ORDER.map((id) => {
          const active = value === id;
          return (
            <button
              key={id}
              type='button'
              aria-pressed={active}
              onClick={() => onChange(id)}
              {...sfxProps('uiClick')}
              className={`clip-deck-sm flex min-w-0 flex-col gap-0.5 border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-cyan-300/70 bg-cyan-400/[0.12] text-cyan-100'
                  : 'border-white/10 bg-black/35 text-white/55 hover:border-white/25 hover:text-white/80'
              }`}
            >
              <span className='font-display text-[11px] font-bold uppercase leading-tight tracking-[0.08em]'>
                {WEAPONS[id].name}
              </span>
              <span className='truncate font-sans text-[9px] leading-tight text-white/35'>
                {ROLE[id]}
              </span>
            </button>
          );
        })}
      </div>
      <p className='mt-1 font-sans text-[9px] leading-tight text-white/25'>
        Gun Game assigns its own ladder.
      </p>
    </div>
  );
}
