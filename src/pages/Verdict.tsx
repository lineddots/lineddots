// /verdict — the anti-cheat review queue.
//
// Players do not get this page by default. A clean account (signed in, never
// banned) sits a 10-case entrance exam whose answers the anti-cheat already
// knows; 8/10 passes and unlocks the live queue. Every vote is graded against
// the anti-cheat's own ground truth, so the accuracy number is real, and XP is
// paid only when a case closes with the player confirmed cheating.
//
// The page has four states: signed out, exam (intro / in progress / result),
// live queue, and the denied lockout for a failed exam or a banned account.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../backend';
import { LoginModal, useAuth } from '../auth';
import { VerdictReplay } from './VerdictReplay';
import './verdict.css';

type Evidence = { kind: string; label: string; detail: string; at: number };
type ScoreLine = { name: string; frags: number; deaths: number };
type Dossier = { evidence: Evidence[]; score: ScoreLine[]; durationMs: number; note: string };
type ReviewCase = {
  id: string;
  kind: 'exam' | 'live' | 'control';
  target: string;
  room: string;
  map: string;
  mode: string;
  openedAt: number;
  closesAt: number;
  dossier: Dossier;
  hasReplay: boolean;
};
type Verifier = {
  status: 'none' | 'failed' | 'active';
  judged: number;
  correct: number;
  accuracy: number;
  xp: number;
  examScore: number;
  retakeAt: number;
  titles: string[];
};
type PracticeCase = ReviewCase & { truth: 'cheat' | 'clean'; methods: string[] };
type State = {
  eligible: boolean;
  reason: '' | 'sign_in' | 'banned';
  verifier: Verifier;
  exam: ReviewCase[] | null;
  cases: ReviewCase[];
  practice: PracticeCase[];
  pending: number;
  constants: { examSize: number; examPass: number; retakeMs: number };
};
type Call = 'cheat' | 'clean';

const METHODS: { id: string; label: string }[] = [
  { id: 'move-speed', label: 'Speed / movement' },
  { id: 'shot-origin', label: 'Shot through cover' },
  { id: 'fire-rate', label: 'Rapid fire' },
  { id: 'frag-rate', label: 'Frag spam' },
  { id: 'msg-flood', label: 'Message flood' },
  { id: 'chat-rate', label: 'Chat spam' },
];

