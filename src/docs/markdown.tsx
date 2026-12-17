// A small Markdown renderer for the docs pages. No dependency: it covers what
// the docs actually use — headings, paragraphs, bold, italics, inline code,
// links, images, ordered and unordered lists (with nesting and task boxes),
// tables, blockquotes, fenced code blocks, `diagram` blocks and horizontal
// rules.
//
// Links are rewritten for the site: Markdown links to doc files become
// /docs/<slug> routes, and links to repo files open on GitHub. Raw HTML is
// shown as text.

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Diagram from './Diagram';

export type TocEntry = { id: string; text: string; level: number };

const GITHUB_BLOB = 'https://github.com/lineddots/lineddots/blob/master/';

const FILE_TO_SLUG: Record<string, string> = {
  'admin-metrics-api.md': 'admin-metrics-api',
  'anticheat-security.md': 'anticheat-security',
  'architecture.md': 'architecture',
  'client-app.md': 'client-app',
  'community-maps.md': 'community-maps',
  'containers.md': 'containers',
  'contributing.md': 'contributing',
  'deployment.md': 'deployment',
  'distribution-kit.md': 'distribution-kit',
  'dns-aid.md': 'dns-aid',
  'economy.md': 'economy',
  'game-engine.md': 'game-engine',
  'gameplay.md': 'gameplay',
  'lined-guard.md': 'lined-guard',
  'lined-plan.md': 'lined-plan',
  'mail.md': 'mail',
  'maps-editor.md': 'maps-editor',
  'multi-server.md': 'multi-server',
  'native-client.md': 'native-client',
  'netcode-tcp-load.md': 'netcode-tcp-load',
  'netcode-udp-plan.md': 'netcode-udp-plan',
  'overview.md': 'overview',
  'progression.md': 'progression',
  'roadmap.md': 'roadmap',
  'server-api.md': 'server-api',
  'toolchain-build.md': 'toolchain-build',
};

type Href = { kind: 'route' | 'hash' | 'external'; href: string };

