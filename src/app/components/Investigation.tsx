"use client";
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { IDLE, isActive, modelName, reduceRun, stepStates, type Run, type RunAction, type ThoughtItem, type ToolItem } from "@/lib/investigate/run";
import { TOOL_LABEL, VERDICT_LABEL, type Evidence, type InvestigationEvent, type Mode, type RecipeInfo, type StepTool, type Verdict, type VerdictKind } from "@/lib/investigate/types";

// The fraud investigation agent, live: launched from a flagged transaction's modal, it thinks, calls read-only tools and
// reaches a verdict while you watch. The run streams from POST /api/investigate (src/lib/investigate); its state is
// folded by reduceRun (src/lib/investigate/run.ts). See design.md.

export { isActive, modelName, type Run };
/** GET /api/investigate. `archil`: whether the teammate's investigator on Archil is set up here, and the model it asks for. */
export type AgentInfo = { mode: Mode; model?: string; needsPin: boolean; recipes: RecipeInfo[]; archil?: { ready: boolean; model: string } };

const PIN_KEY = "aaa-trade-pin"; // where the Trading tab keeps the trade PIN
const parse = (line: string): InvestigationEvent | null => { try { return JSON.parse(line) as InvestigationEvent; } catch { return null; } };

/** One investigation per modal: launch, stop, and the run as it streams in. It stops by itself when the modal closes.
 *  A recipe that runs on Archil always needs the trade PIN (the teammate's route asks for it); a local one only in Claude mode. */
export function useInvestigation(txId: string, info: AgentInfo | null, recipe?: RecipeInfo) {
  const [run, dispatch] = useReducer(reduceRun, IDLE);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const archil = recipe?.runner === "archil";
  const needsPin = archil || (info?.needsPin ?? false);

  /** `fresh`: on Archil, a new case id, so the investigator runs again instead of answering from its disk. */
  const launch = useCallback(async (typedPin?: string, fresh = false) => {
    ctl.current?.abort();
    const ac = new AbortController();
    ctl.current = ac;
    // Only the newest run may change what is shown: one replaced by "Run again" goes quiet.
    const send = (a: RunAction) => { if (ctl.current === ac) dispatch(a); };
    send({ type: "launch", at: Date.now() });
    let pin = typedPin ?? "";
    try { if (typedPin) localStorage.setItem(PIN_KEY, typedPin); else pin = localStorage.getItem(PIN_KEY) ?? ""; } catch { /* storage blocked */ }
    if (needsPin && !pin) {
      send({ type: "fail", needPin: true, at: Date.now(), message: archil
        ? "The teammate's investigator on Archil needs the trade PIN: each run starts a microVM and calls Gemini."
        : "The real agent (Claude) costs money to run, so it needs the trade PIN." });
      return;
    }
    try {
      const res = await fetch("/api/investigate", {
        method: "POST", signal: ac.signal, body: JSON.stringify({ id: txId, ...(fresh ? { fresh: true } : {}) }),
        headers: { "content-type": "application/json", ...(pin ? { "x-trade-pin": pin } : {}) },
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => ({}))) as { reason?: string };
        send({ type: "fail", message: j.reason ?? `The server answered ${res.status}.`, needPin: res.status === 401, at: Date.now() });
        return;
      }
      // NDJSON: one event per line. A chunk can end mid-line, so the tail waits for the next chunk.
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const e = parse(line);
          if (!e) {
            send({ type: "fail", message: "The server sent something that isn't an investigation step.", at: Date.now() });
            ac.abort();
            return;
          }
          send({ type: "event", e, at: Date.now() });
        }
      }
      send({ type: "closed", at: Date.now() });
    } catch {
      if (ac.signal.aborted) send({ type: "stopped", at: Date.now() });
      else { send({ type: "fail", message: "Lost the connection to the server.", at: Date.now() }); ac.abort(); }
    }
  }, [txId, needsPin, archil]);

  const stop = useCallback(() => ctl.current?.abort(), []);
  return { run, launch, stop };
}

