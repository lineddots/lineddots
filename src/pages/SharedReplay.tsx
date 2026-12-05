import { useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DEFAULT_SETTINGS } from '../settings/codec';
import { ReplayViewerOverlay } from '../panels/ReplayOverlay';

// Public rewatch page for a shared replay link (/r/<id>). No lobby, no account:
// it mounts the same viewer the Weekly Challenge uses, so a link sent to anyone
// opens straight into the run.
export default function SharedReplay() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const home = useCallback(() => navigate('/'), [navigate]);
  const valid = !!id && /^[A-Za-z0-9_-]{8,32}$/.test(id);

  if (!valid) {
    return (
      <div className='menu-root fixed inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-white'>
        <div className='font-display text-xl font-bold uppercase tracking-[0.06em]'>Replay link not valid</div>
        <p className='font-sans max-w-sm text-[13px] leading-relaxed text-white/55'>
          This link is missing its replay id. Ask for a fresh link, or head back to the arena.
        </p>
        <button
          type='button'
          onClick={home}
          className='clip-deck-sm border border-cyan-300/60 bg-cyan-400/[0.12] px-4 py-2 font-display text-[12px] font-semibold uppercase tracking-[0.08em] text-cyan-100'
        >
          Back to Lined
        </button>
      </div>
    );
  }

  return (
    <ReplayViewerOverlay shareId={id} playerName='Shared replay' settings={DEFAULT_SETTINGS} onClose={home} />
  );
}