function when(ts: number): string {
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function span(ms: number): string {
  if (ms > 0 && ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

// ── Case dossier ────────────────────────────────────────────────────────────

function Dossier({ item, onWatch }: { item: ReviewCase; onWatch?: () => void }) {
  const d = item.dossier;
  return (
    <>
      <section className='vd-block'>
        <h3>Anti-cheat signals</h3>
        {d.evidence.length === 0 ? (
          <p className='vd-empty'>{d.note || 'No signal tripped for this player.'}</p>
        ) : (
          <ul className='vd-evidence'>
            {d.evidence.map((e, i) => (
              <li key={`${e.kind}-${i}`}>
                <span className='vd-signal'>{e.label}</span>
                <span className='vd-detail'>{e.detail}</span>
                {e.at > 0 && <span className='vd-at'>{Math.round(e.at / 1000)}s ago</span>}
              </li>
            ))}
          </ul>
        )}
        {d.evidence.length > 0 && d.note && <p className='vd-note'>{d.note}</p>}
      </section>

      {onWatch && (
        <section className='vd-block'>
          <h3>{item.kind === 'exam' ? 'Practice clip' : 'Match footage'}</h3>
          {item.hasReplay ? (
            <button type='button' className='vd-watch' onClick={onWatch}>
              {item.kind === 'exam' ? '▶ Watch the practice clip' : '▶ Watch the match'}
            </button>
          ) : (
            <p className='vd-empty'>
              {item.kind === 'exam'
                ? 'No clip was built for this case.'
                : 'No footage was captured for this case.'}
            </p>
          )}
        </section>
      )}

      {d.score.length > 0 && (
        <section className='vd-block'>
          <h3>Scoreboard</h3>
          <table className='vd-score'>
            <thead>
              <tr>
                <th>Player</th>
                <th>Frags</th>
                <th>Deaths</th>
              </tr>
            </thead>
            <tbody>
              {d.score.map((s) => (
                <tr key={s.name} data-target={s.name === item.target}>
                  <td>{s.name}</td>
                  <td>{s.frags}</td>
                  <td>{s.deaths}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function CaseHead({ item }: { item: ReviewCase }) {
  return (
    <header className='vd-case-head'>
      <div>
        <h2>
          {item.target} <span className='vd-case-tag'>under review</span>
        </h2>
        <p className='vd-case-meta'>
          {[
            item.map && `map ${item.map}`,
            item.mode,
            item.dossier.durationMs > 0 && `${span(item.dossier.durationMs)} long`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div className='vd-case-clock'>
        <span>window closes</span>
        <strong>{when(item.closesAt)}</strong>
      </div>
    </header>
  );
}

// The verdict form for the case on screen. It owns its state so switching cases
// remounts it with a clean slate (no effect has to reset it).
function LiveCase({
  item,
  pending,
  onRecorded,
  onWatch,
}: {
  item: ReviewCase;
  pending: number;
  onRecorded: () => void;
  onWatch: () => void;
}) {
  const [verdict, setVerdict] = useState<Call | null>(null);
  const [methods, setMethods] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const submit = async () => {
    if (!verdict) return;
    if (verdict === 'cheat' && methods.length === 0) {
      setError('Pick at least one method for a cheating verdict.');
      return;
    }
    setBusy(true);
    setError('');
    const { ok, data } = await post('/api/verdict/vote', {
      caseId: item.id,
      verdict,
      methods: verdict === 'cheat' ? methods : [],
    });
    setBusy(false);
    if (!ok) {
      setError(
        data.error === 'already_voted'
          ? 'You already judged this case.'
          : data.error === 'case_closed'
            ? 'This case closed before your verdict landed.'
            : 'Could not record the verdict.',
      );
      return;
    }
    setNotice('Verdict recorded. It is graded when the case closes.');
    onRecorded();
  };

  return (
    <article className='vd-case'>
      <CaseHead item={item} />
      <Dossier item={item} onWatch={onWatch} />

      <section className='vd-block'>
        <h3>Your verdict</h3>
        <div className='vd-verdict-row'>
          <button
            type='button'
            className='vd-verdict'
            data-tone='cheat'
            data-active={verdict === 'cheat'}
            disabled={busy}
            onClick={() => setVerdict('cheat')}
          >
            Cheating
          </button>
          <button
            type='button'
            className='vd-verdict'
            data-tone='clean'
            data-active={verdict === 'clean'}
            disabled={busy}
            onClick={() => setVerdict('clean')}
          >
            Clean
          </button>
        </div>
        {verdict === 'cheat' && (
          <div className='vd-methods'>
            <p className='vd-methods-head'>Which method? Pick every one you can see.</p>
            <div className='vd-chips'>
              {METHODS.map((m) => (
                <button
                  key={m.id}
                  type='button'
                  className='vd-chip'
                  data-active={methods.includes(m.id)}
                  disabled={busy}
                  onClick={() =>
                    setMethods((prev) => (prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id]))
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {notice && <p className='vd-notice vd-notice-inline'>{notice}</p>}
      {error && <p className='vd-error vd-error-inline'>{error}</p>}

      <div className='vd-submit-row vd-submit-inline'>
        <button type='button' className='vd-primary' disabled={!verdict || busy} onClick={submit}>
          {busy ? 'Recording…' : 'Record verdict'}
        </button>
        <span className='vd-hint'>
          {pending > 1 ? `${pending - 1} more case${pending === 2 ? '' : 's'} queued` : 'Last case in the queue'}
        </span>
      </div>
    </article>
  );
}

function ExamCaseCard({
  item,
  index,
  verdict,
  methods,
  onVerdict,
  onMethod,
  onWatch,
  locked,
}: {
  item: ReviewCase;
  index: number;
  verdict: Call | null;
  methods: string[];
  onVerdict: (v: Call) => void;
  onMethod: (id: string) => void;
  onWatch: () => void;
  locked: boolean;
}) {
  return (
    <div>
      <div className='vd-exam-index'>Case {index + 1}</div>
      <article className='vd-case'>
        <CaseHead item={item} />
        <Dossier item={item} onWatch={onWatch} />
        <section className='vd-block'>
          <h3>Your verdict</h3>
          <div className='vd-verdict-row'>
            <button
              type='button'
              className='vd-verdict'
              data-tone='cheat'
              data-active={verdict === 'cheat'}
              disabled={locked}
              onClick={() => onVerdict('cheat')}
            >
              Cheating
            </button>
            <button
              type='button'
              className='vd-verdict'
              data-tone='clean'
              data-active={verdict === 'clean'}
              disabled={locked}
              onClick={() => onVerdict('clean')}
            >
              Clean
            </button>
          </div>
          {verdict === 'cheat' && (
            <div className='vd-methods'>
              <p className='vd-methods-head'>Which method? Pick every one you can see.</p>
              <div className='vd-chips'>
                {METHODS.map((m) => (
                  <button
                    key={m.id}
                    type='button'
                    className='vd-chip'
                    data-active={methods.includes(m.id)}
                    disabled={locked}
                    onClick={() => onMethod(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </article>
    </div>
  );
}

// One practice dossier: watch the clip, then reveal the anti-cheat's answer.
function PracticeRow({ item, onWatch }: { item: PracticeCase; onWatch: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const signal = item.dossier.evidence[0]?.label;
  return (
    <li className='vd-practice-row'>
      <div className='vd-practice-who'>
        <strong>{item.target}</strong>
        <span>
          {[item.map, item.mode, signal ?? 'no signal'].filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className='vd-practice-actions'>
        {revealed ? (
          <span className='vd-practice-answer' data-truth={item.truth}>
            {item.truth === 'cheat' ? 'Cheating' : 'Clean'}
            {item.methods.length > 0 && ` · ${item.methods.map((m) => m.replace(/-/g, ' ')).join(', ')}`}
          </span>
        ) : (
          <button type='button' className='vd-practice-reveal' onClick={() => setRevealed(true)}>
            Reveal
          </button>
        )}
        <button type='button' className='vd-watch vd-watch-sm' onClick={onWatch}>
          ▶ Watch
        </button>
      </div>
    </li>
  );
}

function Stats({ v }: { v: Verifier }) {
  return (
    <div className='vd-stats'>
      <div>
        <span>Accuracy</span>
        <strong>{v.judged > 0 ? `${v.accuracy}%` : '—'}</strong>
      </div>
      <div>
        <span>Cases judged</span>
        <strong>{v.judged}</strong>
      </div>
      <div>
        <span>Correct</span>
        <strong>{v.correct}</strong>
      </div>
      <div>
        <span>XP earned</span>
        <strong>{v.xp.toLocaleString()}</strong>
      </div>
      <div>
        <span>Titles</span>
        <strong className='vd-titles'>
          {v.titles.length ? v.titles.map((t) => t.replace('title.', '')).join(', ') : '—'}
        </strong>
      </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function Verdict() {
  const auth = useAuth();
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loginOpen, setLoginOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [watching, setWatching] = useState<ReviewCase | null>(null);
  const [practiceBusy, setPracticeBusy] = useState(false);

  // Exam-only form state.
  const [answers, setAnswers] = useState<Record<string, Call>>({});
  const [examMethods, setExamMethods] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<{ passed: boolean; score: number; total: number } | null>(null);

  // Every state write is inside an async callback, so the effect stays a pure
  // subscription to /api/verdict.
  useEffect(() => {
    if (!auth.ready || !auth.account) return;
    let live = true;
    apiFetch('/api/verdict')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: State) => {
        if (!live) return;
        setLoadError('');
        setState(data);
      })
      .catch(() => {
        if (live) setLoadError('Could not load the review queue. Check your connection and retry.');
      });
    return () => {
      live = false;
    };
  }, [auth.ready, auth.account, reload]);

  const load = useCallback(() => setReload((n) => n + 1), []);
  const current = state?.cases[0] ?? null;
  const answerCount = Object.keys(answers).length;
  const examReady = useMemo(
    () => !!state?.exam && answerCount === state.exam.length && state.exam.every((c) => answers[c.id]),
    [state, answers, answerCount],
  );

  const startExam = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    setAnswers({});
    setExamMethods({});
    const { ok, data } = await post('/api/verdict/exam/start', {});
    setBusy(false);
    if (!ok) {
      setError(
        data.error === 'exam_locked'
          ? 'The exam is locked. Try again after the retake window.'
          : data.error === 'already_verified'
            ? 'You are already a reviewer.'
            : 'Could not start the exam.',
      );
      load();
      return;
    }
    setState((prev) => (prev ? { ...prev, exam: (data.exam as ReviewCase[]) ?? null } : prev));
  };

  const submitExam = async () => {
    if (!state?.exam) return;
    setBusy(true);
    setError('');
    const payload = state.exam.map((c) => ({
      caseId: c.id,
      verdict: answers[c.id],
      methods: examMethods[c.id] ?? [],
    }));
    const { ok, data } = await post('/api/verdict/exam/submit', { answers: payload });
    setBusy(false);
    if (!ok) {
      setError('Could not submit the exam. Reload and try again.');
      load();
      return;
    }
    const r = data.result as { passed: boolean; score: number; total: number };
    setResult(r);
    setState(data.state as State);
  };

  const loadPractice = async () => {
    setPracticeBusy(true);
    setError('');
    const { ok, data } = await post('/api/verdict/practice/start', {});
    setPracticeBusy(false);
    if (!ok) {
      setError('Could not build the practice set. Try again in a moment.');
      return;
    }
    setState(data.state as State);
  };

  // ── Gates ────────────────────────────────────────────────────────────────
  if (!auth.ready) {
    return (
      <div className='vd-root'>
        <div className='vd-gate'>
          <h1>Verdict</h1>
          <p>Loading…</p>
        </div>
      </div>
    );
  }

  if (!auth.account) {
    return (
      <div className='vd-root'>
        <div className='vd-gate'>
          <h1>Verdict</h1>
          <p>
            Review the anti-cheat's cases and vote on them. This is a trust role: it needs a clean
            account, then a 10-case entrance exam.
          </p>
          <button type='button' onClick={() => setLoginOpen(true)}>
            Sign in
          </button>
          <Link to='/'>← Back to Lined</Link>
        </div>
        {loginOpen && <LoginModal auth={auth} onClose={() => setLoginOpen(false)} initialMode='login' />}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className='vd-root'>
        <div className='vd-gate'>
          <h1>Verdict</h1>
          <p>{loadError}</p>
          <button type='button' onClick={load}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className='vd-root'>
        <div className='vd-gate'>
          <h1>Verdict</h1>
          <p>Loading…</p>
        </div>
      </div>
    );
  }

  if (state.reason === 'banned') {
    return (
      <div className='vd-root'>
        <div className='vd-gate'>
          <h1>Verdict</h1>
          <p>
            Reviewing is restricted to accounts with no bans on their record. If you believe a ban was
            a mistake, open a support ticket — an appeal that clears your record restores access.
          </p>
          <Link to='/support'>Open support</Link>
          <Link to='/'>← Back to Lined</Link>
        </div>
      </div>
    );
  }

  const header = (
    <header className='vd-head'>
      <div>
        <h1>Verdict</h1>
        <p>
          Read the anti-cheat's evidence, call the case, name the method. Your verdicts are graded
          against the detector's own answer.
        </p>
      </div>
      <Link to='/' className='vd-back'>
        ← Lined
      </Link>
    </header>
  );

  // ── Exam ─────────────────────────────────────────────────────────────────
  if (state.verifier.status !== 'active') {
    const exam = state.exam;

    return (
      <div className='vd-root'>
        {header}

        {result ? (
          <div className='vd-panel vd-result' data-passed={result.passed}>
            <h2>{result.passed ? 'Exam passed — welcome to Verdict' : 'Exam failed'}</h2>
            <p>
              You answered <strong>{result.score}</strong> of <strong>{result.total}</strong> correctly.
              Passing needs {state.constants.examPass}.
            </p>
            {result.passed ? (
              <p>The live queue is open. Cases appear whenever the anti-cheat takes action on an account.</p>
            ) : (
              <p>
                Reviewing stays locked until {when(state.verifier.retakeAt)}. The dossiers mix confirmed
                cheats with clean players, so “cheating” on everything is not a passing strategy.
              </p>
            )}
            {result.passed && (
              <button type='button' onClick={load}>
                Open the queue
              </button>
            )}
          </div>
        ) : exam && exam.length > 0 ? (
          <div className='vd-exam'>
            <div className='vd-panel vd-exam-head'>
              <h2>Entrance exam</h2>
              <p>
                {exam.length} dossiers. The anti-cheat already knows the answer to every one: half are
                confirmed cheats, half are clean players who tripped nothing. Each carries a short
                practice clip built from that case's signals. You need {state.constants.examPass} right
                to get in.
              </p>
              <div className='vd-progress'>
                <span>
                  {answerCount} / {exam.length} answered
                </span>
                <div className='vd-bar' aria-hidden='true'>
                  <i style={{ width: `${(answerCount / exam.length) * 100}%` }} />
                </div>
              </div>
            </div>

            {exam.map((c, i) => (
              <ExamCaseCard
                key={c.id}
                item={c}
                index={i}
                verdict={answers[c.id] ?? null}
                methods={examMethods[c.id] ?? []}
                locked={busy}
                onWatch={() => setWatching(c)}
                onVerdict={(v) => setAnswers((prev) => ({ ...prev, [c.id]: v }))}
                onMethod={(id) =>
                  setExamMethods((prev) => {
                    const list = prev[c.id] ?? [];
                    return {
                      ...prev,
                      [c.id]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id],
                    };
                  })
                }
              />
            ))}

            {error && <p className='vd-error'>{error}</p>}
            {watching && (
              <VerdictReplay
                caseId={watching.id}
                target={watching.target}
                evidence={watching.dossier.evidence}
                practice
                onClose={() => setWatching(null)}
              />
            )}
            <div className='vd-submit-row'>
              <button type='button' className='vd-primary' disabled={!examReady || busy} onClick={submitExam}>
                {busy ? 'Grading…' : 'Submit exam'}
              </button>
              {!examReady && <span className='vd-hint'>Answer every case first.</span>}
            </div>
          </div>
        ) : (
          <div className='vd-panel'>
            <h2>Get in</h2>
            <p>
              Verdict is the player side of the anti-cheat: the detector gathers the evidence, and vetted
              players make the call.
            </p>
            <ul className='vd-rules'>
              <li>A clean account — no bans, ever.</li>
              <li>
                A {state.constants.examSize}-case entrance exam the anti-cheat already knows the answers
                to. {state.constants.examPass}/{state.constants.examSize} passes.
              </li>
              <li>XP is paid when a case closes and the player was confirmed cheating — and you called it.</li>
              <li>Accuracy is scored on every case, including the ones that close clean.</li>
            </ul>
            {state.verifier.status === 'failed' && state.verifier.retakeAt > 0 && (
              <p className='vd-locked'>
                Exam locked after a failed attempt. Retake opens {when(state.verifier.retakeAt)}.
              </p>
            )}
            <button type='button' className='vd-primary' disabled={busy} onClick={startExam}>
              {busy ? 'Drawing cases…' : state.verifier.status === 'failed' ? 'Retry the exam' : 'Start the entrance exam'}
            </button>
            {error && <p className='vd-error'>{error}</p>}
          </div>
        )}
      </div>
    );
  }

  // ── Live queue ───────────────────────────────────────────────────────────
  return (
    <div className='vd-root'>
      {header}
      <Stats v={state.verifier} />

      {current ? (
        <LiveCase
          key={current.id}
          item={current}
          pending={state.pending}
          onRecorded={load}
          onWatch={() => setWatching(current)}
        />
      ) : (
        <div className='vd-panel'>
          <h2>Queue is clear</h2>
          <p>
            Cases open when the anti-cheat takes action on an account, and close 24 hours later. Nothing
            for you to judge right now — check back after some matches.
          </p>
          <button type='button' onClick={load}>
            Refresh
          </button>
        </div>
      )}

      {watching && (
        <VerdictReplay
          caseId={watching.id}
          target={watching.target}
          evidence={watching.dossier.evidence}
          practice={watching.kind === 'exam'}
          onClose={() => setWatching(null)}
        />
      )}

      <section className='vd-panel vd-practice'>
        <div className='vd-practice-head'>
          <div>
            <h2>Practice clips</h2>
            <p>
              Constructed clips in the exam's arenas: watch the read, then reveal the answer. Practice
              never touches your accuracy, XP or titles.
            </p>
          </div>
          <button type='button' className='vd-primary' disabled={practiceBusy} onClick={loadPractice}>
            {practiceBusy ? 'Building…' : state.practice.length > 0 ? 'New practice set' : 'Load practice clips'}
          </button>
        </div>
        {state.practice.length > 0 && (
          <ul className='vd-practice-list'>
            {state.practice.map((c) => (
              <PracticeRow key={c.id} item={c} onWatch={() => setWatching(c)} />
            ))}
          </ul>
        )}
      </section>

      {error && <p className='vd-error'>{error}</p>}

      <footer className='vd-foot'>
        <p>
          Verdicts are graded against the anti-cheat's ground truth. XP is paid only for a case that
          closed with the player confirmed cheating; a clean case pays accuracy, not XP. Reviewer titles
          are entitlements — they cannot be transferred, traded or sold.
        </p>
      </footer>
    </div>
  );
}
