import { useCallback, useEffect, useState } from 'react';
import { shallowEqual, useStoreSlice, type HudStore } from '../hud-store';
import {
  ALL_COLLECTIBLES,
  STORY_INTRO,
  STORY_NPCS,
  STORY_REWARDS,
  collectibleById,
  storyLevelById,
} from '../game/story/campaign';
import type { StoryLevel, StoryLine, StorySpeaker } from '../game/story/types';
import {
  isLevelCleared,
  isLevelUnlocked,
  loadStorySave,
  markSeen,
  resetStorySave,
  type StorySave,
} from '../game/story/save';
import './story.css';

// Story Mode used to open as a flat menu. Now the hub is a walkable 3D world
// (the Relay Station, see src/game/story/hub.ts and src/game/maps/storyhub.ts):
// this component is only the light HUD over it — the nearest-interactable
// prompt, the resume card, and the panel that opens for a portal, a hologram
// or the archive. The world itself runs in the game canvas underneath.

const GOAL_LABEL: Record<string, string> = {
  reach: 'movement route',
  clear: 'arena sweep',
  shoot: 'precision trial',
  boss: 'boss encounter',
};

const SPEAKER_NAME: Record<StorySpeaker, string> = {
  kestrel: 'Kestrel',
  warden: 'The Warden',
  vantage: 'Vantage',
  record: 'Recovered record',
};

function ShardRow({ id }: { id: string }) {
  const c = collectibleById(id);
  if (!c) return null;
  return (
    <li className='story-archive-row'>
      <span className='story-archive-dot' aria-hidden='true' />
      <span className='min-w-0'>
        <b>{c.title}</b>
        <span>{c.text}</span>
      </span>
    </li>
  );
}

