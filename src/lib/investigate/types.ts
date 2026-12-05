// Shared by the server (the investigator) and the browser (the live view): types and labels only, no I/O.
// The investigation streams these events as NDJSON, one per line, from POST /api/investigate. See design.md.

/** The read-only tools an investigation may call. None of them can place, approve, block or change anything. */
export type ToolName = "get_transaction" | "get_fraud_checks" | "get_activity_window" | "get_account_baseline" | "get_policy";
/** What a recipe step can point at: a read-only tool, or the final verdict. */
export type StepTool = ToolName | "submit_verdict";

export type VerdictKind = "fraud_confirmed" | "false_positive" | "inconclusive";
export type Confidence = "low" | "medium" | "high";
export type Evidence = { finding: string; points_to: "fraud" | "legitimate" | "neutral" };
export type Verdict = {
  verdict: VerdictKind;
  confidence: Confidence;
  summary: string;            // two or three plain sentences
  evidence: Evidence[];
  recommended_action: string; // what a person should do next
};

/** claude = Claude Opus with tools (ANTHROPIC_API_KEY set); demo = a fixed script over the same tools, no AI model. */
export type Mode = "claude" | "demo";
export type StepInfo = { id: string; title: string; tools: StepTool[] };
export type RecipeInfo = { id: string; title: string; description: string; steps: StepInfo[] };

export type InvestigationEvent =
  | { type: "start"; runId: string; mode: Mode; model?: string; recipe: RecipeInfo; tx: { id: string; label: string; sample: boolean }; at: string }
  /** A block of the agent's reasoning (summarised by the API in Claude mode, written by the script in demo mode), streamed in pieces. */
  | { type: "thought_start"; id: string; kind: "thinking" | "text" }
  | { type: "thought_delta"; id: string; text: string }
  | { type: "thought_end"; id: string }
  /** The model has started writing a tool call; its input follows in tool_call. */
  | { type: "tool_pending"; id: string; name: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string; data?: unknown; ms: number }
  /** A call that was started (tool_pending) but will never run: the model switched mid-answer, or the answer broke off. */
  | { type: "tool_dropped"; id: string; reason: string }
  /** Something worth a line in the log that is neither a thought nor a tool: a model switch, a nudge. */
  | { type: "notice"; text: string }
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
  submit_verdict: "Give the verdict",
};
