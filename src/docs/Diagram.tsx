// A tiny declarative diagram block for the docs. Use a fenced block with the
// language `diagram`:
//
//   title: Request topology
//   [Browser]
//     React UI | Menus, HUD and lobby · src/LinedClient.tsx
//   --- HTTP · /api/* | WebSocket · /ws/lined ---
//   [Game server · one process | server/index.ts]
//     Express | Built client dist/, site pages and JSON APIs
//   --- SQL ---
//   [Store · server/db.ts]
//     SQLite | better-sqlite3, WAL
//
// Boxes stack vertically and `--- labels ---` lines become two-way connector
// rails with labelled channels, so an architecture sketch renders as a real
// diagram instead of ASCII text.

type DiagramItem = { label: string; detail?: string };
type DiagramBox = { title: string; sub?: string; items: DiagramItem[] };
type DiagramPart =
  | { kind: 'box'; box: DiagramBox }
  | { kind: 'link'; channels: string[] };

function parseDiagram(source: string): { title?: string; parts: DiagramPart[] } {
  let title: string | undefined;
  const parts: DiagramPart[] = [];

  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    if (/^title:\s*/i.test(line)) {
      title = line.replace(/^title:\s*/i, '').trim();
      continue;
    }

    const link = /^---\s*(.*?)\s*---$/.exec(line);
    if (link) {
      const channels = link[1]
        .split('|')
        .map((part) => part.trim())
        .filter(Boolean);
      parts.push({ kind: 'link', channels });
      continue;
    }

    const box = /^\[(.+)\]$/.exec(line);
    if (box) {
      const [head, ...rest] = box[1].split('|').map((part) => part.trim());
      parts.push({
        kind: 'box',
        box: { title: head, sub: rest.length ? rest.join(' | ') : undefined, items: [] },
      });
      continue;
    }

    const last = parts[parts.length - 1];
    if (last && last.kind === 'box') {
      const [label, ...detail] = line.split('|').map((part) => part.trim());
      last.box.items.push({ label, detail: detail.length ? detail.join(' | ') : undefined });
    }
  }

  return { title, parts };
}

export default function Diagram({ source }: { source: string }) {
  const { title, parts } = parseDiagram(source);
  return (
    <figure className="dc-diagram">
      {title && <figcaption className="dc-diagram-caption">{title}</figcaption>}
      {parts.map((part, i) =>
        part.kind === 'box' ? (
          <div key={i} className="dc-diagram-box">
            <div className="dc-diagram-box-head">
              <span className="dc-diagram-box-title">{part.box.title}</span>
              {part.box.sub && <code className="dc-diagram-box-sub">{part.box.sub}</code>}
            </div>
            {part.box.items.length > 0 && (
              <div className="dc-diagram-items">
                {part.box.items.map((item, j) => (
                  <div key={j} className="dc-diagram-item">
                    <span className="dc-diagram-item-label">{item.label}</span>
                    {item.detail && <span className="dc-diagram-item-detail">{item.detail}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div key={i} className="dc-diagram-link">
            <span className="dc-diagram-rail" aria-hidden="true" />
            <span className="dc-diagram-arrow up" aria-hidden="true" />
            <span className="dc-diagram-arrow down" aria-hidden="true" />
            <div className="dc-diagram-chips">
              {part.channels.map((channel, j) => (
                <span key={j} className="dc-diagram-chip">
                  {channel}
                </span>
              ))}
            </div>
          </div>
        ),
      )}
    </figure>
  );
}
