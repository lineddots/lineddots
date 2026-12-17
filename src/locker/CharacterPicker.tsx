// Locker character picker (Loadout tab): one card per character, naming the
// ability its right mouse button carries. The pick is local (abilities run on
// this client), so it sits next to the loadout rather than in the cosmetics.
import { sfxProps } from '../deck-core';
import { CHARACTER_ORDER, CHARACTERS, type CharacterId } from '../game/characters';

export function CharacterPicker({
  value,
  onChange,
}: {
  value: CharacterId;
  onChange: (id: CharacterId) => void;
}) {
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='deck-label'>Character</span>
        <span className='font-mono text-[9px] uppercase tracking-[0.12em] text-white/30'>
          RMB ability
        </span>
      </div>
      <div className='grid grid-cols-2 gap-1.5' role='group' aria-label='Character'>
        {CHARACTER_ORDER.map((id) => {
          const c = CHARACTERS[id];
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
                {c.name}
              </span>
              <span className='truncate font-sans text-[9px] leading-tight text-white/35'>
                {c.abilityName}
              </span>
            </button>
          );
        })}
      </div>
      <p className='font-sans text-[9px] leading-snug text-white/35'>{CHARACTERS[value].rules}</p>
    </div>
  );
}
