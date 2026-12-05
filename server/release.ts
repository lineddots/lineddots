// Desktop build downloads for the landing page.
//
// The client asks this route instead of GitHub directly: the app's CSP only
// allows same-origin connections, and one cached lookup here keeps a burst of
// landings from burning GitHub's unauthenticated rate limit (60/hour per IP).
//
// A repo with no published release answers 404 upstream. That is not an error
// — it just means the buttons stay disabled — so it is cached as an empty
// release rather than surfaced as a failure.

import { Router } from 'express';

const LATEST_RELEASE = 'https://api.github.com/repos/lineddots/lineddots/releases/latest';
const OK_CACHE_MS = 10 * 60_000;
const FAIL_CACHE_MS = 60_000;
const UPSTREAM_TIMEOUT_MS = 6_000;

export type DesktopRelease = {
  /** Release tag, e.g. "v1.2.0". Null when nothing is published. */
  tag: string | null;
  /** Direct download URL for the Windows installer, or null. */
  exe: string | null;
  /** Direct download URL for the macOS disk image, or null. */
  dmg: string | null;
};

const EMPTY: DesktopRelease = { tag: null, exe: null, dmg: null };

function assetUrl(assets: unknown[], match: RegExp): string | null {
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue;
    const { name, browser_download_url: url } = asset as {
      name?: unknown;
      browser_download_url?: unknown;
    };
    if (typeof name === 'string' && typeof url === 'string' && match.test(name)) return url;
  }
  return null;
}

// Exported for the headless check: release JSON in, download URLs out.
export function pickDesktopRelease(json: unknown): DesktopRelease {
  const release = (json ?? {}) as { tag_name?: unknown; assets?: unknown };
  const assets = Array.isArray(release.assets) ? release.assets : [];
  return {
    tag: typeof release.tag_name === 'string' && release.tag_name ? release.tag_name : null,
    exe: assetUrl(assets, /\.exe$/i),
    dmg: assetUrl(assets, /\.dmg$/i),
  };
}

async function fetchLatest(): Promise<DesktopRelease> {
  const res = await fetch(LATEST_RELEASE, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'lined-site',
    },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (res.status === 404) return EMPTY;
  if (!res.ok) throw new Error(`release lookup failed: ${res.status}`);
  return pickDesktopRelease(await res.json());
}

let cache: { at: number; ok: boolean; release: DesktopRelease } | null = null;
let inflight: Promise<DesktopRelease> | null = null;

export const releaseRouter = Router();

releaseRouter.get('/release', async (_req, res): Promise<void> => {
  const now = Date.now();
  if (cache && now - cache.at < (cache.ok ? OK_CACHE_MS : FAIL_CACHE_MS)) {
    if (cache.ok) res.json(cache.release);
    else res.status(502).json({ error: 'release_unavailable' });
    return;
  }
  try {
    inflight ??= fetchLatest().finally(() => {
      inflight = null;
    });
    const release = await inflight;
    cache = { at: now, ok: true, release };
    res.json(release);
  } catch {
    cache = { at: now, ok: false, release: EMPTY };
    res.status(502).json({ error: 'release_unavailable' });
  }
});
