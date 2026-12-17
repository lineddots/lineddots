// HUD editor: a live sample of the in-match HUD pieces that you can drag to
// move, resize and hide. It writes straight into settings.hudLayout (saved with
// the rest of Settings) — the real HUD reads the same layout through HudSlot.
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { sfxProps } from '../deck-core';
import type { Settings } from '../app-types';
import { DEFAULT_LOADOUT } from '../game/constants';
import type { KillfeedEntry, PlayerScore } from '../game/types';
import {
  DEFAULT_HUD_LAYOUT,
  HUD_ELEMENTS,
  HUD_OFFSET_LIMIT,
  HUD_SCALE_MAX,
  HUD_SCALE_MIN,
  defaultHudLayout,
  type HudElementId,
  type HudElementLayout,
} from '../hud-config';
import { HudSlot } from '../hud-slot';
import { FpsCounter, Killfeed, MiniLeaderboard, ScoreBoxes, Vitals } from '../ui/hud-quake';
import { SliderRow, ToggleRow } from './fields';

const SAMPLE_SCORES: PlayerScore[] = [
  { id: 'p1', name: 'You', isLocal: true, frags: 12, deaths: 4, bestStreak: 4, currentStreak: 2, accuracy: 46 },
  { id: 'p2', name: 'Nova', isLocal: false, frags: 9, deaths: 6, bestStreak: 3, currentStreak: 0, accuracy: null },
];

const SAMPLE_KILLFEED: KillfeedEntry[] = [
  { id: 1, killer: 'You', killerLocal: true, victim: 'Nova', weapon: 'rail', special: 'headshot', remaining: 3600, total: 3600 },
  { id: 2, killer: 'Nova', killerLocal: false, victim: 'Vex', weapon: 'rail', special: null, remaining: 3600, total: 3600 },
];

const NO_COOLDOWNS = { primary: 0, secondary: 0, melee: 0, utility: 0 };

export function HudEditor({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const layout = settings.hudLayout;
  const [selected, setSelected] = useState<HudElementId>('score');
  const stageRef = useRef<HTMLDivElement>(null);
  // Latest settings for handlers that outlive a render (pointer drag moves).
  const latest = useRef(settings);
  latest.current = settings;

  const setEl = (id: HudElementId, patch: Partial<HudElementLayout>) => {
    const s = latest.current;
    onChange({ ...s, hudLayout: { ...s.hudLayout, [id]: { ...s.hudLayout[id], ...patch } } });
  };

  const startDrag = (id: HudElementId, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setSelected(id);
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const start = { ...latest.current.hudLayout[id] };
    const px = e.clientX;
    const py = e.clientY;
    const clamp = (v: number) => Math.max(-HUD_OFFSET_LIMIT, Math.min(HUD_OFFSET_LIMIT, Math.round(v * 10) / 10));
    const move = (ev: PointerEvent) => {
      const dx = ((ev.clientX - px) / rect.width) * 100;
      const dy = ((ev.clientY - py) / rect.height) * 100;
      setEl(id, { x: clamp(start.x + dx), y: clamp(start.y + dy) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const ui = settings.uiScale || 1;
  const meta = HUD_ELEMENTS.find((el) => el.id === selected)!;
  const cur = layout[selected];

  return (
    <div className='hud-editor'>
      <div className='hud-editor-stage' ref={stageRef} data-hud-stage>
        <div className='hud-root hud-edit pointer-events-none absolute inset-0 select-none'>
          <div
            className='absolute left-0 top-0 origin-top-left'
            style={{ width: `${100 / ui}%`, height: `${100 / ui}%`, transform: `scale(${ui})` }}
          >
            <HudSlot
              id='score'
              layout={layout}
              editing
              selected={selected === 'score'}
              onPointerDown={(e) => startDrag('score', e)}
            >
              <ScoreBoxes
                scores={SAMPLE_SCORES}
                mode='ffa'
                teamScores={null}
                localTeam={null}
                fragLimit={25}
                modeState={null}
                localGgTier={0}
              />
            </HudSlot>
            <HudSlot
              id='leaderboard'
              layout={layout}
              editing
              selected={selected === 'leaderboard'}
              onPointerDown={(e) => startDrag('leaderboard', e)}
            >
              <MiniLeaderboard scores={SAMPLE_SCORES} />
            </HudSlot>
            <HudSlot
              id='killfeed'
              layout={layout}
              editing
              selected={selected === 'killfeed'}
              onPointerDown={(e) => startDrag('killfeed', e)}
            >
              <Killfeed entries={SAMPLE_KILLFEED} localName='You' />
            </HudSlot>
            <Vitals
              health={100}
              maxHealth={100}
              weapon='rail'
              slot='primary'
              loadout={DEFAULT_LOADOUT}
              slotCooldowns={NO_COOLDOWNS}
              melee='blade'
              utility='frag'
              guardOn={false}
              shieldHits={0}
              utilityCharges={1}
              utilityRecharge={1}
              blind={0}
              blockedFlash={0}
              ammo={5}
              magSize={5}
              reloading={false}
              reloadProgress={0}
              layout={layout}
              slotEdit={{ selected, onDragStart: startDrag }}
            />
            <HudSlot
              id='fps'
              layout={layout}
              editing
              selected={selected === 'fps'}
              onPointerDown={(e) => startDrag('fps', e)}
            >
              <FpsCounter fps={144} />
            </HudSlot>
          </div>
        </div>
      </div>

      <p className='hud-editor-help'>
        Drag any piece to move it. Click a piece or a name below, then set its size or hide it. The layout is saved
        with your settings.
      </p>

      <div className='hud-editor-chips' role='group' aria-label='HUD elements'>
        {HUD_ELEMENTS.map((el) => {
          const item = layout[el.id];
          const on = selected === el.id;
          return (
            <button
              key={el.id}
              type='button'
              className={`hud-editor-chip${on ? ' is-sel' : ''}${item.hidden ? ' is-hidden' : ''}`}
              aria-pressed={on}
              onClick={() => setSelected(el.id)}
              {...sfxProps('tabSwitch')}
            >
              {el.label}
              {item.hidden ? ' · hidden' : ''}
            </button>
          );
        })}
      </div>

      <div className='hud-editor-controls'>
        <SliderRow
          label={`${meta.label} size`}
          value={cur.scale}
          min={HUD_SCALE_MIN}
          max={HUD_SCALE_MAX}
          step={0.05}
          def={1}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => setEl(selected, { scale: v })}
        />
        <ToggleRow
          label={`Show ${meta.label.toLowerCase()}`}
          hint='Turn this HUD piece on or off in matches.'
          value={!cur.hidden}
          def={true}
          onChange={(v) => setEl(selected, { hidden: !v })}
        />
        <p className='hud-editor-pos'>
          Offset: {Math.round(cur.x)}% across, {Math.round(cur.y)}% down
        </p>
        <div className='hud-editor-actions'>
          <button
            type='button'
            className='hud-editor-btn'
            onClick={() => setEl(selected, { ...DEFAULT_HUD_LAYOUT[selected] })}
            {...sfxProps('uiClick')}
          >
            Reset {meta.label.toLowerCase()}
          </button>
          <button
            type='button'
            className='hud-editor-btn'
            onClick={() => {
              onChange({ ...latest.current, hudLayout: defaultHudLayout() });
              setSelected('score');
            }}
            {...sfxProps('uiBack')}
          >
            Reset all HUD
          </button>
        </div>
      </div>
    </div>
  );
}
