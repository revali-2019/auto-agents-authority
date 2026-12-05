// Runs one fraud investigation: opens the case, picks the workflow (recipe) and the investigator (Claude, or the demo
// script when there is no API key; the teammate's investigator on Archil when the recipe says so), relays every step to
// the caller, and saves the outcome for real transactions.
// Advisory only: the tools read, the verdict is advice, and nothing here places, approves, blocks or re-scores an order.
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { agentConfigured } from "../agent";
import { amount } from "../checks";
import { dbConfigured, getDb } from "../db";
import { loadTransactions } from "../transactions";
import { ArchilError, fraudModel, runArchil, type ArchilOptions } from "./archil";
import { INVESTIGATOR_MODEL, InvestigationError, runClaude, sdkTurn, type Turn } from "./claude";
import { runDemo, type Emit, type Sleep } from "./demo";
import { recipeFor, recipeInfo, type Recipe } from "./recipes";
import type { CaseFile } from "./tools";
import type { Mode, Verdict } from "./types";

/** Claude when a key is set (same switch as Atlas), otherwise the demo script. */
export const investigatorMode = (): Mode => (agentConfigured() ? "claude" : "demo");
export { INVESTIGATOR_MODEL };

export type Opened = { ok: true; case: CaseFile; recipe: Recipe } | { ok: false; status: number; reason: string };

/** Find the transaction in its own data set (sample ids never touch MongoDB) and the workflow for it. */
export async function openCase(id: string): Promise<Opened> {
  const sample = id.startsWith("sample-");
  const loaded = await loadTransactions({ sample, real: !sample });
  if (!sample && loaded.db !== "ok") {
    return { ok: false, status: 503, reason: loaded.db === "error" ? `Could not read the ledger: ${loaded.dbReason}` : "The database is not set (MONGODB_URI)." };
  }
  const set = sample ? loaded.sample : loaded.real;
  const tx = set.find((t) => t.id === id);
  if (!tx) return { ok: false, status: 404, reason: "No transaction with that id." };
  const recipe = recipeFor(tx);
  if (!recipe) return { ok: false, status: 409, reason: "Only transactions flagged as possible or likely fraud can be investigated." };
  return { ok: true, case: { tx, set, sample }, recipe };
}

class Stopped extends Error {}
/** A pause that ends early, with Stopped, when the person stops the run or leaves. */
const pause = (signal: AbortSignal): Sleep => (ms) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(new Stopped());
  const stop = () => { clearTimeout(timer); reject(new Stopped()); };
  const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  signal.addEventListener("abort", stop, { once: true });
});

function friendly(e: unknown): string {
  if (e instanceof InvestigationError || e instanceof ArchilError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "The Claude API key was rejected.";
  if (e instanceof Anthropic.RateLimitError) return "Claude API rate limit: try again in a moment.";
  if (e instanceof Anthropic.APIError) return `Claude API error ${e.status ?? ""}: ${e.message}`;
  return `The investigation failed: ${(e as Error).message}`;
}

type Saved = { at: Date; txId: string; mode: Mode; model?: string; recipe: string; verdict?: Verdict; error?: string; toolCalls: number; turns?: number; ms: number };
async function save(doc: Saved): Promise<boolean> {
  if (!dbConfigured()) return false;
  await (await getDb()).collection<Saved>("investigations").insertOne(doc);
  return true;
}

/** `archil`: how to reach the Archil investigator (the route passes its handler and the PIN), for a recipe with runner "archil". */
export type InvestigateOptions = { mode?: Mode; sleep?: Sleep; turn?: Turn; archil?: ArchilOptions };

/** Emits start, the steps, a verdict or an error, then done. Returns quietly if `signal` aborts (nobody is listening any more). */
export async function investigate(c: CaseFile, recipe: Recipe, emit: Emit, signal: AbortSignal, opts: InvestigateOptions = {}): Promise<void> {
  const mode: Mode = recipe.runner === "archil" ? "archil" : opts.mode ?? investigatorMode();
  const model = mode === "claude" ? INVESTIGATOR_MODEL : mode === "archil" ? fraudModel() : undefined;
  const t0 = Date.now();
  let toolCalls = 0, turns = 0;
  const tokens = { input: 0, output: 0 };
  const relay: Emit = (e) => { if (e.type === "tool_result") toolCalls++; emit(e); };
  // Count model calls and tokens around whichever Turn is used.
  const base = opts.turn ?? (mode === "claude" ? sdkTurn(new Anthropic()) : undefined);
  const turn: Turn | undefined = base && (async (req, onEvent, sig) => {
    turns++;
    const m = await base(req, onEvent, sig);
    tokens.input += m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0);
    tokens.output += m.usage.output_tokens;
    return m;
  });

  const t = c.tx, n = amount(t.notional);
  emit({
    type: "start", runId: randomUUID(), mode, ...(model ? { model } : {}),
    recipe: recipeInfo(recipe), at: new Date().toISOString(),
    tx: { id: t.id, label: `${String(t.side)} ${n === undefined ? `"${String(t.notional)}"` : n.toLocaleString("en-US", { style: "currency", currency: "USD" })} ${String(t.symbol)}`, sample: c.sample },
  });

  let verdict: Verdict | undefined, error: string | undefined;
  const sleep = opts.sleep ?? pause(signal);
  try {
    if (recipe.runner === "archil") {
      if (!opts.archil) throw new ArchilError("This server has no way to reach the Archil investigator.");
      verdict = await runArchil(c, relay, { ...opts.archil, sleep, signal });
    } else {
      verdict = mode === "claude" ? await runClaude(c, recipe, relay, turn!, signal) : await runDemo(c, recipe, relay, sleep);
    }
  } catch (e) {
    if (signal.aborted || e instanceof Stopped) return;
    error = friendly(e);
    emit({ type: "error", message: error });
  }

  // Real transactions only: sample rows are made up and are kept out of MongoDB on purpose.
  const saved = c.sample ? false : await save({
    at: new Date(), txId: t.id, mode, ...(model ? { model } : {}), ...(mode === "claude" ? { turns } : {}),
    recipe: recipe.id, verdict, error, toolCalls, ms: Date.now() - t0,
  }).catch(() => false);
  emit({ type: "done", ms: Date.now() - t0, toolCalls, ...(mode === "claude" ? { turns, tokens } : {}), saved });
}
