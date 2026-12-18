// World-theme registry: map id → look (world/looks/<mapId>.ts). Types and
// helpers live in theme-kit.ts and are re-exported here for the renderer.
import { BASTION_LOOK } from './looks/bastion';
import { VOID } from './looks/causeway';
import { CITADEL_LOOK } from './looks/citadel';
import { NIGHTPORT } from './looks/containeryard';
import { RUSTDUSK } from './looks/derrick';
import { FOUNDRY_LOOK } from './looks/foundry';
import { HARBOR_LOOK } from './looks/harbor';
import { KILN_LOOK } from './looks/kiln';
import { LOUNGE } from './looks/lounge';
import { DUSK } from './looks/nuketown';
import { REACTOR } from './looks/reactor';
import { STORYHUB_LOOK } from './looks/storyhub';
import { LAB } from './looks/training';
import { ZENITH_LOOK } from './looks/zenith';
import type { WorldTheme } from './theme-kit';

export * from './theme-kit';

const BY_MAP: Record<string, WorldTheme> = {
  causeway: VOID,
  reactor: REACTOR,
  lounge: LOUNGE,
  nuketown: DUSK,
  containeryard: NIGHTPORT,
  derrick: RUSTDUSK,
  foundry: FOUNDRY_LOOK,
  bastion: BASTION_LOOK,
  harbor: HARBOR_LOOK,
  kiln: KILN_LOOK,
  citadel: CITADEL_LOOK,
  training: LAB,
  storyhub: STORYHUB_LOOK,
  zenith: ZENITH_LOOK,
};

// Theme for a map id (unknown maps get the neutral lab look).
export function themeForMapId(id: string | undefined): WorldTheme {
  return (id && BY_MAP[id]) || LAB;
}
