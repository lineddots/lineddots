import { useRef, useState } from 'react';
import { DeckButton, ModalShell, SegButton, UtilButton } from '../deck';
import { toast } from '../deck-core';
import type { Settings } from '../app-types';
import type { MatchConfig } from '../LinedClient';
import { GAME_MODES, MAX_PLAYERS, ZOMBIE_MAX_ALIVE, type BotDifficulty, type GameMode } from '../game/constants';
import { MAPS } from '../game/map';
import { ONLINE_MAP_POOL } from '../game/arena-data';
import { registerSessionMap } from '../game/arena-map-data';
import { parseCommunityMap } from '../game/community-map';
import { inviteLink, copyInviteLink } from './helpers';
import { IconCopy, MapPicker } from './shared';
import './lobby.css';

const ONLINE_MAP_IDS: readonly string[] = ONLINE_MAP_POOL;

// Mode selector: three cards, each with the mode's blurb. `labels` lets the
// solo dialog keep its shorter names.
function ModePicker({
  value,
  onChange,
  labels,
  modes = GAME_MODES,
}: {
  value: GameMode;
  onChange: (m: GameMode) => void;
  labels?: Partial<Record<GameMode, string>>;
  modes?: typeof GAME_MODES;
}) {
  return (
    <div className='flex flex-col gap-2'>
      <div className='lb-field-label'>
        <span>Game mode</span>
      </div>
      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3' role='radiogroup' aria-label='Game mode'>
        {modes.map((m) => (
          <button
            key={m.id}
            type='button'
            role='radio'
            aria-checked={value === m.id}
            onClick={() => onChange(m.id)}
            className='lb-mode'
          >
            <span className='lb-mode-name'>{labels?.[m.id] ?? m.label}</span>
            <span className='lb-mode-sub'>{m.blurb}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function PlayersSlider({
  label,
  value,
  display,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <label className={`flex flex-col gap-2 ${disabled ? 'opacity-45' : ''}`}>
      <div className='lb-field-label'>
        <span>{label}</span>
        <b className='tabular-nums'>{display}</b>
      </div>
      <input
        type='range'
        min={2}
        max={MAX_PLAYERS}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className='deck-range'
      />
    </label>
  );
}

export function InviteModal({
  roomId,
  onEnter,
  onClose,
}: {
  roomId: string;
  onEnter: () => void;
  onClose: () => void;
}) {
  const link = inviteLink(roomId);
  const inputRef = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await copyInviteLink(link);
      toast('Copied invite link', { tone: 'ok' });
    } catch {
      // Clipboard API blocked (insecure context / permission) — select the
      // field so the user can copy manually instead of a silent no-op (#26c).
      inputRef.current?.select();
      toast('Link selected — press Ctrl/⌘+C to copy', { tone: 'warn' });
    }
  };
  return (
    <ModalShell title='Private Match' tone='emerald' onClose={onClose}>
      <p className='font-sans text-sm text-white/60'>
        Share this link with friends — it drops them straight into your lobby.
      </p>
      <div className='flex flex-col gap-2'>
        <div className='lb-field-label'>
          <span>Invite link</span>
        </div>
        <div className='lb-copy-row'>
          <input
            ref={inputRef}
            readOnly
            value={link}
            aria-label='Invite link'
            onFocus={(e) => e.currentTarget.select()}
            className='deck-input deck-input-sm min-w-0 flex-1'
          />
          <UtilButton onClick={copy} tone='cyan' sound='none' className='inline-flex shrink-0 items-center gap-1.5'>
            <IconCopy /> Copy
          </UtilButton>
        </div>
        <div className='lb-field-label !justify-start gap-2'>
          Lobby code <b>{roomId}</b>
        </div>
      </div>
      <DeckButton onClick={onEnter} solid accent='emerald' full center>
        Enter Match
      </DeckButton>
    </ModalShell>
  );
}

export function CreateOnlineModal({
  settings,
  mode,
  onChangeSettings,
  onChangeMode,
  onClose,
  onCreate,
}: {
  settings: Settings;
  mode: GameMode;
  onChangeSettings: (s: Settings) => void;
  onChangeMode: (m: GameMode) => void;
  onClose: () => void;
  onCreate: (opts: { mapId: string; isPublic: boolean; capacity: number; mode: GameMode }) => void;
}) {
  const [players, setPlayers] = useState(MAX_PLAYERS);
  const [mapId, setMapId] = useState(settings.mapId);
  const [isPublic, setIsPublic] = useState(true);

  // Online play has no bots — restrict to the human-friendly online pool.
  const onlineMaps = MAPS.filter((m) => ONLINE_MAP_IDS.includes(m.id));

  // Duel is always 1v1 — force the capacity to 2 regardless of the slider.
  const isDuel = mode === 'duel';
  const capacity = isDuel ? 2 : players;

  const create = () => {
    onChangeSettings({ ...settings, mapId });
    onCreate({ mapId, isPublic, capacity, mode });
  };

  return (
    <ModalShell
      title='Create Match'
      onClose={onClose}
      size='lg'
      scroll
      footer={
        <DeckButton onClick={create} solid accent='emerald' full center>
          {isPublic ? 'Create & Play' : 'Create & Get Link'}
        </DeckButton>
      }
    >
      <ModePicker value={mode} onChange={onChangeMode} modes={GAME_MODES.filter((m) => !m.soloOnly)} />
      <MapPicker label='Arena' maps={onlineMaps} value={mapId} onChange={setMapId} />
      <PlayersSlider
        label={isDuel ? 'Players' : 'Max players'}
        value={capacity}
        display={isDuel ? '1v1 (2 players)' : String(players)}
        disabled={isDuel}
        onChange={setPlayers}
      />
      <div className='flex flex-col gap-2'>
        <div className='lb-field-label'>
          <span>Visibility</span>
        </div>
        <div className='grid grid-cols-2 gap-2' role='group' aria-label='Visibility'>
          <SegButton active={isPublic} onClick={() => setIsPublic(true)}>
            Public
          </SegButton>
          <SegButton active={!isPublic} onClick={() => setIsPublic(false)}>
            Private
          </SegButton>
        </div>
        <div className='lb-note'>
          {isPublic
            ? 'Public matches appear in Open Lobbies for anyone to join.'
            : 'Private matches are invite-only — you’ll get a link to share.'}
        </div>
      </div>
    </ModalShell>
  );
}

export function CreateMatchModal({
  settings,
  onChangeSettings,
  onClose,
  onStart,
}: {
  settings: Settings;
  onChangeSettings: (s: Settings) => void;
  onClose: () => void;
  onStart: (config: MatchConfig) => void;
}) {
  const [players, setPlayers] = useState(MAX_PLAYERS);
  // Citadel is bomb-only: never carry a stale selection into another mode.
  const [mapId, setMapId] = useState(settings.mapId === 'citadel' ? 'causeway' : settings.mapId);
  const [difficulty, setDifficulty] = useState<BotDifficulty>(settings.difficulty);
  const [gameMode, setGameMode] = useState<GameMode>('ffa');
  const [bombSide, setBombSide] = useState<'attack' | 'defend'>('attack');
  const isBomb = gameMode === 'bomb';
  const isZombies = gameMode === 'zombies';
  // Community map paste-in (Solo vs Bots). Validated + registered for the
  // session, then played through the normal local match path.
  const [communityOpen, setCommunityOpen] = useState(false);
  const [communityText, setCommunityText] = useState('');
  const [communityError, setCommunityError] = useState('');
  const [communityName, setCommunityName] = useState('');

  // Duel is always 1v1 (1 bot), Bomb Defusal is a fixed 5v5 (9 bots), Zombies
  // uses a fixed pool of 8; FFA/TDM use the slider.
  const effPlayers = isBomb ? 10 : gameMode === 'duel' ? 2 : players;
  // Citadel is bomb-only; every other arena is available to every other mode.
  const soloMaps = isBomb
    ? MAPS.filter((m) => m.id === 'citadel')
    : MAPS.filter((m) => m.id !== 'citadel');

  const start = () => {
    const map = isBomb ? 'citadel' : mapId === 'citadel' ? 'causeway' : mapId;
    onChangeSettings({ ...settings, mapId: map, difficulty });
    onStart({
      mode: 'local',
      mapId: map,
      botCount: isBomb ? 9 : isZombies ? ZOMBIE_MAX_ALIVE : Math.max(1, effPlayers - 1),
      difficulty,
      gameMode,
      ...(isBomb ? { bombSide } : {}),
    });
  };

  return (
    <ModalShell
      title='Solo vs Bots'
      tone='amber'
      onClose={onClose}
      size='lg'
      scroll
      footer={
        <DeckButton onClick={start} solid accent='emerald' full center>
          Start Match
        </DeckButton>
      }
    >
      <ModePicker
        value={gameMode}
        onChange={(m) => {
          setGameMode(m);
          if (m === 'bomb') setMapId('citadel');
          else if (mapId === 'citadel') setMapId('causeway');
        }}
        labels={{ ffa: 'FFA', tdm: 'TDM', duel: 'Duel', bomb: 'Bomb', zombies: 'Zombies' }}
        modes={GAME_MODES.filter((m) => !m.onlineOnly)}
      />
      {isZombies && (
        <div className='lb-note'>
          Survive endless waves of zombies. They rush you and hit at close range — keep moving. One life; each
          cleared wave restores some health.
        </div>
      )}
      {isBomb && (
        <div className='flex flex-col gap-2'>
          <div className='lb-field-label'>
            <span>Your side</span>
          </div>
          <div className='grid grid-cols-2 gap-2' role='group' aria-label='Your side'>
            <SegButton active={bombSide === 'attack'} onClick={() => setBombSide('attack')}>
              Attack — plant
            </SegButton>
            <SegButton active={bombSide === 'defend'} onClick={() => setBombSide('defend')}>
              Defend — defuse
            </SegButton>
          </div>
          <div className='lb-note'>
            Citadel · first to 4 rounds. Attackers plant the spike; defenders stop them or defuse.
          </div>
        </div>
      )}
      <MapPicker label='Arena' maps={soloMaps} value={isBomb ? 'citadel' : mapId} onChange={setMapId} />
      <PlayersSlider
        label='Players'
        value={effPlayers}
        disabled={gameMode === 'duel' || isBomb || isZombies}
        display={
          isBomb
            ? '5v5 — you + 9 bots'
            : isZombies
              ? 'Endless waves — one life'
              : gameMode === 'duel'
                ? '2 (1 bot · 1v1)'
                : `${effPlayers} (${effPlayers - 1} ${effPlayers - 1 === 1 ? 'bot' : 'bots'}${gameMode === 'tdm' ? ' · 2 teams' : ''})`
        }
        onChange={setPlayers}
      />
      <DifficultyPicker value={difficulty} onChange={setDifficulty} />
      {!isBomb && <div className='flex flex-col gap-2'>
        <div className='lb-field-label'>
          <span>Community map</span>
          <UtilButton tone='cyan' sound='none' onClick={() => setCommunityOpen((v) => !v)}>
            {communityOpen ? 'Hide' : 'Paste a map'}
          </UtilButton>
        </div>
        {communityOpen && (
          <div className='flex flex-col gap-2'>
            <div className='lb-note'>
              Paste a Lined map JSON or share code (format: <code>v</code>, <code>name</code>, <code>boxes</code>,{' '}
              <code>spawns</code>). It is validated locally and played in this session only.
            </div>
            <textarea
              value={communityText}
              onChange={(e) => {
                setCommunityText(e.target.value);
                setCommunityError('');
              }}
              rows={6}
              spellCheck={false}
              placeholder='{"v":1,"name":"My Arena","boxes":[...],"spawns":[...]}'
              className='deck-input w-full resize-y font-mono text-[12px] leading-relaxed'
              aria-label='Community map JSON or share code'
            />
            {communityError && <div className='font-sans text-[12px] text-rose-300'>{communityError}</div>}
            {communityName && !communityError && (
              <div className='font-sans text-[12px] text-emerald-300'>Loaded “{communityName}” — press Start on this map.</div>
            )}
            <div className='flex flex-wrap gap-2'>
              <UtilButton
                tone='cyan'
                sound='none'
                onClick={() => {
                  const parsed = parseCommunityMap(communityText);
                  if (!parsed.ok) {
                    setCommunityError(parsed.error);
                    setCommunityName('');
                    return;
                  }
                  const id = `community-${Date.now().toString(36)}`;
                  registerSessionMap(id, parsed.map, parsed.theme);
                  setCommunityName(parsed.name);
                  setMapId(id);
                  toast(`Loaded ${parsed.name}`, { tone: 'ok' });
                }}
              >
                Load map
              </UtilButton>
              <UtilButton
                tone='cyan'
                sound='none'
                onClick={() => {
                  setCommunityText(JSON.stringify(COMMUNITY_EXAMPLE, null, 2));
                  setCommunityError('');
                  setCommunityName('');
                }}
              >
                Insert example
              </UtilButton>
              <UtilButton
                tone='cyan'
                sound='none'
                onClick={() => {
                  const parsed = parseCommunityMap(communityText);
                  if (!parsed.ok) {
                    setCommunityError(parsed.error);
                    return;
                  }
                  const id = `community-${Date.now().toString(36)}`;
                  registerSessionMap(id, parsed.map, parsed.theme);
                  onChangeSettings({ ...settings, difficulty });
                  onStart({ mode: 'local', mapId: id, botCount: Math.max(1, effPlayers - 1), difficulty, gameMode });
                }}
              >
                Play this map
              </UtilButton>
              <UtilButton tone='cyan' sound='none' onClick={() => window.location.assign('/editor')}>
                Open editor
              </UtilButton>
            </div>
          </div>
        )}
      </div>}
    </ModalShell>
  );
}

// The smallest complete arena: a 40 × 40 m shell with four spawns. Good enough
// to prove the format and to paste as a starting point.
const COMMUNITY_EXAMPLE = {
  v: 1,
  name: 'My Arena',
  theme: 'causeway',
  boxes: [
    [-20, -1, -20, 20, 0, 20, 'floor'],
    [-20, 12, -20, 20, 13, 20, 'cap'],
    [-20, 0, -20, -19, 12, 20, 'perimeter'],
    [19, 0, -20, 20, 12, 20, 'perimeter'],
    [-20, 0, -20, 20, 12, -19, 'perimeter'],
    [-20, 0, 19, 20, 12, 20, 'perimeter'],
    [-4, 0, -4, 4, 2.5, 4, 'cover'],
    [-12, 0, 8, -7, 1.6, 12, 'cover'],
    [7, 0, -12, 12, 1.6, -7, 'cover'],
  ],
  spawns: [
    [-15, 0.05, -15],
    [15, 0.05, -15],
    [-15, 0.05, 15],
    [15, 0.05, 15],
  ],
};

export function DifficultyPicker({
  value,
  onChange,
}: {
  value: BotDifficulty;
  onChange: (d: BotDifficulty) => void;
}) {
  const opts: BotDifficulty[] = ['easy', 'medium', 'hard'];
  return (
    <div className='flex flex-col gap-2'>
      <div className='lb-field-label'>
        <span>Bot difficulty</span>
      </div>
      <div className='grid grid-cols-3 gap-2' role='group' aria-label='Bot difficulty'>
        {opts.map((o) => (
          <SegButton key={o} active={value === o} onClick={() => onChange(o)}>
            {o}
          </SegButton>
        ))}
      </div>
    </div>
  );
}
