// The live view's state for one investigation, folded from the streamed events (types.ts). Pure, no React, so it is
// tested directly (tests/investigate.test.ts); src/app/components/Investigation.tsx renders it.
import type { InvestigationEvent, RecipeInfo, StepTool, Verdict } from "./types";

type Start = Extract<InvestigationEvent, { type: "start" }>;
type Done = Extract<InvestigationEvent, { type: "done" }>;
export type ToolItem = { kind: "tool"; id: string; name: string; input?: unknown; state: "preparing" | "running" | "done" | "failed" | "cancelled"; summary?: string; data?: unknown; ms?: number };
/** `label`: who wrote it, when that isn't the one agent (the Archil investigator has several). `step`: the recipe step it completes. */
export type ThoughtItem = { kind: "thought"; id: string; style: "thinking" | "text"; text: string; open: boolean; label?: string; step?: string };
export type NoticeItem = { kind: "notice"; id: string; text: string; step?: string };
export type Item = ToolItem | ThoughtItem | NoticeItem;
export type RunStatus = "idle" | "connecting" | "running" | "done" | "failed" | "stopped";
export type Run = { status: RunStatus; start?: Start; items: Item[]; verdict?: Verdict; error?: string; done?: Done; startedAt?: number; endedAt?: number; needPin?: boolean };
/** `at` is when it happened (Date.now() in the browser), passed in so the reducer stays pure. */
export type RunAction =
  | { type: "launch"; at: number }
  | { type: "event"; e: InvestigationEvent; at: number }
  | { type: "fail"; message: string; needPin?: boolean; at: number }
  | { type: "stopped"; at: number }
  | { type: "closed"; at: number };

export const IDLE: Run = { status: "idle", items: [] };
export const isActive = (s: RunStatus) => s === "connecting" || s === "running";

/** Close what a run left open: unfinished tool calls are cancelled, empty thoughts dropped. */
function settle(s: Run, at: number): Run {
  return {
    ...s, endedAt: s.endedAt ?? at,
    items: s.items.flatMap<Item>((i) =>
      i.kind === "tool" && (i.state === "preparing" || i.state === "running") ? [{ ...i, state: "cancelled" }]
      : i.kind === "thought" && i.open ? (i.text.trim() ? [{ ...i, open: false }] : [])
      : [i]),
  };
}

function onEvent(s: Run, e: InvestigationEvent, at: number): Run {
  const tool = (id: string, f: (t: ToolItem) => ToolItem) => s.items.map((i) => (i.kind === "tool" && i.id === id ? f(i) : i));
  switch (e.type) {
    case "start": return { ...s, status: "running", start: e };
    case "thought_start": return { ...s, items: [...s.items, { kind: "thought", id: e.id, style: e.kind, text: "", open: true, ...(e.label ? { label: e.label } : {}), ...(e.step ? { step: e.step } : {}) }] };
    case "thought_delta": return { ...s, items: s.items.map((i) => (i.kind === "thought" && i.id === e.id ? { ...i, text: i.text + e.text } : i)) };
    // Claude can open a block and write nothing in it (thinking it chose to omit): drop it rather than show an empty line.
    case "thought_end": return { ...s, items: s.items.flatMap<Item>((i) => (i.kind === "thought" && i.id === e.id ? (i.text.trim() ? [{ ...i, open: false }] : []) : [i])) };
    case "tool_pending": return { ...s, items: [...s.items, { kind: "tool", id: e.id, name: e.name, state: "preparing" }] };
    case "tool_call":
      return s.items.some((i) => i.kind === "tool" && i.id === e.id)
        ? { ...s, items: tool(e.id, (t) => ({ ...t, input: e.input, state: "running" })) }
        : { ...s, items: [...s.items, { kind: "tool", id: e.id, name: e.name, input: e.input, state: "running" }] };
    case "tool_result": return { ...s, items: tool(e.id, (t) => ({ ...t, state: e.ok ? "done" : "failed", summary: e.summary, data: e.data, ms: e.ms })) };
    case "tool_dropped": return { ...s, items: tool(e.id, (t) => ({ ...t, state: "cancelled", summary: e.reason })) };
    case "notice": return { ...s, items: [...s.items, { kind: "notice", id: `notice-${s.items.filter((i) => i.kind === "notice").length}`, text: e.text, ...(e.step ? { step: e.step } : {}) }] };
    case "verdict": return { ...s, verdict: e.verdict };
    case "error": return { ...s, error: e.message };
    case "done": return settle({ ...s, status: s.error ? "failed" : "done", done: e }, at);
  }
}

export function reduceRun(s: Run, a: RunAction): Run {
  switch (a.type) {
    case "launch": return { status: "connecting", items: [], startedAt: a.at };
    case "event": return onEvent(s, a.e, a.at);
    case "fail": return settle({ ...s, status: "failed", error: a.message, needPin: a.needPin }, a.at);
    case "stopped": return isActive(s.status) ? settle({ ...s, status: "stopped" }, a.at) : s;
    case "closed": return isActive(s.status) ? settle({ ...s, status: "failed", error: "The connection closed before the investigation finished." }, a.at) : s;
  }
}

export type StepState = "done" | "working" | "next" | "to do" | "skipped" | "not reached";
/** Where the run is in the workflow. A step is done once one of its tools has returned (the verdict step: once the verdict is in),
 *  or once a thought or notice that names the step has finished (steps that are a model's memo rather than a tool). */
export function stepStates(run: Run, steps: RecipeInfo["steps"]): StepState[] {
  const tools = run.items.filter((i): i is ToolItem => i.kind === "tool");
  const used = (t: StepTool, st: ToolItem["state"][]) => t !== "submit_verdict" && tools.some((i) => i.name === t && st.includes(i.state));
  const tagged = (id: string) => run.items.filter((i): i is ThoughtItem | NoticeItem => i.kind !== "tool" && i.step === id);
  const active = isActive(run.status);
  let pointed = false;
  return steps.map((s): StepState => {
    const notes = tagged(s.id);
    if (s.tools.some((t) => (t === "submit_verdict" ? !!run.verdict : used(t, ["done", "failed"]))) || notes.some((i) => i.kind === "notice" || !i.open)) return "done";
    if (s.tools.some((t) => used(t, ["preparing", "running"])) || notes.length > 0) { pointed = true; return "working"; }
    if (active && !pointed) { pointed = true; return "next"; }
    return run.status === "idle" || active ? "to do" : run.status === "done" ? "skipped" : "not reached";
  });
}

const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
/** "claude-opus-5-5" -> "Claude Opus 5.5", "gemini-4-hydrogen" -> "Gemini 4 Hydrogen" */
export const modelName = (id?: string) => {
  const m = id?.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (m) return `Claude ${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  if (id && /^gemini-[\w.-]+$/.test(id)) return id.split("-").map((w) => (/^\d/.test(w) ? w : cap(w))).join(" ");
  return id ?? "Claude";
};