const VERDICT_TONE: Record<VerdictKind, { head: string; edge: string }> = {
  fraud_confirmed: { head: "bg-magenta text-white", edge: "border-magenta" },
  false_positive: { head: "bg-green text-white", edge: "border-green" },
  inconclusive: { head: "bg-amber text-white", edge: "border-amber" },
};
const EVIDENCE: Record<Evidence["points_to"], { word: string; cls: string; path: ReactNode }> = {
  fraud: { word: "Points to fraud", cls: "bg-magenta text-white", path: <path d="M12 6v7M12 18v.01" /> },
  legitimate: { word: "Points to legitimate", cls: "bg-green text-white", path: <path d="M5 12.5l4.5 4.5L19 7.5" /> },
  neutral: { word: "Neutral", cls: "bg-rule text-mute", path: <path d="M7 12h10" /> },
};

function Icon({ children, className = "h-4 w-4" }: { children: ReactNode; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>;
}
export const SparkIcon = ({ className }: { className?: string }) => <Icon className={className}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 17l.7 1.8 1.8.7-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7z" /></Icon>;
const Spinner = ({ className = "h-4 w-4" }: { className?: string }) => <Icon className={`${className} motion-safe:animate-spin`}><path d="M12 3a9 9 0 1 0 9 9" /></Icon>;
const CheckMark = () => <Icon className="h-3.5 w-3.5"><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>;

function Dot({ cls, children }: { cls: string; children: ReactNode }) {
  return <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${cls}`}>{children}</span>;
}

const args = (input: unknown) =>
  input === undefined ? "…" : input && typeof input === "object" ? Object.entries(input as Record<string, unknown>).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ") : JSON.stringify(input);
const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** Elapsed time, ticking only while the run is going (its own component, so the rest of the view doesn't re-render). */
function Elapsed({ run }: { run: Run }) {
  const on = isActive(run.status);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!on) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 250);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [on]);
  return <>{secs(run.startedAt ? Math.max(0, (run.endedAt ?? now) - run.startedAt) : 0)}</>;
}

const VERDICT_ICON: Record<VerdictKind, ReactNode> = {
  fraud_confirmed: <path d="M12 6v7M12 18v.01" />,
  false_positive: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  inconclusive: <path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 18v.01" />,
};

/** The run in a few words, for the tab that switches to it. A pill with its own background, so it reads on a selected tab too;
 *  on small screens only its icon shows (the words stay for screen readers). */
export function RunBadge({ run }: { run: Run }) {
  const pill = "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1 py-0.5 text-xs font-bold sm:px-1.5";
  const word = (w: string) => <span className="sr-only sm:not-sr-only">{w}</span>;
  if (isActive(run.status)) return <span className={`${pill} bg-page text-navy dark:text-navy-ink`}><Spinner className="h-3 w-3" />{word("working")}</span>;
  if (run.verdict) return <span className={`${pill} ${VERDICT_TONE[run.verdict.verdict].head}`}><Icon className="h-3 w-3">{VERDICT_ICON[run.verdict.verdict]}</Icon>{word(VERDICT_LABEL[run.verdict.verdict])}</span>;
  if (run.status === "failed") return <span className={`${pill} bg-magenta text-white`}><Icon className="h-3 w-3"><path d="M6 6l12 12M18 6L6 18" /></Icon>{word("failed")}</span>;
  if (run.status === "stopped") return <span className={`${pill} bg-rule text-ink`}><Icon className="h-3 w-3"><path d="M7 12h10" /></Icon>{word("stopped")}</span>;
  return null;
}

/** The workflow's steps, pinned to the top while the steps below scroll. Small screens show the dots and a line for the current step. */
function Plan({ run, steps }: { run: Run; steps: RecipeInfo["steps"] }) {
  const states = stepStates(run, steps);
  let cur = states.indexOf("working");
  if (cur < 0) cur = states.indexOf("next");
  if (cur < 0) cur = Math.max(0, states.lastIndexOf("done"));
  return (
    // Negative top and sides cancel the scroll box's padding, so it pins to the very edge and covers what scrolls under it.
    <div className="sticky -top-4 z-10 -mx-4 border-b border-rule bg-page px-4 py-2 sm:-top-5 sm:-mx-5 sm:px-5">
      <ol className="flex gap-1.5" aria-label="Workflow steps">
        {steps.map((s, i) => {
          const st = states[i], lit = st === "done" || st === "working";
          return (
            <li key={s.id} aria-current={i === cur && isActive(run.status) ? "step" : undefined}
              className={`flex min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border px-1 py-1.5 sm:justify-start sm:px-2 ${
                st === "done" ? "border-green" : st === "working" ? "border-navy dark:border-navy-ink" : st === "next" ? "border-dashed border-navy dark:border-navy-ink" : "border-rule"}`}>
              {st === "done" ? <Dot cls="bg-green text-white"><CheckMark /></Dot>
                : st === "working" ? <Dot cls="bg-navy text-white"><Spinner className="h-3.5 w-3.5" /></Dot>
                : <Dot cls="bg-rule text-mute"><span className="tnum text-xs font-bold">{i + 1}</span></Dot>}
              <span className={`sr-only sm:not-sr-only sm:text-[13px] sm:font-semibold sm:leading-tight ${lit ? "" : "sm:text-mute"}`}>{s.title}<span className="sr-only">: {st}</span></span>
            </li>
          );
        })}
      </ol>
      <p aria-hidden className="mt-1.5 text-sm sm:hidden">Step {cur + 1} of {steps.length}: <b>{steps[cur]?.title}</b> <span className="text-mute">· {states[cur]}</span></p>
    </div>
  );
}

/** `code` spans inside a piece of text. */
const codeSpans = (s: string, k: string): ReactNode[] => s.split(/(`[^`\n]+`)/g).map((p, i) =>
  /^`[^`]+`$/.test(p) ? <code key={`${k}-${i}`} className="rounded bg-page px-1 font-mono text-[0.85em]">{p.slice(1, -1)}</code> : p);
/** **bold** (it may run over a line break) and `code`. */
const inline = (s: string): ReactNode[] => s.split(/(\*\*[\s\S]+?\*\*)/g).flatMap<ReactNode>((p, i) =>
  /^\*\*[\s\S]+\*\*$/.test(p) ? [<strong key={`b${i}`}>{codeSpans(p.slice(2, -2), `b${i}`)}</strong>] : codeSpans(p, `t${i}`));

/** Just enough Markdown for what a model writes (Gemini's memos, a case note): paragraphs, "#" headings, "-" lists, **bold**, `code`.
 *  Built as React elements, never as HTML. Plain text comes out as it went in. */
function Md({ text }: { text: string }) {
  const out: ReactNode[] = [];
  text.split(/\n\s*\n/).forEach((block, b) => {
    let para: string[] = [], items: string[] = [];
    const flushPara = () => {
      if (!para.length) return;
      const s = para.join("\n"), h = /^#{1,6}\s+([\s\S]*)$/.exec(s);
      out.push(<p key={`p${b}-${out.length}`} className={`whitespace-pre-wrap ${h ? "font-bold" : ""}`}>{inline(h ? h[1] : s)}</p>);
      para = [];
    };
    const flushList = () => {
      if (!items.length) return;
      out.push(<ul key={`l${b}-${out.length}`} className="list-disc space-y-0.5 pl-5">{items.map((it, i) => <li key={i}>{inline(it)}</li>)}</ul>);
      items = [];
    };
    for (const line of block.replace(/^\n+|\n+$/g, "").split("\n")) {
      const m = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
      if (m) { flushPara(); items.push(m[1]); } else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
  });
  return <>{out}</>;
}

function ThoughtRow({ t, mode }: { t: ThoughtItem; mode?: Mode }) {
  const label = t.label ?? (mode === "demo" ? "Agent (scripted)" : t.style === "thinking" ? "Thinking" : "Agent");
  return (
    <li className="pop grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <Dot cls="mt-0.5 border border-rule bg-panel text-mute"><Icon className="h-3.5 w-3.5"><path d="M4 5h16v10H9l-5 4z" /></Icon></Dot>
      <div className="min-w-0">
        <div className="text-xs font-bold uppercase tracking-wide text-mute">{label}</div>
        {/* While it streams: plain text and a cursor. Once finished: its Markdown, laid out. */}
        {t.open ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{t.text}<span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 bg-mute motion-safe:animate-pulse" /></p>
          : <div className="space-y-2 text-sm leading-relaxed"><Md text={t.text} /></div>}
      </div>
    </li>
  );
}

function ToolRow({ t }: { t: ToolItem }) {
  const label = TOOL_LABEL[t.name as StepTool] ?? t.name;
  const badge = t.state === "done" ? <span className="text-green">done{t.ms !== undefined ? ` · ${t.ms < 1000 ? `${t.ms} ms` : secs(t.ms)}` : ""}</span>
    : t.state === "failed" ? <span className="text-magenta">failed</span>
    : t.state === "cancelled" ? <span className="text-mute">not run</span>
    : <span className="flex items-center gap-1 text-navy dark:text-navy-ink"><Spinner className="h-3.5 w-3.5" />{t.state === "preparing" ? "preparing" : "running"}</span>;
  return (
    <li className="pop grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      <Dot cls={`mt-2 ${t.state === "failed" ? "bg-magenta text-white" : t.state === "done" ? "bg-navy text-white" : "border border-rule bg-panel text-navy dark:text-navy-ink"}`}>
        <Icon className="h-3.5 w-3.5"><path d="M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z" /></Icon>
      </Dot>
      <div className="min-w-0 rounded-lg border border-rule bg-panel px-3 py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-semibold">{label}</span>
          <span className="text-xs font-bold">{badge}</span>
        </div>
        <code className="block break-words font-mono text-xs text-mute">{t.name}({args(t.input)})</code>
        {t.summary && <p className={`mt-1 text-sm ${t.state === "failed" ? "text-magenta" : t.state === "cancelled" ? "text-mute" : ""}`}><span aria-hidden className="text-mute">→ </span>{t.summary}</p>}
        {t.data !== undefined && (
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer py-1 font-semibold text-mute">{t.name === "archil_investigate" ? "Show the request sent and the response received (JSON)" : "Show what the tool returned"}</summary>
            <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-rule bg-page p-2 font-mono text-[11px] leading-snug">{JSON.stringify(t.data, null, 2)}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

function VerdictCard({ v }: { v: Verdict }) {
  const tone = VERDICT_TONE[v.verdict];
  return (
    <section aria-labelledby="verdict-title" className={`pop overflow-hidden rounded-xl border-2 ${tone.edge}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${tone.head}`}>
        <h3 id="verdict-title" className="flex items-center gap-2 font-display text-xl font-extrabold">
          <Icon className="h-5 w-5">{VERDICT_ICON[v.verdict]}</Icon>
          Verdict: {VERDICT_LABEL[v.verdict]}
        </h3>
        {v.confidence ? <span className="rounded-full bg-white/20 px-2 py-0.5 text-sm font-bold">{v.confidence} confidence</span>
          : v.friction ? <span className="rounded-full bg-white/20 px-2 py-0.5 text-sm font-bold">{v.friction === "hold" ? "Hold" : "Ask the customer"}</span> : null}
      </div>
      <div className="space-y-3 p-4">
        <div className="space-y-2 leading-relaxed"><Md text={v.summary} /></div>
        {v.gate && (
          <p className="rounded-lg border border-rule p-3 text-sm">
            <b>Policy gate (code):</b>{" "}
            {v.gate.proposed === v.verdict
              ? <>the model proposed <b>{VERDICT_LABEL[v.gate.proposed]}</b> and the gate kept it.</>
              : <>the model proposed <b>{VERDICT_LABEL[v.gate.proposed]}</b>; the gate made it <b>{VERDICT_LABEL[v.verdict]}</b>.</>}
            {v.gate.notes.length > 0 && <span className="text-mute"> {v.gate.notes.join(" ")}</span>}
            <span className="mt-1 block text-xs text-mute">The gate can only tighten a proposal, never loosen it.</span>
          </p>
        )}
        <div>
          <h4 className="text-sm font-bold">Evidence</h4>
          <ul className="mt-1 space-y-1.5">
            {v.evidence.slice(0, 8).map((e, i) => (
              <li key={i} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-sm">
                <span className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded-full ${EVIDENCE[e.points_to].cls}`} aria-hidden><Icon className="h-3 w-3">{EVIDENCE[e.points_to].path}</Icon></span>
                <span><span className="sr-only">{EVIDENCE[e.points_to].word}: </span>{e.finding}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="rounded-lg bg-panel p-3 text-sm"><b>Next step:</b> {v.recommended_action}</p>
        <p className="text-xs text-mute">Advice for a person, not a decision: the verdict doesn&apos;t change the fraud score and can&apos;t approve, block or release anything.</p>
      </div>
    </section>
  );
}