function resolveHref(raw: string): Href {
  const href = raw.trim();
  if (!href) return { kind: 'hash', href: '#' };
  if (href.startsWith('#')) return { kind: 'hash', href };
  if (/^(https?:|mailto:)/i.test(href)) return { kind: 'external', href };
  if (href.startsWith('/')) return { kind: 'route', href };
  const cut = href.search(/[?#]/);
  const pathPart = cut >= 0 ? href.slice(0, cut) : href;
  const suffix = cut >= 0 ? href.slice(cut) : '';
  const base = (pathPart.replace(/^\.?\//, '').split('/').pop() ?? '').toLowerCase();
  if (base === 'readme.md') return { kind: 'external', href: `${GITHUB_BLOB}README.md` };
  const docSlug = FILE_TO_SLUG[base] ?? (base.startsWith('contributing') ? 'contributing' : undefined);
  if (docSlug) return { kind: 'route', href: `/docs/${docSlug}${suffix}` };
  if (base.endsWith('.md')) {
    // Some other repo Markdown file: open it on GitHub.
    return { kind: 'external', href: GITHUB_BLOB + pathPart.replace(/^(\.\.\/|\.\/)+/, '') + suffix };
  }
  const repoPath = pathPart.replace(/^(\.\.\/|\.\/)+/, '').replace(/^\/+/, '');
  return { kind: 'external', href: GITHUB_BLOB + repoPath + suffix };
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

function plainText(md: string): string {
  return md
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .trim();
}

const INLINE_SOURCE =
  '(`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|!\\[[^\\]]*\\]\\([^)\\s]+\\)|\\[[^\\]\\n]+\\]\\([^)\\s]+\\)|<https?:\\/\\/[^>\\s]+>)';

function renderInline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  // A fresh regex per call: renderInline recurses for bold and link labels, and
  // a shared global regex would leak lastIndex between the nested and outer scans.
  const re = new RegExp(INLINE_SOURCE, 'g');
  while ((match = re.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const tok = match[0];
    const key = `${keyBase}-${match.index}`;
    if (tok.startsWith('`')) {
      out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith('**')) {
      out.push(<strong key={key}>{renderInline(tok.slice(2, -2), key)}</strong>);
    } else if (tok.startsWith('*')) {
      out.push(<em key={key}>{renderInline(tok.slice(1, -1), key)}</em>);
    } else if (tok.startsWith('![')) {
      const parts = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(tok);
      const alt = parts?.[1] ?? '';
      const src = parts?.[2] ?? '';
      if (/^https?:/i.test(src)) out.push(<img key={key} src={src} alt={alt} loading="lazy" />);
      else out.push(alt);
    } else if (tok.startsWith('[')) {
      const parts = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok);
      const label = parts?.[1] ?? tok;
      const href = resolveHref(parts?.[2] ?? '');
      const children = renderInline(label, key);
      if (href.kind === 'route') {
        out.push(
          <Link key={key} to={href.href}>
            {children}
          </Link>,
        );
      } else if (href.kind === 'hash') {
        out.push(
          <a key={key} href={href.href}>
            {children}
          </a>,
        );
      } else {
        out.push(
          <a key={key} href={href.href} target="_blank" rel="noreferrer">
            {children}
          </a>,
        );
      }
    } else if (tok.startsWith('<')) {
      const url = tok.slice(1, -1);
      out.push(
        <a key={key} href={url} target="_blank" rel="noreferrer">
          {url}
        </a>,
      );
    }
    last = match.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type ListItem = { indent: number; ordered: boolean; text: string };

type ParseContext = { toc: TocEntry[]; ids: Map<string, number> };

const HR_RE = /^(\s*)([-*_])(\s*\2){2,}\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function isBlockStart(line: string, next: string | undefined): boolean {
  if (/^```/.test(line)) return true;
  if (/^#{1,6}\s/.test(line)) return true;
  if (/^>\s?/.test(line)) return true;
  if (LIST_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (line.includes('|') && next !== undefined && TABLE_SEP_RE.test(next)) return true;
  return false;
}

function collectList(lines: string[], start: number): { items: ListItem[]; next: number } {
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    const m = LIST_RE.exec(line);
    if (m) {
      items.push({
        indent: m[1].replace(/\t/g, '  ').length,
        ordered: /\d/.test(m[2]),
        text: m[3].trim(),
      });
      i++;
      continue;
    }
    if (!line.trim()) {
      const next = lines[i + 1] ?? '';
      if (LIST_RE.test(next) || (/^\s{2,}\S/.test(next) && !isBlockStart(next, lines[i + 2]))) {
        i++;
        continue;
      }
      break;
    }
    if (/^\s{2,}\S/.test(line) && items.length > 0 && !isBlockStart(line, lines[i + 1])) {
      items[items.length - 1].text += ' ' + line.trim();
      i++;
      continue;
    }
    break;
  }
  return { items, next: i };
}

function renderListItem(item: ListItem, key: string, children: ReactNode[]): ReactNode {
  const task = /^\[([ xX])\]\s+(.*)$/.exec(item.text);
  const done = task ? task[1].toLowerCase() === 'x' : null;
  const text = task ? task[2] : item.text;
  return (
    <li key={key} className={done !== null ? 'dc-task-item' : undefined}>
      {done !== null && (
        <span className={`dc-check${done ? ' on' : ''}`} aria-hidden="true">
          {done ? '✓' : ''}
        </span>
      )}
      {renderInline(text, key)}
      {children}
    </li>
  );
}

function renderList(
  items: ListItem[],
  start: number,
  keyBase: string,
): { node: ReactNode; next: number } {
  const ordered = items[start].ordered;
  const indent = items[start].indent;
  const entries: ReactNode[] = [];
  let i = start;
  while (i < items.length && items[i].indent === indent && items[i].ordered === ordered) {
    const children: ReactNode[] = [];
    let next = i + 1;
    while (next < items.length && items[next].indent > indent) {
      const sub = renderList(items, next, `${keyBase}-${next}`);
      children.push(sub.node);
      next = sub.next;
    }
    entries.push(renderListItem(items[i], `${keyBase}-${i}`, children));
    i = next;
  }
  const node = ordered ? (
    <ol key={keyBase}>{entries}</ol>
  ) : (
    <ul key={keyBase}>{entries}</ul>
  );
  return { node, next: i };
}

function tableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((cell) => cell.trim());
}

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

function parseBlocks(lines: string[], keyBase: string, ctx: ParseContext): ReactNode[] {
  const nodes: ReactNode[] = [];
  let i = 0;
  let index = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const key = `${keyBase}-${index++}`;

    const fence = /^```(\S*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1].toLowerCase();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (lang === 'diagram') {
        nodes.push(<Diagram key={key} source={code.join('\n')} />);
      } else {
        nodes.push(
          <pre key={key} className="dc-pre">
            <code>{code.join('\n')}</code>
          </pre>,
        );
      }
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2];
      const plain = plainText(text);
      const baseId = slugify(plain);
      const seen = ctx.ids.get(baseId) ?? 0;
      ctx.ids.set(baseId, seen + 1);
      const id = seen === 0 ? baseId : `${baseId}-${seen + 1}`;
      if (level >= 2 && level <= 3) ctx.toc.push({ id, text: plain, level });
      const Tag = HEADING_TAGS[level - 1] ?? 'h2';
      nodes.push(
        <Tag key={key} id={id}>
          {renderInline(text, key)}
        </Tag>,
      );
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      nodes.push(<hr key={key} />);
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        inner.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      nodes.push(<blockquote key={key}>{parseBlocks(inner, `${key}-q`, ctx)}</blockquote>);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const header = tableCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(tableCells(lines[i]));
        i++;
      }
      nodes.push(
        <div key={key} className="dc-table-wrap">
          <table>
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th key={ci}>{renderInline(cell, `${key}-h-${ci}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {header.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] ?? '', `${key}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (LIST_RE.test(line)) {
      const { items, next } = collectList(lines, i);
      if (items.length > 0) {
        const list = renderList(items, 0, key);
        nodes.push(list.node);
        i = next;
        continue;
      }
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1])) {
      para.push(lines[i].trim());
      i++;
    }
    nodes.push(<p key={key}>{renderInline(para.join(' '), key)}</p>);
  }

  return nodes;
}

export function renderDoc(markdown: string): { nodes: ReactNode; toc: TocEntry[] } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  // Drop a leading H1: the page header already shows the document title.
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start++;
  if (start < lines.length && /^#\s+/.test(lines[start])) start++;
  const ctx: ParseContext = { toc: [], ids: new Map() };
  const nodes = parseBlocks(lines.slice(start), 'doc', ctx);
  return { nodes, toc: ctx.toc };
}
