// Loadout: the character and weapon pickers, moved from the main menu into the
// Locker. The live 3D stage previews the combatant or the chosen gun while you
// pick; every pick saves straight into settings exactly as the menu did.
import { useMemo, useState } from 'react';
import type { Settings } from '../app-types';
import { sfxProps } from '../deck-core';
import type { PreviewCosmetics, PreviewView } from '../game/character-preview';
import type { GunId, GunLoadout } from '../game/constants';
import { CharacterPicker } from '../locker/CharacterPicker';
import { LockerStage } from '../locker/LockerStage';
import { WeaponPicker } from '../locker/WeaponPicker';
import { keyLabel } from '../settings/keys';
import { previewCosmetics } from './slots';

type PreviewMode = 'character' | 'weapon';

export function LoadoutTab({
  settings,
  onChange,
}: {
  settings: Settings;
  onChange: (s: Settings) => void;
}) {
  const [view, setView] = useState<PreviewMode>('character');
  const [gunSlot, setGunSlot] = useState<'primary' | 'secondary'>('primary');
  const [pulseKey, setPulseKey] = useState(0);
  const gunId: GunId = gunSlot === 'primary' ? settings.loadout.primary : settings.loadout.secondary;
  const previewView: PreviewView = view === 'weapon' ? 'weapon' : 'full';
  const cos = useMemo<PreviewCosmetics>(
    () => ({
      ...previewCosmetics(settings.looks ?? {}, null, previewView, settings),
      gunId: view === 'weapon' ? gunId : undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.looks, settings.playerName, settings.reducedEffects, previewView, gunId, view],
  );

  const pickLoadout = (loadout: GunLoadout) => {
    onChange({ ...settings, loadout });
    if (loadout.primary !== settings.loadout.primary) {
      setGunSlot('primary');
      setView('weapon');
      setPulseKey((k) => k + 1);
    } else if (loadout.secondary !== settings.loadout.secondary) {
      setGunSlot('secondary');
      setView('weapon');
      setPulseKey((k) => k + 1);
    }
  };

  return (
    <div className='lk-body ec-loadout'>
      <LockerStage
        cos={cos}
        lowSpec={settings.lowSpec}
        offsetX={0}
        offsetY={0}
        tint={view === 'weapon' ? '#67e8f9' : '#a78bfa'}
        watermark={view === 'weapon' ? 'Weapon' : 'Character'}
        nameplate={null}
        pulseKey={pulseKey}
        replayKey={0}
      >
        <div className='ec-loadout-view' role='group' aria-label='Preview'>
          {(['character', 'weapon'] as const).map((m) => (
            <button
              key={m}
              type='button'
              aria-pressed={view === m}
              onClick={() => {
                setView(m);
                setPulseKey((k) => k + 1);
              }}
              {...sfxProps('tabSwitch')}
              className='ec-loadout-tab'
            >
              {m === 'character' ? 'Character' : 'Weapon'}
            </button>
          ))}
        </div>
      </LockerStage>
      <div className='deck-scroll ec-loadout-panel'>
        <div className='ec-loadout-in'>
          <header>
            <h3 className='ec-h1'>Loadout</h3>
            <p className='ec-sub'>
              Pick your character and your four weapons. The preview shows your pick. 1 / 2 / 3 / 4 swap slots in a match.
            </p>
          </header>
          <CharacterPicker
            value={settings.character}
            onChange={(character) => {
              onChange({ ...settings, character });
              setView('character');
              setPulseKey((k) => k + 1);
            }}
          />
          <WeaponPicker
            value={settings.loadout}
            guardKey={keyLabel(settings.keybinds.guard)}
            onChange={pickLoadout}
          />
        </div>
      </div>
    </div>
  );
}
