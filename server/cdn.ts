// CDN cache policy for the edge in front of the origin (Cloudflare → Railway).
//
// Two headers, deliberately different. `Cache-Control` governs the browser and
// `CDN-Cache-Control` governs the edge; Cloudflare prefers the latter, so a long
// shared copy can sit at the edge without making a client keep a stale file.
//
// HTML runs the other way on purpose: every page route answers `private` at the
// edge even when the browser may cache it. A page held in the edge cache would
// be served before the origin sees the request, which would bypass under-attack
// mode (server/attack-mode.ts) and keep a deploy's old shell alive. Assets are
// content-hashed or stable-named, so they are the part worth caching.
import type { Response } from 'express';

export type CdnPolicy = { browser: string; edge: string };

export const CDN = {
  // Vite build output under /assets: content-hashed, immutable everywhere.
  asset: {
    browser: 'public, max-age=31536000, immutable',
    edge: 'public, max-age=31536000, immutable',
  },
  // Stable-named public files (models/*.glb, sounds, fonts, og-image). A day
  // fresh in the browser, a week at the edge — a player surge cold-loading these
  // is what starves the game socket's egress on the Node origin.
  file: {
    browser: 'public, max-age=86400, stale-while-revalidate=604800',
    edge: 'public, max-age=604800, stale-while-revalidate=604800',
  },
  // A shared replay (/r/<id> bytes): one id, one immutable payload.
  replay: {
    browser: 'public, max-age=31536000, immutable',
    edge: 'public, max-age=31536000, immutable',
  },
  // A weekly-challenge replay: replaced when the player beats the run.
  weeklyReplay: {
    browser: 'public, max-age=60',
    edge: 'public, max-age=300',
  },
  // Public aggregate reads the lobby polls (/api/live). Short enough that the
  // readout stays honest, long enough that the edge absorbs the polling.
  live: {
    browser: 'public, max-age=5',
    edge: 'public, max-age=15, stale-while-revalidate=30',
  },
  // Public HTML that changes (profiles, leaderboard): browser only.
  page: {
    browser: 'public, max-age=60',
    edge: 'private, no-store',
  },
  // Long-lived public HTML (the static content pages).
  pageLong: {
    browser: 'public, max-age=3600',
    edge: 'private, no-store',
  },
  // The SPA shell: revalidate in the browser, never at the edge.
  shell: {
    browser: 'no-cache',
    edge: 'private, no-store',
  },
  // Personalized or mutated responses.
  private: {
    browser: 'no-store',
    edge: 'no-store',
  },
} satisfies Record<string, CdnPolicy>;

export function setCdnCache(res: Response, policy: CdnPolicy): void {
  res.setHeader('Cache-Control', policy.browser);
  res.setHeader('CDN-Cache-Control', policy.edge);
}

const LABELS: Record<keyof typeof CDN, string> = {
  asset: 'Build assets (/assets)',
  file: 'Public files (models, sounds, fonts)',
  replay: 'Shared replay bytes (/r/<id>)',
  weeklyReplay: 'Weekly-challenge replay',
  live: 'Live concurrency (/api/live)',
  page: 'Public pages (profiles, leaderboard)',
  pageLong: 'Content pages (SEO)',
  shell: 'The app shell',
  private: 'Signed-in / mutable responses',
};

// The policies as served, for the admin console (Operate → Edge).
export function cdnPolicySummary(): { name: string; label: string; browser: string; edge: string }[] {
  return (Object.keys(CDN) as (keyof typeof CDN)[]).map((name) => ({
    name,
    label: LABELS[name],
    ...CDN[name],
  }));
}
