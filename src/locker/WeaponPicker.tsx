// Locker loadout picker (Loadout tab): all four slots. The primary picks from the main
// arsenal, the secondary from the sidearms, slot 3 from the melee (blade, katana
// or riot shield) and slot 4 from the utilities (frag, med kit, flashbang,
// smoke). Normal modes start you holding the primary; 1 / 2 / 3 / 4 swap in
// match. Gun Game ignores the guns and assigns each tier its own weapon.
import { sfxProps } from '../deck-core';
import {
  MELEE_IDS,
  MELEE_INFO,
  PRIMARY_GUNS,
  SECONDARY_GUNS,
  UTILITY_IDS,
  UTILITY_INFO,
  WEAPONS,
  type GunId,
  type GunLoadout,
  type MeleeId,
  type PrimaryGunId,
  type SecondaryGunId,
  type UtilityId,
} from '../game/constants';

const ROLE: Record<GunId, string> = {
  rail: 'One shot',
  rifle: 'Full auto',
  shotgun: 'Close range',
  sniper: 'Long range',
  rpg: 'Splash damage',
  gl: 'Lobbed blast',
  handgun: 'Fast sidearm',
  revolver: 'Heavy sidearm',
  uzi: 'Spray sidearm',
  flare: 'Lobbed marker',
  burst: 'Burst fire',
  wildcat: 'Fast auto',
  flame: 'Close fire cone',
  minigun: 'Heavy auto',
  spray: 'Fast spray',
  shorty: 'Pocket shotgun',
};

function ItemRow<T extends string>({
  slot,
  pool,
  label,
  nameOf,
  blurbOf,
  value,
  onChange,
}: {
  slot: string;
  pool: readonly T[];
  label: string;
  nameOf: (id: T) => string;
  blurbOf: (id: T) => string;
  value: T;
  onChange: (id: T) => void;
}) {
  const cols = pool.length >= 4 ? 'grid-cols-2' : pool.length === 3 ? 'grid-cols-3' : 'grid-cols-2';
  return (
    <div>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='deck-label'>{label}</span>
        <span className='font-mono text-[9px] uppercase tracking-[0.12em] text-white/30'>{slot}</span>
      </div>
      <div className={`mt-1.5 grid gap-1.5 ${cols}`} role='group' aria-label={`${label} item`}>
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
                {nameOf(id)}
              </span>
              <span className='truncate font-sans text-[9px] leading-tight text-white/35'>{blurbOf(id)}</span>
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
  guardKey = 'Q',
}: {
  value: GunLoadout;
  onChange: (l: GunLoadout) => void;
  guardKey?: string; // the bound guard key, so the hint follows a rebind
}) {
  // The pools are disjoint, so a plain assignment is always a legal loadout.
  const pickPrimary = (primary: PrimaryGunId) => onChange({ ...value, primary });
  const pickSecondary = (secondary: SecondaryGunId) => onChange({ ...value, secondary });
  const pickMelee = (melee: MeleeId) => onChange({ ...value, melee });
  const pickUtility = (utility: UtilityId) => onChange({ ...value, utility });
  const gunName = (id: GunId) => WEAPONS[id].name;
  const gunBlurb = (id: GunId) => ROLE[id];
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='deck-label'>Loadout</span>
        <span className='font-mono text-[9px] uppercase tracking-[0.12em] text-white/30'>
          1 / 2 / 3 / 4 in match
        </span>
      </div>
      <ItemRow
        slot='1'
        label='Primary'
        pool={PRIMARY_GUNS}
        nameOf={gunName}
        blurbOf={gunBlurb}
        value={value.primary}
        onChange={pickPrimary}
      />
      <ItemRow
        slot='2'
        label='Secondary'
        pool={SECONDARY_GUNS}
        nameOf={gunName}
        blurbOf={gunBlurb}
        value={value.secondary}
        onChange={pickSecondary}
      />
      <ItemRow
        slot='3'
        label='Melee'
        pool={MELEE_IDS}
        nameOf={(id) => MELEE_INFO[id].name}
        blurbOf={(id) => MELEE_INFO[id].blurb}
        value={value.melee}
        onChange={pickMelee}
      />
      <ItemRow
        slot='4'
        label='Utility'
        pool={UTILITY_IDS}
        nameOf={(id) => UTILITY_INFO[id].name}
        blurbOf={(id) => UTILITY_INFO[id].blurb}
        value={value.utility}
        onChange={pickUtility}
      />
      <div className='flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/10 pt-2 font-sans text-[9px] uppercase tracking-[0.12em] text-white/40'>
        <span>
          <span className='text-white/70'>3</span> hold {guardKey} to guard (katana / shield)
        </span>
        <span>
          <span className='text-white/70'>4</span> fires the utility
        </span>
        <span className='ml-auto normal-case tracking-normal text-white/25'>Gun Game assigns its own ladder.</span>
      </div>
    </div>
  );
}
