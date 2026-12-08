// Full-screen playback for a Verdict case's match footage.
//
// The bytes come from the server's own recording of the match (room-replay.ts),
// exported riding the reviewed account's eyes, so the reviewer sees what the
// player saw and did — not a screen capture the player could have edited, and
// not a replay link anyone can publish. The player is the existing
// ReplayViewer, so the arena, beams and bodies look like the game.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../backend';
import { ReplayViewer, type ReplayViewerState } from '../game/replay-viewer';
import { decodeReplay } from '../game/replay-codec';

type Evidence = { kind: string; label: string; detail: string; at: number };

const SPEEDS = [0.25, 0.5, 1, 2] as const;

function clock(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function VerdictReplay({
  caseId,
  target,
  evidence,
  practice = false,
  onClose,
}: {
  caseId: string;
  target: string;
  evidence: Evidence[];
  practice?: boolean;
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<ReplayViewer | null>(null);
  const [state, setState] = useState<ReplayViewerState | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<{ mapId: string; kills: number } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    let cancelled = false;
    let viewer: ReplayViewer | null = null;
    (async () => {
      try {
        const res = await apiFetch(`/api/verdict/cases/${encodeURIComponent(caseId)}/replay`, {
          credentials: 'same-origin',
        });
        if (!res.ok) throw new Error('unavailable');
        const data = decodeReplay(await res.arrayBuffer());
        if (cancelled || !canvasRef.current) return;
        setInfo({ mapId: data.mapId, kills: data.kills.length });
        viewer = new ReplayViewer(
          canvasRef.current,
          data,
          (s) => {
            if (!cancelled) setState(s);
          },
          // A review is quiet by default: no announcer, low mix.
          { announcerEnabled: false, volume: 0.4 },
        );
        viewerRef.current = viewer;
        await viewer.start();
      } catch {
        if (!cancelled) setError('This case replay could not be loaded.');
      }
    })();
    return () => {
      cancelled = true;
      viewer?.dispose();
      viewerRef.current = null;
    };
  }, [caseId]);

  // Play once the scene is ready. Depends only on `ready` so a pause is sticky.
  const startedRef = useRef(false);
  const ready = state?.ready ?? false;
  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;
    viewerRef.current?.play();
  }, [ready]);

  const seek = useCallback((sec: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.seek(Math.max(0, Math.min(viewer.duration, sec)));
  }, []);

  // Esc closes; Space toggles playback. Registered once.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      else if (e.code === 'Space') {
        e.preventDefault();
        viewerRef.current?.togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const t = state?.t ?? 0;
  const duration = state?.duration ?? 0;
  const playing = state?.playing ?? false;

  return createPortal(
    <div ref={rootRef} className='vdr-root'>
      <canvas ref={canvasRef} className='vdr-canvas' />

      {error ? (
        <div className='vdr-cover'>
          <p>{error}</p>
          <button type='button' onClick={onClose}>
            Close
          </button>
        </div>
      ) : !ready ? (
        <div className='vdr-cover'>
          <div className='vdr-spin' aria-hidden='true' />
          <p>Loading match footage…</p>
        </div>
      ) : null}

      <header className='vdr-head'>
        <div>
          <span className='vdr-tag'>{practice ? 'Practice clip' : 'Evidence replay'}</span>
          <strong>{target}'s eyes</strong>
          <span className='vdr-meta'>
            {practice ? 'constructed · ' : ''}
            {info ? `${info.mapId} · ${info.kills} kill${info.kills === 1 ? '' : 's'}` : ''}
          </span>
        </div>
        <button type='button' className='vdr-close' onClick={onClose} aria-label='Close the replay'>
          Close ✕
        </button>
      </header>

      <div className='vdr-spacer' />

      <footer className='vdr-controls'>
        {evidence.length > 0 && (
          <div className='vdr-evidence'>
            <span className='vdr-evidence-label'>Jump to a signal</span>
            {evidence.map((e, i) => {
              if (!duration) return null;
              // `at` is ms before the case opened; the recording ends at that
              // moment, so the signal sits that far back from the end.
              const at = Math.max(0, duration - e.at / 1000);
              return (
                <button
                  key={`${e.kind}-${i}`}
                  type='button'
                  className='vdr-pill'
                  title={e.detail}
                  onClick={() => seek(at)}
                >
                  {e.label}
                  <span>{clock(at)}</span>
                </button>
              );
            })}
          </div>
        )}
        {ready && (
          <div className='vdr-row'>
            <button
              type='button'
              className='vdr-play'
              onClick={() => viewerRef.current?.togglePlay()}
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            <span className='vdr-time'>{clock(t)}</span>
            <input
              className='vdr-range'
              type='range'
              aria-label='Scrub'
              min={0}
              max={Math.max(0.1, duration)}
              step={0.05}
              value={Math.min(t, duration)}
              onChange={(ev) => seek(parseFloat(ev.target.value))}
            />
            <span className='vdr-time vdr-time-end'>{clock(duration)}</span>
            <div className='vdr-speeds' role='group' aria-label='Playback speed'>
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type='button'
                  data-active={state?.speed === s}
                  onClick={() => viewerRef.current?.setSpeed(s)}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        )}
      </footer>
    </div>,
    document.body,
  );
}
