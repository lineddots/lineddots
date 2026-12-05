// The game's update log: what changed, newest first, in the player's words.
//
// One entry per release-day batch of changes. Entries are hand-maintained here
// (the log is player-facing copy, not a commit dump). Each entry carries a
// STABLE id: the "unread" badge in the menu keys off it, so adding an entry
// brings the badge back until the player opens the log again.
//
// Rendering: menu/UpdatesLog.tsx (the menu's "Update log" link). Storage is
// local to the browser, like the other menu prefs — no account required.

export type UpdateTag = 'new' | 'changes' | 'fixes';

export type UpdateEntry = {
  id: string; // stable forever — the seen set stores these
  date: string; // YYYY-MM-DD
  title: string;
  blurb: string; // one line under the title
  sections: ReadonlyArray<{ tag: UpdateTag; items: readonly string[] }>;
};

export const UPDATE_TAG_LABEL: Record<UpdateTag, string> = {
  new: 'New',
  changes: 'Changes',
  fixes: 'Fixes',
};

// Newest first. Keep the copy short: one line per item, no marketing.
export const UPDATE_LOG: readonly UpdateEntry[] = [
  {
    id: '2026-12-05-arsenal',
    date: '2026-12-05',
    title: 'A new arsenal',
    blurb: 'Two new primaries, two sidearms, and a model of its own for every gun.',
    sections: [
      {
        tag: 'new',
        items: [
          'Sniper — a scoped one-shot rifle for long lanes.',
          'RPG — a slow rocket with a radial blast.',
          'Handgun and revolver now fill the secondary slot.',
          'Every weapon has its own first-person model; the railgun keeps its coils.',
        ],
      },
      {
        tag: 'changes',
        items: [
          'Every gun has a magazine and a reload. Watch the readout before you push.',
          'Bots carry magazines too, reload on the same timer, and top up when they break off a fight.',
        ],
      },
      {
        tag: 'fixes',
        items: [
          'RPG rockets detonate on the body they hit instead of flying through to the wall behind.',
          'A respawned bot starts with a short spawn shield that drops the moment it fires.',
        ],
      },
    ],
  },
  {
    id: '2026-12-04-bomb-defusal',
    date: '2026-12-04',
    title: 'Bomb Defusal and loadouts',
    blurb: 'A 5v5 objective mode, four loadout slots, and a ground slide.',
    sections: [
      {
        tag: 'new',
        items: [
          'Bomb Defusal — 5v5 spike mode with its own map and objective-aware bots.',
          'Four loadout slots: primary, secondary, blade, frag.',
        ],
      },
      {
        tag: 'changes',
        items: [
          'Slide along the ground on the crouch key.',
          'Nearby bodies fade out instead of filling your screen.',
          'The melee blade is a proper lofted sword now.',
        ],
      },
      {
        tag: 'fixes',
        items: ['Weekly-challenge replays load again on Postgres.'],
      },
    ],
  },
  {
    id: '2026-12-03-seasons',
    date: '2026-12-03',
    title: 'Seasons, maps and modes',
    blurb: 'Seasons and the community map editor land, with a few gunplay changes.',
    sections: [
      {
        tag: 'new',
        items: ['Seasons with their own ranked ladder and rewards.', 'A dedicated community map editor.', 'More modes in the queue.'],
      },
      {
        tag: 'changes',
        items: ['The shotgun fires a real pellet spread.', 'Bots and guests get generated handles.'],
      },
    ],
  },
];

// ── "New notes" tracking (localStorage, per browser) ───────────────────────

const SEEN_KEY = 'lined-updates-seen';

// The entries this browser has already read, or null when the log has never
// been opened (a first visit treats every entry as new).
export function loadSeenUpdates(): Set<string> | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    if (!raw) return null;
    const arr: unknown = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === 'string')) : null;
  } catch {
    return null;
  }
}

export function saveSeenUpdates(ids: Iterable<string>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-200)));
  } catch {
    /* storage blocked — the badge just comes back next visit */
  }
}

// How many entries the badge should count.
export function unseenUpdateCount(seen: ReadonlySet<string> | null): number {
  if (!seen) return UPDATE_LOG.length;
  let n = 0;
  for (const entry of UPDATE_LOG) if (!seen.has(entry.id)) n += 1;
  return n;
}

export function isUpdateSeen(seen: ReadonlySet<string> | null, id: string): boolean {
  return !!seen?.has(id);
}

// "Dec 5, 2026" — UTC so the date never shifts with the reader's time zone.
export function formatUpdateDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
