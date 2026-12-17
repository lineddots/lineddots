// The docs site registry. Content lives as Markdown strings in ./content/*.ts
// (moved from the old docs/ folder and expanded to cover the whole repo) and
// is rendered by ./markdown.tsx. Keep this file free of React and DOM imports
// so it can be read anywhere.

import { markdown as adminMetricsApi } from './content/admin-metrics-api';
import { markdown as anticheatSecurity } from './content/anticheat-security';
import { markdown as architecture } from './content/architecture';
import { markdown as clientApp } from './content/client-app';
import { markdown as communityMaps } from './content/community-maps';
import { markdown as containers } from './content/containers';
import { markdown as contributing } from './content/contributing';
import { markdown as deployment } from './content/deployment';
import { markdown as distributionKit } from './content/distribution-kit';
import { markdown as dnsAid } from './content/dns-aid';
import { markdown as economy } from './content/economy';
import { markdown as gameEngine } from './content/game-engine';
import { markdown as gameplay } from './content/gameplay';
import { markdown as linedGuard } from './content/lined-guard';
import { markdown as linedPlan } from './content/lined-plan';
import { markdown as mail } from './content/mail';
import { markdown as mapsEditor } from './content/maps-editor';
import { markdown as multiServer } from './content/multi-server';
import { markdown as nativeClient } from './content/native-client';
import { markdown as netcodeTcpLoad } from './content/netcode-tcp-load';
import { markdown as netcodeUdpPlan } from './content/netcode-udp-plan';
import { markdown as overview } from './content/overview';
import { markdown as progression } from './content/progression';
import { markdown as roadmap } from './content/roadmap';
import { markdown as serverApi } from './content/server-api';
import { markdown as toolchainBuild } from './content/toolchain-build';

export type Doc = {
  slug: string;
  title: string;
  group: string;
  blurb: string;
  body: string;
};

export const DOC_GROUPS: readonly string[] = [
  'Start here',
  'The game',
  'Under the hood',
  'Trust and safety',
  'Netcode',
  'Deployment and operations',
  'Platforms',
  'Project',
];

