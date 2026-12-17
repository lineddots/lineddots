import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { BrandMark } from '../lobby/shared';
import { DOC_GROUPS, DOCS, docBySlug, docNeighbours, docsInGroup, type Doc } from './registry';
import { renderDoc } from './markdown';
import './docs.css';

function groupLinks(activeSlug?: string): ReactNode {
  return DOC_GROUPS.map((group) => {
    const docs = docsInGroup(group);
    if (docs.length === 0) return null;
    return (
      <div key={group} className="dc-side-group">
        <p className="dc-side-title">{group}</p>
        <ul>
          {docs.map((doc) => (
            <li key={doc.slug}>
              <Link
                to={`/docs/${doc.slug}`}
                className={doc.slug === activeSlug ? 'on' : undefined}
                aria-current={doc.slug === activeSlug ? 'page' : undefined}
              >
                {doc.title}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  });
}

function DocsHeader() {
  return (
    <header className="dc-nav">
      <div className="dc-wrap dc-nav-inner">
        <Link to="/" className="dc-brand" aria-label="Lined — home">
          <BrandMark size={22} />
          Lined
        </Link>
        <span className="dc-nav-sep" aria-hidden="true" />
        <Link to="/docs" className="dc-nav-docs">
          Docs
        </Link>
        <nav aria-label="Site" className="dc-nav-actions">
          <Link to="/" className="dc-navlink">
            Home
          </Link>
          <Link to="/download" className="dc-navlink">
            Download
          </Link>
          <Link to="/play" className="dc-btn primary dc-nav-play">
            Play free
          </Link>
        </nav>
      </div>
    </header>
  );
}

function DocsFooter() {
  return (
    <footer className="dc-footer">
      <div className="dc-wrap dc-footer-inner">
        <span>© {new Date().getFullYear()} Lined. All rights reserved.</span>
        <nav aria-label="Footer">
          <Link to="/">Home</Link>
          <Link to="/play">Play</Link>
          <Link to="/download">Download</Link>
          <Link to="/docs">Docs</Link>
          <a href="/support">Support</a>
          <a href="https://github.com/lineddots/lineddots" target="_blank" rel="noreferrer">
            Source ↗
          </a>
        </nav>
      </div>
    </footer>
  );
}

function DocCard({ doc }: { doc: Doc }) {
  return (
    <Link to={`/docs/${doc.slug}`} className="dc-card">
      <h3>{doc.title}</h3>
      <p>{doc.blurb}</p>
      <span className="dc-go">Read →</span>
    </Link>
  );
}

function DocsIndex() {
  return (
    <div className="dc-main dc-index">
      <div className="dc-index-head">
        <p className="dc-kicker">Documentation</p>
        <h1 className="dc-h1">Lined docs</h1>
        <p className="dc-lede">
          In-depth guides to every part of the repository: the game and its rules, the 3D engine, the client app, the
          server and store, netcode, anti-cheat, deployment and the toolchain. Start with the repository overview, then
          go as deep as you need.
        </p>
      </div>
      {DOC_GROUPS.map((group) => {
        const docs = docsInGroup(group);
        if (docs.length === 0) return null;
        return (
          <section key={group} className="dc-index-group">
            <h2>{group}</h2>
            <div className="dc-cards">
              {docs.map((doc) => (
                <DocCard key={doc.slug} doc={doc} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DocView({ doc }: { doc: Doc }) {
  const { nodes, toc } = useMemo(() => renderDoc(doc.body), [doc.body]);
  const { prev, next } = useMemo(() => docNeighbours(doc.slug), [doc.slug]);
  return (
    <div className="dc-main dc-doc">
      <div className="dc-crumbs">
        <Link to="/docs">Docs</Link>
        <span aria-hidden="true">/</span>
        <span>{doc.group}</span>
      </div>
      <div className="dc-doc-grid">
        <article>
          <div className="dc-doc-head">
            <p className="dc-kicker">{doc.group}</p>
            <h1 className="dc-h1">{doc.title}</h1>
            <p className="dc-lede">{doc.blurb}</p>
          </div>
          <div className="dc-prose">{nodes}</div>
          <nav className="dc-pager" aria-label="More docs">
            {prev ? (
              <Link to={`/docs/${prev.slug}`} className="dc-pager-link prev">
                <span>Previous</span>
                <strong>{prev.title}</strong>
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link to={`/docs/${next.slug}`} className="dc-pager-link next">
                <span>Next</span>
                <strong>{next.title}</strong>
              </Link>
            ) : (
              <span />
            )}
          </nav>
        </article>
        {toc.length > 1 && (
          <aside className="dc-toc" aria-label="On this page">
            <p>On this page</p>
            <ul>
              {toc.map((entry) => (
                <li key={entry.id} className={entry.level === 3 ? 'sub' : undefined}>
                  <a href={`#${entry.id}`}>{entry.text}</a>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}

function DocNotFound() {
  return (
    <div className="dc-main dc-missing">
      <p className="dc-kicker">Not found</p>
      <h1 className="dc-h1">That page is not in the docs</h1>
      <p className="dc-lede">
        Pick a guide from the list, or start at the docs index.
      </p>
      <div className="dc-missing-actions">
        <Link to="/docs" className="dc-btn primary">
          All docs
        </Link>
        <Link to="/docs/overview" className="dc-btn ghost">
          Repository overview
        </Link>
      </div>
    </div>
  );
}

export default function DocsPage() {
  const { slug } = useParams();
  const location = useLocation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const doc = docBySlug(slug);
  const isIndex = !slug;

  // A new page starts at the top; a hash link jumps to its heading.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (location.hash) {
      const id = decodeURIComponent(location.hash.slice(1));
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
    }
    scroller.scrollTop = 0;
  }, [slug, location.hash]);

  // Per-page tab title; the landing title comes back when the docs unmount.
  useEffect(() => {
    document.title = isIndex ? 'Docs — Lined' : `${doc?.title ?? 'Not found'} — Lined docs`;
  }, [isIndex, doc]);
  useEffect(() => {
    const previous = document.title;
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="dc-page">
      <div className="dc-scroll" ref={scrollRef}>
        <DocsHeader />
        <details className="dc-mobile-nav" key={slug ?? 'index'}>
          <summary>Browse docs</summary>
          <nav aria-label="Documentation">{groupLinks(doc?.slug)}</nav>
        </details>
        <div className="dc-wrap dc-shell">
          <aside className="dc-side">
            <nav aria-label="Documentation">{groupLinks(doc?.slug)}</nav>
          </aside>
          {isIndex ? <DocsIndex /> : doc ? <DocView doc={doc} /> : <DocNotFound />}
        </div>
        <DocsFooter />
      </div>
    </div>
  );
}

// Referenced by the build check: every registered doc must map to a route.
export const DOCS_PAGE_COUNT = DOCS.length;
