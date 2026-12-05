// Shared by the server (the investigator) and the browser (the live view): types and labels only, no I/O.
// The investigation streams these events as NDJSON, one per line, from POST /api/investigate. See design.md.

/** The read-only tools an investigation may call. None of them can place, approve, block or change anything. */
export type ToolName = "get_transaction" | "get_fraud_checks" | "get_activity_window" | "get_account_baseline" | "get_policy";
/** The Archil investigator's tools (agents/fraud/investigate.mjs) and the call that runs it there. They run in its microVM, not here. */
export type ArchilTool = "archil_investigate" | "get_fact_sheet" | "get_history" | "get_prior_investigations";
/** What a recipe step can point at: a tool, or the final verdict. */
export type StepTool = ToolName | ArchilTool | "submit_verdict";

export type VerdictKind = "fraud_confirmed" | "false_positive" | "inconclusive";
export type Confidence = "low" | "medium" | "high";
export type Evidence = { finding: string; points_to: "fraud" | "legitimate" | "neutral" };
export type Verdict = {
  verdict: VerdictKind;
  confidence?: Confidence;    // Claude and the demo give one; the Archil investigator doesn't
  summary: string;            // two or three plain sentences
  evidence: Evidence[];
  recommended_action: string; // what a person should do next
  /** Archil only: what the model proposed before the policy gate (plain code, it can only tighten), and the gate's notes. */
  gate?: { proposed: VerdictKind; notes: string[] };
  /** Archil only: hold the order, or ask the customer to confirm it. */
  friction?: "hold" | "ask_customer";
};

/** claude = Claude Opus with tools (ANTHROPIC_API_KEY set); demo = a fixed script over the same tools, no AI model;
 *  archil = the teammate's investigator, run on Archil with Gemini through POST /api/fraud/investigate (recipes.ts says for which transaction). */
export type Mode = "claude" | "demo" | "archil";
/** Where a workflow runs: here (Claude or the demo script) or on Archil. */
export type Runner = "local" | "archil";
export type StepInfo = { id: string; title: string; tools: StepTool[] };
export type RecipeInfo = { id: string; title: string; description: string; steps: StepInfo[]; runner: Runner };

export type InvestigationEvent =
  | { type: "start"; runId: string; mode: Mode; model?: string; recipe: RecipeInfo; tx: { id: string; label: string; sample: boolean }; at: string }
  /** A block of the agent's reasoning (summarised by the API in Claude mode, written by the script in demo mode), streamed in pieces.
   *  `label` names who wrote it when that isn't the one agent; `step` is the recipe step it completes (for steps without a tool). */
  | { type: "thought_start"; id: string; kind: "thinking" | "text"; label?: string; step?: string }
  | { type: "thought_delta"; id: string; text: string }
  | { type: "thought_end"; id: string }
  /** The model has started writing a tool call; its input follows in tool_call. */
  | { type: "tool_pending"; id: string; name: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  /** `ms` is left out when the time isn't known (a tool that ran on Archil). */
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string; data?: unknown; ms?: number }
  /** A call that was started (tool_pending) but will never run: the model switched mid-answer, or the answer broke off. */
  | { type: "tool_dropped"; id: string; reason: string }
  /** Something worth a line in the log that is neither a thought nor a tool: a model switch, a nudge, the policy gate. */
  | { type: "notice"; text: string; step?: string }
  | { type: "verdict"; verdict: Verdict }
  | { type: "error"; message: string }
  /** Always the last event. turns and tokens are for Claude mode (model calls, and tokens read and written across them). */
  | { type: "done"; ms: number; toolCalls: number; turns?: number; tokens?: { input: number; output: number }; saved: boolean };

export const VERDICT_LABEL: Record<VerdictKind, string> = {
  fraud_confirmed: "Fraud confirmed",
  false_positive: "False positive",
  inconclusive: "Inconclusive",
};

/** What each tool does, in a few words, for the live view. */
export const TOOL_LABEL: Record<StepTool, string> = {
  get_transaction: "Read the order",
  get_fraud_checks: "Re-run the rule checks",
  get_activity_window: "Look at activity around it",
  get_account_baseline: "Compare with normal behaviour",
  get_policy: "Read the limits and scoring",
  archil_investigate: "Run the investigator on Archil",
  get_fact_sheet: "Read the fact sheet",
  get_history: "Read the order history",
  get_prior_investigations: "Read earlier investigations",
  submit_verdict: "Give the verdict",
};