function PinForm({ onRun }: { onRun: (pin: string) => void }) {
  const [pin, setPin] = useState("");
  return (
    <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (pin) onRun(pin); }}>
      <label className="sr-only" htmlFor="agent-pin">Trade PIN</label>
      <input id="agent-pin" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Trade PIN"
        className="min-h-11 w-40 rounded-lg border border-rule bg-page px-3" />
      <button type="submit" disabled={!pin} className="min-h-11 rounded-lg bg-navy px-4 font-bold text-white disabled:opacity-50">Run with PIN</button>
    </form>
  );
}

/** The live run: who is investigating, the workflow's steps, everything the agent thought and called, and the verdict. */
export function InvestigationView({ run, info, onLaunch, onStop }: { run: Run; info: AgentInfo | null; onLaunch: (pin?: string, fresh?: boolean) => void; onStop: () => void }) {
  const active = isActive(run.status);
  const mode = run.start?.mode ?? info?.mode;
  const recipe = run.start?.recipe;
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Follow the newest step, unless the person scrolled up to read something. Instant: a smooth scroll would read as scrolling up.
  useEffect(() => {
    const box = end.current?.closest<HTMLElement>("[data-scroll]");
    if (!box) return;
    const onScroll = () => { stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 96; };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => { stick.current = true; }, [run.startedAt]);
  const last = run.items[run.items.length - 1];
  const growth = last?.kind === "thought" ? last.text.length : 0;
  useEffect(() => {
    const box = end.current?.closest<HTMLElement>("[data-scroll]");
    if (box && stick.current) box.scrollTop = box.scrollHeight;
  }, [run.items.length, growth, run.verdict, run.status]);

  const lastTool = [...run.items].reverse().find((i): i is ToolItem => i.kind === "tool");
  const announce = run.status === "connecting" ? "Starting the investigation agent."
    : run.status === "running" ? (lastTool && lastTool.state !== "done" ? `${TOOL_LABEL[lastTool.name as StepTool] ?? lastTool.name}.` : "The agent is working.")
    : run.verdict ? `Verdict: ${VERDICT_LABEL[run.verdict.verdict]}${run.verdict.confidence ? `, ${run.verdict.confidence} confidence` : ""}.`
    : run.status === "failed" ? `The investigation failed: ${run.error ?? ""}`
    : run.status === "stopped" ? "Investigation stopped." : "";

  return (
    <div className="space-y-4">
      <p className="sr-only" aria-live="polite">{announce}</p>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule p-3">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy text-white"><SparkIcon className="h-5 w-5" /></span>
          <div className="min-w-0">
            <h3 className="font-display text-lg font-extrabold leading-tight">Fraud investigation agent</h3>
            <p className="text-sm text-mute">
              {recipe ? <>Workflow: <b className="text-ink">{recipe.title}</b> · </> : null}
              {mode === "claude" ? <b className="text-ink">{modelName(run.start?.model ?? info?.model)}</b>
                : mode === "archil" ? <><b className="text-ink">{modelName(run.start?.model ?? info?.archil?.model)}</b> <span className="whitespace-nowrap rounded-full border border-navy px-1.5 text-xs font-bold text-navy dark:border-navy-ink dark:text-navy-ink">Archil microVM · teammate&apos;s backend</span></>
                : mode === "demo" ? <span className="whitespace-nowrap rounded-full border border-rule px-1.5 text-xs font-bold text-ink">Demo · scripted, no AI model</span> : "…"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="tnum text-sm font-semibold" aria-hidden>
            {active ? <span className="flex items-center gap-1.5 text-navy dark:text-navy-ink"><Spinner />{run.status === "connecting" ? "Starting" : "Investigating"} · <Elapsed run={run} /></span>
              : run.status === "done" ? <span className="text-green">Finished in <Elapsed run={run} /></span>
              : run.status === "failed" ? <span className="text-magenta">Stopped by an error</span>
              : run.status === "stopped" ? <span className="text-mute">Stopped after <Elapsed run={run} /></span> : null}
          </span>
          {active ? <button type="button" onClick={onStop} className="min-h-11 rounded-lg border border-magenta px-4 font-bold text-magenta">Stop</button>
            : run.status !== "idle" && !run.needPin ? <button type="button" onClick={() => onLaunch(undefined, true)} className="min-h-11 rounded-lg border border-navy px-4 font-bold text-navy dark:border-navy-ink dark:text-navy-ink">Run again</button> : null}
        </div>
      </section>

      {recipe && <Plan run={run} steps={recipe.steps} />}
      {run.status === "connecting" && run.items.length === 0 && <p className="flex items-center gap-2 text-sm text-mute"><Spinner />Opening the case…</p>}

      {run.items.length > 0 && (
        <ol className="space-y-3" aria-label="What the agent did">
          {run.items.map((i) => i.kind === "thought" ? <ThoughtRow key={i.id} t={i} mode={mode} />
            : i.kind === "tool" ? <ToolRow key={i.id} t={i} />
            : <li key={i.id} className="pop rounded-lg border border-dashed border-rule px-3 py-2 text-sm text-mute">{i.text}</li>)}
        </ol>
      )}

      {run.verdict && <VerdictCard v={run.verdict} />}

      {run.status === "failed" && (
        <div role="alert" className="rounded-xl border-2 border-magenta p-4">
          <p className="font-bold text-magenta">The investigation didn&apos;t finish.</p>
          <p className="text-sm">{run.error}</p>
          {run.needPin && <PinForm onRun={(pin) => onLaunch(pin)} />}
        </div>
      )}
      {run.status === "stopped" && !run.verdict && <p className="text-sm text-mute">Stopped before a verdict. Nothing was changed.</p>}

      {run.done && (
        <p className="tnum text-xs text-mute">
          {run.done.toolCalls} tool call{run.done.toolCalls === 1 ? "" : "s"}
          {run.done.turns !== undefined ? ` · ${run.done.turns} model call${run.done.turns === 1 ? "" : "s"}` : ""}
          {run.done.tokens ? ` · ${run.done.tokens.input.toLocaleString()} tokens in, ${run.done.tokens.output.toLocaleString()} out` : ""}
          {" · "}{run.done.saved ? "saved to MongoDB (investigations)" : run.start?.tx.sample ? "not saved: sample data" : "not saved"}
        </p>
      )}
      <div ref={end} />
    </div>
  );
}
