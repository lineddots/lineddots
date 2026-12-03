import { Skeleton } from '../deck';
import { itemDef } from '../game/items/catalog';
import { TIER_META } from '../game/items/types';
import { describeSeasonReward, type SeasonProgress, type SeasonReward } from '../game/season';
import { useNow } from './menu-hooks';
import { fmtCountdown } from './road-data';
import './menu.css';

// The free seasonal track: a compact line in the menu's Challenges widget and
// the full 12-tier track at the top of the Challenges dialog. Progression comes
// only from online match XP (server-derived) and resets with the ranked season
// key — there is no purchase and no premium lane.

const nameOf = (id: string): string => itemDef(id)?.name ?? id;
const rewardText = (r: SeasonReward): string => describeSeasonReward(r, nameOf);
const rewardTierColor = (r: SeasonReward): string => {
  if (r.type !== 'cosmetic') return 'rgba(255,255,255,.55)';
  const tier = itemDef(r.id)?.tier;
  return tier ? TIER_META[tier].color : '#67e8f9';
};

export function SeasonSummary({ season, guest }: { season: SeasonProgress | null; guest: boolean }) {
  const now = useNow();
  if (!season) return null;
  const pct = season.tiers.length > 0 ? Math.min(100, (season.tier / season.tiers.length) * 100) : 0;
  return (
    <div className='flex flex-col gap-2.5'>
      <div className='flex items-baseline justify-between gap-3'>
        <h3 className='font-sans text-[17px] font-semibold text-white/90'>
          {season.title}
          <span className='ml-2.5 font-sans text-[13px] font-medium normal-case tracking-normal text-white/50'>
            {guest ? 'free track' : `Tier ${season.tier} of ${season.tiers.length}`}
          </span>
        </h3>
        <span className='font-sans text-[13px] tabular-nums text-white/50'>
          Ends in {fmtCountdown(season.endsAt - now)}
        </span>
      </div>
      <div className='menu-chm-bar' aria-label={`Season progress: tier ${season.tier} of ${season.tiers.length}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className='font-sans text-[13px] text-white/55'>
        {guest
          ? 'Log in to earn season XP and claim the free rewards.'
          : season.tier >= season.tiers.length
            ? 'Track complete — every reward claimed. A new season resets the track.'
            : `${season.xp.toLocaleString()} season XP · next tier at ${season.tierXp.toLocaleString()}`}
      </div>
    </div>
  );
}

// Full track: 12 tiles, left to right, with the reached/claimed state.
export function SeasonTrack({ season, guest }: { season: SeasonProgress | null; guest: boolean }) {
  if (!season) return null;
  return (
    <section aria-label='Season track'>
      <SeasonSummary season={season} guest={guest} />
      <div className='mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4'>
        {season.tiers.map((t) => {
          const reached = !guest && season.tier >= t.tier;
          return (
            <div
              key={t.tier}
              data-tier={t.tier}
              data-reached={reached ? '1' : '0'}
              className={`flex min-w-0 flex-col gap-1 border px-2.5 py-2 ${
                reached ? 'border-emerald-400/40 bg-emerald-400/[0.06]' : 'border-white/10 bg-white/[0.02]'
              }`}
            >
              <div className='flex items-baseline justify-between gap-2'>
                <span className='font-display text-[13px] font-bold tabular-nums text-white/80'>T{t.tier}</span>
                <span className='font-sans text-[11px] tabular-nums text-white/40'>{t.xp.toLocaleString()} XP</span>
              </div>
              <span className='truncate font-sans text-[12px] font-medium' style={{ color: rewardTierColor(t.reward) }} title={rewardText(t.reward)}>
                {rewardText(t.reward)}
              </span>
              <span className='font-sans text-[11px] uppercase tracking-[.08em] text-white/35'>
                {guest ? 'Locked' : t.claimed ? 'Claimed' : reached ? 'Ready' : 'Locked'}
              </span>
            </div>
          );
        })}
      </div>
      <div className='mt-2 font-sans text-[12px] text-white/40'>
        Season XP comes from online matches; every tier pays automatically. Resets when the season ends.
      </div>
    </section>
  );
}

// The compact menu-widget line. Reads like a challenge row so it sits naturally
// above the daily/weekly groups.
export function SeasonStripLine({
  season,
  guest,
  onOpen,
}: {
  season: SeasonProgress | null;
  guest: boolean;
  onOpen: () => void;
}) {
  if (!season) return null;
  const width = season.tiers.length > 0 ? Math.min(100, (season.tier / season.tiers.length) * 100) : 0;
  return (
    <button type='button' onClick={onOpen} className='menu-ch-row w-full text-left' aria-label='Open the season track'>
      <span className='min-w-0 flex-1'>
        <span className='flex items-baseline justify-between gap-3'>
          <b className='truncate font-sans text-[13px] font-semibold text-white/80'>{season.title}</b>
          <span className='font-sans text-[11px] tabular-nums text-white/45'>
            {guest ? 'free' : `T${season.tier}/${season.tiers.length}`}
          </span>
        </span>
        <span className='menu-chm-bar mt-1.5 block'>
          <span style={{ width: `${width}%` }} />
        </span>
      </span>
    </button>
  );
}

export function SeasonLoading() {
  return <Skeleton className='h-[86px] w-full' />;
}