function DialogueSheet({
  title,
  subtitle,
  lines,
  onClose,
}: {
  title: string;
  subtitle: string;
  lines: StoryLine[];
  onClose: () => void;
}) {
  const [i, setI] = useState(0);
  const line = lines[Math.min(i, lines.length - 1)];
  const last = i >= lines.length - 1;
  if (!line) return null;
  return (
    <div className='story-sheet-backdrop' role='dialog' aria-modal='true' aria-label={`${title} dialogue`}>
      <div className='story-sheet'>
        <div className='story-sheet-head'>
          <div>
            <div className='story-kicker'>{subtitle}</div>
            <div className='story-sheet-title'>{title}</div>
          </div>
          <button type='button' className='story-x' onClick={onClose} aria-label='Close dialogue'>
            ✕
          </button>
        </div>
        <p className='story-line'>
          <span className='story-line-who'>{SPEAKER_NAME[line.speaker]}</span>
          {line.text}
        </p>
        <div className='story-sheet-foot'>
          <span className='story-count'>
            {i + 1} / {lines.length}
          </span>
          <button
            type='button'
            className='story-btn story-btn-primary'
            onClick={() => (last ? onClose() : setI(i + 1))}
          >
            {last ? 'Close' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

type Panel = { kind: 'mission'; id: string } | { kind: 'archive' } | null;
type Sheet = { title: string; subtitle: string; lines: StoryLine[]; onClose: () => void } | null;

function goalText(level: StoryLevel): string {
  if (level.goal === 'reach') return 'Follow the beacons to the exit';
  if (level.goal === 'clear') return `Frag ${level.goalTarget} sentries`;
  if (level.goal === 'shoot') return `Break ${level.goalTarget} relay spines`;
  return `Break ${level.goalTarget} Warden cores`;
}

export function StoryHubOverlay({
  store,
  onEnterMission,
  onExit,
  onReleaseLock,
  onRequestLock,
  onRefresh,
}: {
  store: HudStore;
  onEnterMission: (level: StoryLevel) => void;
  onExit: () => void;
  onReleaseLock: () => void;
  onRequestLock: () => void;
  onRefresh: () => void;
}) {
  const hub = useStoreSlice(
    store,
    (s) => ({
      near: s.storyHub?.near ?? null,
      prompt: s.storyHub?.prompt ?? null,
      cleared: s.storyHub?.cleared ?? 0,
      clearedTotal: s.storyHub?.clearedTotal ?? 0,
      records: s.storyHub?.records ?? 0,
      recordsTotal: s.storyHub?.recordsTotal ?? 0,
      revision: s.storyHub?.revision ?? 0,
      locked: s.locked,
    }),
    shallowEqual,
  );
  const [save, setSave] = useState<StorySave>(() => loadStorySave());
  const [panel, setPanel] = useState<Panel>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [intro, setIntro] = useState(() => !loadStorySave().seen.includes('intro'));
  const [confirmReset, setConfirmReset] = useState(false);

  // The hub bumped its save revision (archive reset, refresh): reload the
  // local snapshot so the panels show the new counters.
  useEffect(() => {
    setSave(loadStorySave());
  }, [hub.revision]);

  const closeAll = useCallback(
    (relock = true) => {
      setPanel(null);
      setSheet(null);
      setConfirmReset(false);
      if (relock) onRequestLock();
    },
    [onRequestLock],
  );

  const openSpot = useCallback(
    (id: string | null) => {
      if (!id) return;
      if (id === 'archive') {
        setPanel({ kind: 'archive' });
        onReleaseLock();
        return;
      }
      if (id.startsWith('mission:')) {
        setPanel({ kind: 'mission', id: id.slice(8) });
        onReleaseLock();
        return;
      }
      if (id.startsWith('npc:')) {
        const npcId = id.slice(4);
        const npc = STORY_NPCS.find((n) => n.id === npcId);
        if (!npc) return;
        const now = loadStorySave();
        setSave(now);
        const open = !npc.requires || now.cleared.includes(npc.requires);
        setSave(markSeen(now, `npc:${npc.id}`));
        setSheet({
          title: open ? npc.name : '???',
          subtitle: open ? npc.role : 'Signal dormant',
          lines: open
            ? [...npc.lines]
            : [{ speaker: 'record', text: 'This channel is dark. Restore the Outpost relay to hear it.' }],
          onClose: () => {
            setSheet(null);
            onRequestLock();
          },
        });
        onReleaseLock();
      }
    },
    [onReleaseLock, onRequestLock],
  );

  // E interacts with the nearest portal / hologram / archive terminal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyE' || e.repeat) return;
      if (!hub.locked || !hub.near || panel || sheet || intro) return;
      e.preventDefault();
      openSpot(hub.near);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hub.locked, hub.near, panel, sheet, intro, openSpot]);

  const level = panel?.kind === 'mission' ? storyLevelById(panel.id) : null;
  const levelCleared = level ? isLevelCleared(save, level.id) : false;
  const levelUnlocked = level ? isLevelUnlocked(save, level.id) : false;
  const levelFound = level ? level.collectibles.filter((c) => save.collectibles.includes(c.id)).length : 0;
  const activeWorld = 'Sector 01 · Rust Belt';
  const showResume = !intro && !panel && !sheet && !hub.locked;
  const showPrompt = !intro && !panel && !sheet && hub.locked && !!hub.near;

  return (
    <div className='story-hub'>
      <header className='story-hub-top'>
        <div className='story-hub-brand'>
          <div className='story-kicker'>Lined · single player</div>
          <div className='story-hub-name'>Relay Station</div>
          <div className='story-hub-sub'>The Forgotten Outpost · story hub</div>
        </div>
        <div className='story-hub-stats'>
          <div className='story-stat'>
            <b>
              {hub.cleared}/{hub.clearedTotal}
            </b>
            <span>missions cleared</span>
          </div>
          <div className='story-stat'>
            <b>
              {hub.records}/{hub.recordsTotal}
            </b>
            <span>records found</span>
          </div>
          <button
            type='button'
            className='story-btn'
            onClick={() => {
              closeAll(false);
              onExit();
            }}
          >
            Exit
          </button>
        </div>
      </header>

      <div className='story-hub-hint'>
        <span>
          <b>WASD</b> move
        </span>
        <span>
          <b>Mouse</b> look
        </span>
        <span>
          <b>E</b> interact
        </span>
        <span>
          <b>Esc</b> release cursor
        </span>
      </div>

      {showResume && (
        <div className='story-hub-center'>
          <div className='story-hub-resume'>
            <div className='story-kicker'>Story mode · Relay Station</div>
            <p>
              Walk the station. Step up to a mission portal, a hologram or the archive, then press{' '}
              <b>E</b>.
            </p>
            <button type='button' className='story-btn story-btn-primary' onClick={() => onRequestLock()}>
              Click to explore
            </button>
          </div>
        </div>
      )}

      {showPrompt && (
        <div className='story-hub-prompt'>
          <span className='story-hub-key'>E</span>
          <span className='story-hub-prompt-text'>{hub.prompt ?? 'Interact'}</span>
          <button
            type='button'
            className='story-btn story-btn-primary story-hub-prompt-btn'
            onClick={() => openSpot(hub.near)}
          >
            Interact
          </button>
        </div>
      )}

      {panel?.kind === 'mission' && level && (
        <div
          className='story-sheet-backdrop'
          role='dialog'
          aria-modal='true'
          aria-label={`Mission ${level.name}`}
          onClick={() => closeAll(true)}
        >
          <div className='story-sheet story-hub-panel' onClick={(e) => e.stopPropagation()}>
            <div className='story-sheet-head'>
              <div>
                <div className='story-kicker'>
                  {activeWorld} · Mission {level.index} · {GOAL_LABEL[level.goal]}
                  {level.timeLimit ? ` · ${level.timeLimit}s limit` : ''}
                </div>
                <h2 className='story-hub-panel-title'>{level.name}</h2>
              </div>
              <button
                type='button'
                className='story-x'
                onClick={() => closeAll(true)}
                aria-label='Close mission panel'
              >
                ✕
              </button>
            </div>
            <p className='story-detail-brief'>{level.brief}</p>
            <div className='story-detail-row'>
              <span>Goal</span>
              <b>{goalText(level)}</b>
            </div>
            <div className='story-detail-row'>
              <span>Records</span>
              <b>
                {levelFound}/{level.collectibles.length} recovered
              </b>
            </div>
            {level.reward && STORY_REWARDS[level.reward] && (
              <div className='story-detail-row'>
                <span>Reward</span>
                <b>
                  {STORY_REWARDS[level.reward].name} — {STORY_REWARDS[level.reward].kind}{' '}
                  cosmetic, story only
                </b>
              </div>
            )}
            <div className='story-actions'>
              <button
                type='button'
                className='story-btn story-btn-primary'
                disabled={!levelUnlocked}
                onClick={() => {
                  closeAll(false);
                  onEnterMission(level);
                }}
              >
                {levelCleared ? 'Replay mission' : 'Enter mission'}
              </button>
              {level.intro.length > 0 && (
                <button
                  type='button'
                  className='story-btn'
                  onClick={() =>
                    setSheet({
                      title: level.name,
                      subtitle: 'Mission briefing',
                      lines: [...level.intro],
                      onClose: () => setSheet(null),
                    })
                  }
                >
                  Briefing
                </button>
              )}
              <button type='button' className='story-btn' onClick={() => closeAll(true)}>
                Close
              </button>
            </div>
            {!levelUnlocked && (
              <p className='story-lock-note'>Clear the previous mission in this region to open it.</p>
            )}
          </div>
        </div>
      )}

      {panel?.kind === 'archive' && (
        <div
          className='story-sheet-backdrop'
          role='dialog'
          aria-modal='true'
          aria-label='Station archive'
          onClick={() => closeAll(true)}
        >
          <div className='story-sheet story-hub-panel story-hub-archive' onClick={(e) => e.stopPropagation()}>
            <div className='story-sheet-head'>
              <div>
                <div className='story-kicker'>Relay Station · recovered records</div>
                <h2 className='story-hub-panel-title'>
                  Archive <span className='story-hub-count'>{save.collectibles.length}/{ALL_COLLECTIBLES.length}</span>
                </h2>
              </div>
              <button
                type='button'
                className='story-x'
                onClick={() => closeAll(true)}
                aria-label='Close archive'
              >
                ✕
              </button>
            </div>
            {save.collectibles.length === 0 ? (
              <p className='story-side-note'>
                Nothing recovered yet. Green shards sit off the main route in every mission.
              </p>
            ) : (
              <ul className='story-archive story-hub-archive-list'>
                {save.collectibles.map((id) => (
                  <ShardRow key={id} id={id} />
                ))}
              </ul>
            )}
            <div className='story-actions story-hub-archive-actions'>
              <button
                type='button'
                className='story-btn story-btn-quiet'
                onClick={() => {
                  if (confirmReset) {
                    const next = resetStorySave();
                    setSave(next);
                    setConfirmReset(false);
                    onRefresh();
                  } else setConfirmReset(true);
                }}
              >
                {confirmReset ? 'Tap again to erase campaign progress' : 'Reset campaign progress'}
              </button>
              <button type='button' className='story-btn' onClick={() => closeAll(true)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {intro && (
        <DialogueSheet
          title='Kestrel'
          subtitle='First contact · relay station'
          lines={[...STORY_INTRO]}
          onClose={() => {
            setIntro(false);
            setSave(markSeen(loadStorySave(), 'intro'));
            onRequestLock();
          }}
        />
      )}
      {sheet && (
        <DialogueSheet
          title={sheet.title}
          subtitle={sheet.subtitle}
          lines={sheet.lines}
          onClose={() => {
            sheet.onClose();
          }}
        />
      )}
    </div>
  );
}
