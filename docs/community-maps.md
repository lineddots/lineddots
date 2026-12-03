# Community map format (v1)

Lined arenas are axis-aligned box lists, so a map is just a small JSON document.
`solo → Solo vs Bots → Community map → Paste a map` validates it locally and
plays it for the session; the same document is the storage contract a future
uploader / workshop flow would use. Online play of community maps is **not**
enabled yet (the roadmap defers an editor / shared-map browser until population
supports moderating it).

The validator lives in [`src/game/community-map.ts`](../src/game/community-map.ts).

## Shape

```json
{
  "v": 1,
  "name": "My Arena",
  "theme": "causeway",
  "accent": 7602095,
  "boxes": [
    [-20, -1, -20, 20, 0, 20, "floor"],
    [-20, 12, -20, 20, 13, 20, "cap"],
    [-20, 0, -20, -19, 12, 20, "perimeter"],
    [19, 0, -20, 20, 12, 20, "perimeter"],
    [-20, 0, -20, 20, 12, -19, "perimeter"],
    [-20, 0, 19, 20, 12, 20, "perimeter"],
    [-4, 0, -4, 4, 2.5, 4, "cover"]
  ],
  "spawns": [
    [-15, 0.05, -15],
    [15, 0.05, -15],
    [-15, 0.05, 15],
    [15, 0.05, 15]
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `v` | yes | Format version. Must be `1`. |
| `name` | yes | 1–40 characters, shown on the lobby/loading screen. |
| `theme` | no | Visual theme: `causeway`, `reactor`, `lounge`, `nuketown`, `foundry`, `containeryard`, `derrick`, `bastion`, `training`. Default `causeway`. |
| `accent` | no | Trim-light colour, `0xRRGGBB` as a number. |
| `boxes` | yes | 3–600 entries of `[x0, y0, z0, x1, y1, z1]` (any corner order) with an optional 7th `tag` string. |
| `spawns` | yes | 2–32 entries of `[x, y, z]` — a standing position, i.e. surface top + 0.05. |

## What the validator enforces

- Coordinates are finite and within ±320 m horizontally, −40 … 120 m vertically.
- Every box has at least 2 cm on each axis (no planes / zero-thickness walls).
- The overall footprint is at least 20 × 20 m and at most 320 × 320 m; height at
  least 4 m.
- Every spawn is inside the map bounds, **not inside any box** at foot, waist or
  head height, and **stands on a box top** (within a 1.6 m drop) so nobody spawns
  in the void.
- Counts are capped (600 boxes, 32 spawns) so a pasted map cannot stall the
  renderer or the bot nav-graph build.

Errors name the offending box or spawn (`Box 12 is flat…`, `Spawn 3 is inside a
box.`), and nothing is registered until the whole document validates.

## Share codes

A document can also be shared as a compact base64url string:
`lined-map-<base64url(JSON)>`. The same paste field accepts either form
(`parseCommunityMap` tries JSON first, then the code). `encodeMapCode` /
`decodeMapCode` in `community-map.ts` produce and read it.

## Tips

- Build the shell first (floor at y −1…0, cap, four perimeter walls), then cover.
- The player has no step-up: anything taller than ~1.2 m needs a jump route.
- Keep at least four spawns spread across the map; the server's spawn picker
  prefers the safest, least-recently-used one.
- Tags only affect the look (`floor`, `perimeter`, `cover`, `crate`, `deck`,
  `roof`, `trim`, …) — collision is the same for every box.

## Not yet supported

- Online rooms, matchmaking, or the map vote for community maps.
- In-browser editing (the format is the editor's future model).
- Uploading/sharing maps through the server.