export const DOCS: readonly Doc[] = [
  {
    slug: 'overview',
    title: 'Repository overview',
    group: 'Start here',
    blurb: 'What Lined is, where every part lives, and how the pieces connect.',
    body: overview,
  },
  {
    slug: 'contributing',
    title: 'Contributing and development',
    group: 'Start here',
    blurb: 'Local setup, the rules the codebase enforces, checks, tests and license terms.',
    body: contributing,
  },
  {
    slug: 'gameplay',
    title: 'Gameplay, weapons and rules',
    group: 'The game',
    blurb: 'Health, loadout roster, characters, movement, modes and maps.',
    body: gameplay,
  },
  {
    slug: 'maps-editor',
    title: 'Maps, arena data and the map editor',
    group: 'The game',
    blurb: 'How the twelve arenas are built, rendered and edited in the browser.',
    body: mapsEditor,
  },
  {
    slug: 'community-maps',
    title: 'Community map format (v1)',
    group: 'The game',
    blurb: 'The strict, versioned JSON contract for player-authored arenas.',
    body: communityMaps,
  },
  {
    slug: 'architecture',
    title: 'Architecture',
    group: 'Under the hood',
    blurb: 'Engine modules, netcode, lag compensation, anti-cheat boundary and wire protocol.',
    body: architecture,
  },
  {
    slug: 'game-engine',
    title: '3D engine and simulation',
    group: 'Under the hood',
    blurb: 'Rendering, movement, weapons, bots, effects, audio, cosmetics and replays.',
    body: gameEngine,
  },
  {
    slug: 'client-app',
    title: 'Client app and interface',
    group: 'Under the hood',
    blurb: 'Routes, menus, HUD, settings, themes, admin console and accessibility.',
    body: clientApp,
  },
  {
    slug: 'server-api',
    title: 'Server, API and data',
    group: 'Under the hood',
    blurb: 'Process parts, HTTP APIs, game socket, store, accounts and supporting services.',
    body: serverApi,
  },
  {
    slug: 'economy',
    title: 'Inventory and economy (v3)',
    group: 'Under the hood',
    blurb: 'Items, instances, tiers, cases, market, trades, inbox and Lined Plus.',
    body: economy,
  },
  {
    slug: 'progression',
    title: 'Progression (2.0)',
    group: 'Under the hood',
    blurb: 'XP, levels, Career Road, challenges, season track and anti-abuse.',
    body: progression,
  },
  {
    slug: 'anticheat-security',
    title: 'Anti-cheat and security',
    group: 'Trust and safety',
    blurb: 'Server authority, guards, session verification, Verdict, gates and web security.',
    body: anticheatSecurity,
  },
  {
    slug: 'admin-metrics-api',
    title: 'Admin Metrics API',
    group: 'Trust and safety',
    blurb: 'Read-only, token-gated HTTP API for dashboards and monitoring.',
    body: adminMetricsApi,
  },
  {
    slug: 'mail',
    title: 'Lined Mail',
    group: 'Trust and safety',
    blurb: 'Staff addresses and mailboxes at /mail, outside delivery and the inbound webhook.',
    body: mail,
  },
  {
    slug: 'netcode-udp-plan',
    title: 'Netcode: the UDP-transport ceiling',
    group: 'Netcode',
    blurb: 'TCP head-of-line limits, low-ping jitter findings and the WebTransport/QUIC plan.',
    body: netcodeUdpPlan,
  },
  {
    slug: 'netcode-tcp-load',
    title: 'TCP snapshot load testing',
    group: 'Netcode',
    blurb: 'Headless load-harness method and the baselines the netcode is held to.',
    body: netcodeTcpLoad,
  },
  {
    slug: 'deployment',
    title: 'Deployment',
    group: 'Deployment and operations',
    blurb: 'Docker, TLS proxies, Railway, self-updating containers, env vars and edge caching.',
    body: deployment,
  },
  {
    slug: 'containers',
    title: 'The split stack',
    group: 'Deployment and operations',
    blurb: 'One container and one Cloudflare tunnel per part, each on its own subdomain.',
    body: containers,
  },
  {
    slug: 'multi-server',
    title: 'Multi-server',
    group: 'Deployment and operations',
    blurb: 'A main server plus game servers: roles, placement, heartbeats and limits.',
    body: multiServer,
  },
  {
    slug: 'toolchain-build',
    title: 'Toolchain, build and release',
    group: 'Deployment and operations',
    blurb: 'The lined toolchain, Docker images, workflows, self-update supervisor and scripts.',
    body: toolchainBuild,
  },
  {
    slug: 'dns-aid',
    title: 'DNS for AI discovery (DNS-AID)',
    group: 'Deployment and operations',
    blurb: "How agents find Lined's agent endpoints through DNS.",
    body: dnsAid,
  },
  {
    slug: 'native-client',
    title: 'Native Windows client',
    group: 'Platforms',
    blurb: 'The C++ / Win32 / Direct3D 11 client: scope, layout, build and guard.',
    body: nativeClient,
  },
  {
    slug: 'lined-guard',
    title: 'Lined Guard (Windows antivirus)',
    group: 'Platforms',
    blurb: 'The Windows antivirus app and engine source kept in this repository.',
    body: linedGuard,
  },
  {
    slug: 'roadmap',
    title: 'Roadmap',
    group: 'Project',
    blurb: 'Phased plan: what shipped, what is gated on population and what is out of scope.',
    body: roadmap,
  },
  {
    slug: 'distribution-kit',
    title: 'Distribution and launch kit',
    group: 'Project',
    blurb: 'Portal listings, embeds and store copy for launching Lined.',
    body: distributionKit,
  },
  {
    slug: 'lined-plan',
    title: 'Original design plan',
    group: 'Project',
    blurb: 'The historical design doc written before the game moved to this repository.',
    body: linedPlan,
  },
];

const BY_SLUG = new Map(DOCS.map((doc) => [doc.slug, doc]));

export function docBySlug(slug: string | undefined): Doc | undefined {
  return slug ? BY_SLUG.get(slug) : undefined;
}

export function docsInGroup(group: string): Doc[] {
  return DOCS.filter((doc) => doc.group === group);
}

export function docNeighbours(slug: string): { prev: Doc | null; next: Doc | null } {
  const i = DOCS.findIndex((doc) => doc.slug === slug);
  if (i < 0) return { prev: null, next: null };
  return { prev: DOCS[i - 1] ?? null, next: DOCS[i + 1] ?? null };
}
