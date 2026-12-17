// Client-side monitoring for the anti-cheat feed.
//
// The page's Content-Security-Policy ends with `report-uri
// /api/anticheat/csp-report`. When a browser blocks a script or a connection
// because of that policy — an injected <script>, an inline handler or eval, a
// fetch/XHR/WebSocket to an unknown host — it posts a violation report here.
// That is the browser-native signal behind client-side security products
// (Cloudflare's resource monitoring uses the same report-only CSP mechanism).
//
// Reports are evidence only. Anyone can forge a POST, so they carry 0
// enforcement points and never kick or ban an account by themselves; staff
// review them in Admin → Anti-cheat next to the server guard trips. Same-origin
// report posts carry the session cookie, so a signed-in player's report lands
// on their account. Guests are tallied under "visitor".

import { Router, type Request } from 'express';
import { accountId } from './auth';
import { findUserById } from './db';
import { recordDetection, type DetectionKind } from './anticheat';
import { clientIp, RateLimiter } from './security';

export const CSP_REPORT_PATH = '/api/anticheat/csp-report';

export const cspReportRouter = Router();

// A page with a broken tag can emit a handful at once; this caps a scripted
// flood without throttling a real browser.
const reportsPerIp = new RateLimiter(60, 10_000);
const MAX_REPORTS_PER_POST = 10;

type Raw = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// Browsers use two shapes: the legacy `{ "csp-report": { ... } }` object (what
// report-uri sends) and the Reporting API array of `{ type, body }` entries.
function reportBodies(body: unknown): Raw[] {
  const objects: Raw[] = [];
  const add = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item === 'object') objects.push(item as Raw);
    } else if (value && typeof value === 'object') {
      objects.push(value as Raw);
    }
  };
  add(body);
  const out: Raw[] = [];
  for (const item of objects.slice(0, MAX_REPORTS_PER_POST)) {
    const inner = item.body && typeof item.body === 'object' ? (item.body as Raw) : item;
    const legacy =
      inner['csp-report'] && typeof inner['csp-report'] === 'object' ? (inner['csp-report'] as Raw) : inner;
    out.push(legacy);
  }
  return out;
}

function directiveOf(r: Raw): string {
  const eff = text(r['effective-directive']) || text(r['effectiveDirective']);
  const violated = text(r['violated-directive']) || text(r['violatedDirective']);
  return (eff || violated).split(/\s+/)[0]?.toLowerCase() ?? '';
}

function kindOf(directive: string): DetectionKind | null {
  if (directive.startsWith('script-src') || directive === 'worker-src') return 'page-script';
  if (directive === 'connect-src') return 'page-connect';
  return null;
}

function pagePath(uri: string): string {
  if (!uri) return 'a page';
  try {
    const u = new URL(uri);
    return (u.pathname || '/').slice(0, 80);
  } catch {
    return uri.split(/[?#]/)[0].slice(0, 80) || 'a page';
  }
}

// Keep the origin + path for URLs (query strings can carry tokens and are not
// needed to review a block); keep keywords such as `inline` and `eval` as-is.
function blockedTarget(uri: string): string {
  if (!uri) return 'unknown';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(uri)) return uri.slice(0, 120);
  try {
    const u = new URL(uri);
    if (['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) {
      return `${u.origin}${u.pathname}`.slice(0, 120);
    }
    return u.protocol.slice(0, -1);
  } catch {
    return uri.slice(0, 120);
  }
}

function detailOf(kind: DetectionKind, r: Raw): string {
  const page = pagePath(text(r['document-uri']) || text(r['documentURL']) || text(r['url']));
  const target = blockedTarget(text(r['blocked-uri']) || text(r['blockedURL']));
  const sample = (text(r['script-sample']) || text(r['sample'])).replace(/\s+/g, ' ').slice(0, 80);
  const base =
    kind === 'page-script'
      ? `script ${target} blocked on ${page}`
      : `connection ${target} blocked from ${page}`;
  return sample ? `${base} · "${sample}"` : base;
}

cspReportRouter.post('/anticheat/csp-report', (req: Request, res) => {
  try {
    const ip = clientIp(req);
    if (reportsPerIp.allow(ip)) {
      const id = accountId(req);
      const account = id ? findUserById(id) : undefined;
      for (const r of reportBodies(req.body)) {
        const kind = kindOf(directiveOf(r));
        if (!kind) continue;
        recordDetection({
          kind,
          accountId: account?.id ?? null,
          name: account?.username ?? 'visitor',
          detail: detailOf(kind, r),
        });
      }
    }
  } catch (err) {
    console.warn('[csp] could not record report:', err instanceof Error ? err.message : String(err));
  }
  // Always 204: a browser never retries and a probe learns nothing.
  res.status(204).end();
});
