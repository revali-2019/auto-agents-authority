// Recipes: the investigation workflows. A recipe says which steps the agent goes through, which read-only tools it may use,
// and how to weigh what it finds. recipeFor() picks the first recipe whose appliesTo() matches the flagged transaction.
//
// To add a workflow (say, one for orders an approver denied): write a Recipe, put it BEFORE the general one in RECIPES,
// and make appliesTo() match only the transactions it is for. Its steps drive the live view's checklist (a step is done
// once one of its tools has returned), its instructions go into Claude's system prompt, and demo mode walks its steps in order.
//
// A recipe with runner "archil" doesn't run here: the case goes to the teammate's investigator on Archil (POST /api/fraud/investigate,
// agents/fraud/investigate.mjs), and archil.ts turns its answer into the same live view. Its steps are that investigator's stages.
import type { ScoredTx } from "../fraud";
import type { RecipeInfo, StepInfo, ToolName } from "./types";

type RecipeBase = {
  id: string;
  title: string;
  description: string;
  /** Which flagged transactions this workflow is for. */
  appliesTo: (tx: ScoredTx) => boolean;
  steps: StepInfo[];
};

/** Runs here: Claude (with a key) or the demo script, over the read-only tools in tools.ts. */
export type LocalRecipe = RecipeBase & {
  runner?: "local";
  /** The read-only tools this workflow may call (submit_verdict is always available). */
  tools: ToolName[];
  /** The workflow as Claude reads it: the steps and how to weigh the evidence. */
  instructions: string;
  /** How hard Claude thinks (output_config.effort). Higher is slower and costs more. */
  effort: "low" | "medium" | "high";
};

/** Runs on Archil: the teammate's investigator picks its own tools and prompts; this side only builds the case and reads the answer. */
export type ArchilRecipe = RecipeBase & { runner: "archil" };

export type Recipe = LocalRecipe | ArchilRecipe;

/** The one transaction whose case goes to the Archil investigator today: Atlas's $2,500 ETH buy that an approver denied.
 *  Everything else keeps the local workflow. To send more there, widen ARCHIL_REVIEW.appliesTo. */
export const ARCHIL_TX_ID = "sample-20";

export const ARCHIL_REVIEW: ArchilRecipe = {
  id: "archil-investigator",
  title: "Archil fraud investigator",
  description: "The teammate's investigator (agents/fraud/investigate.mjs). It runs on Archil in a one-shot microVM: three tools read the case file, then Gemini writes a memo, names a pattern and proposes a decision. A code policy gate can only tighten that proposal. It never places or releases an order.",
  runner: "archil",
  appliesTo: (tx) => tx.id === ARCHIL_TX_ID && tx.classification !== "none",
  steps: [
    { id: "archil", title: "Run on Archil", tools: ["archil_investigate"] },
    { id: "history", title: "Read the history", tools: ["get_fact_sheet", "get_history", "get_prior_investigations"] },
    { id: "pattern", title: "Name the pattern", tools: [] },
    { id: "propose", title: "Propose a decision", tools: [] },
    { id: "gate", title: "Policy gate", tools: ["submit_verdict"] },
  ],
};

export const GENERAL_REVIEW: LocalRecipe = {
  id: "general-review",
  title: "General fraud review",
  description: "The default workflow for any flagged transaction: read it, re-check the rules, look at what happened around it, compare it with normal, then decide.",
  appliesTo: (tx) => tx.classification !== "none",
  steps: [
    { id: "read", title: "Read the order", tools: ["get_transaction"] },
    { id: "rules", title: "Re-check the rules", tools: ["get_fraud_checks", "get_policy"] },
    { id: "around", title: "Check nearby activity", tools: ["get_activity_window"] },
    { id: "normal", title: "Compare with normal", tools: ["get_account_baseline"] },
    { id: "decide", title: "Give a verdict", tools: ["submit_verdict"] },
  ],
  tools: ["get_transaction", "get_fraud_checks", "get_policy", "get_activity_window", "get_account_baseline"],
  effort: "medium",
  instructions: `Workflow: General fraud review.
1. Read the order with get_transaction: who sent it, what it asked for, and how far it got.
2. Re-check the rules with get_fraud_checks to see which warning signs make up the score. Call get_policy if you need to know what a limit allows or what a signal means.
3. Look at activity around it with get_activity_window. Start with 60 minutes before and after, and widen the window if a pattern might be longer. Look for runs of blocked requests, bursts, and repeated attempts near a limit.
4. Compare it with normal using get_account_baseline (72 hours is a good start): is the size or the behaviour unusual for this account?
5. Decide, and call submit_verdict once.

How to weigh the evidence:
- Points to a false positive: a person approved it with Face ID and it went through normally; the trading agent proposed it for a stated market reason and the approval step stopped it; a one-off slip (a typo, an odd value) with nothing suspicious around it.
- Points to fraud: several blocked requests in a few minutes that try different limits; repeated attempts over the hard cap; a large order that an approver denied with nothing that explains it.
- A run of malformed requests and nothing else could be someone testing the API or a broken client; if nothing tells them apart, say inconclusive and name what a person should check.
- Nothing was traded is not by itself a reason to call it a false positive: an attempt that the guard stopped can still be fraud.`,
};

export const RECIPES: Recipe[] = [ARCHIL_REVIEW, GENERAL_REVIEW];

/** The workflow for this transaction, or undefined when there is nothing to investigate (it isn't flagged). */
export const recipeFor = (tx: ScoredTx): Recipe | undefined => RECIPES.find((r) => r.appliesTo(tx));

export const recipeInfo = (r: Recipe): RecipeInfo => ({ id: r.id, title: r.title, description: r.description, steps: r.steps, runner: r.runner ?? "local" });
