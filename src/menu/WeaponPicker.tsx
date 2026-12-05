// Main-menu loadout picker: the two gun slots. The primary slot picks from the
// main arsenal, the secondary from the sidearms, so the slots never collide.
// Slots 3 (blade) and 4 (frag) are fixed kit, so they only get a readout here.
// Normal modes start you holding the primary; 1 / 2 / 3 / 4 swap in match. Gun
// Game ignores the guns and assigns each tier its own weapon.
import { sfxProps } from '../deck-core';
import {
  PRIMARY_GUNS,
  SECONDARY_GUNS,
  WEAPONS,
  type GunId,
  type GunLoadout,
  type PrimaryGunId,
  type SecondaryGunId,
} from '../game/constants';

const ROLE: Record<GunId, string> = {
  rail: 'One shot',
  rifle: 'Full auto',
  shotgun: 'Close range',
  sniper: 'Long range',
  rpg: 'Splash damage',
  handgun: 'Fast sidearm',
  revolver: 'Heavy sidearm',
};

function GunRow<T extends GunId>({
  slot,
  pool,
  value,
  onChange,
}: {
  slot: 'primary' | 'secondary';
  pool: readonly T[];
  value: T;
  onChange: (g: T) => void;
}) {
  return (
    <div>
      <span className='deck-label capitalize'>{slot}</span>
      <div
        className={`mt-1.5 grid gap-1.5 ${pool.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}
        role='group'
        aria-label={`${slot} weapon`}
      >
        {pool.map((id) => {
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
    </div>
  );
}

export function WeaponPicker({
  value,
  onChange,
}: {
  value: GunLoadout;
  onChange: (l: GunLoadout) => void;
}) {
  // The pools are disjoint, so a plain assignment is always a legal loadout.
  const pickPrimary = (primary: PrimaryGunId) => onChange({ ...value, primary });
  const pickSecondary = (secondary: SecondaryGunId) => onChange({ ...value, secondary });
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='deck-label'>Loadout</span>
        <span className='font-mono text-[9px] uppercase tracking-[0.12em] text-white/30'>
          1 / 2 / 3 / 4 in match
        </span>
      </div>
      <GunRow slot='primary' pool={PRIMARY_GUNS} value={value.primary} onChange={pickPrimary} />
      <GunRow slot='secondary' pool={SECONDARY_GUNS} value={value.secondary} onChange={pickSecondary} />
      <div className='flex items-center gap-3 border-t border-white/10 pt-2 font-sans text-[9px] uppercase tracking-[0.12em] text-white/40'>
        <span>
          <span className='text-white/70'>3</span> Blade
        </span>
        <span>
          <span className='text-white/70'>4</span> Frag
        </span>
        <span className='ml-auto normal-case tracking-normal text-white/25'>
          Gun Game assigns its own ladder.
        </span>
      </div>
    </div>
  );
}
