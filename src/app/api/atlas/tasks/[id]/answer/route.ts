import { resumeHook } from "workflow/api";
import { pinOk } from "@/lib/pin";
import { answerTask, ProposalSchema } from "@/lib/tasks";
import { placeProposal } from "@/lib/taskSteps";
import { taskToken } from "@/workflows/atlasTask";

// POST /api/atlas/tasks/:id/answer (PIN) {action, symbol, notional, reason}
// Atlas's proposal for a task it claimed. Resumes the waiting workflow run; the guard decides.
export async function POST(req: Request, ctx: RouteContext<"/api/atlas/tasks/[id]/answer">) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  const { id } = await ctx.params;
  const p = ProposalSchema.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return Response.json({ ok: false, reason: "proposal must be {action, symbol, notional, reason}" }, { status: 400 });
  const t = await answerTask(id, p.data);
  if (!t) return Response.json({ ok: false, reason: "task not claimed, already answered, or unknown" }, { status: 409 });
  try {
    await resumeHook(taskToken(id), { answered: true });
    return Response.json({ ok: true, taskId: id, runId: t.runId, note: "proposal received; the workflow run takes it through the guard" }, { status: 202 });
  } catch {
    // No run to resume: send the proposal through the same guard directly, so the task never hangs.
    const result = await placeProposal(id);
    return Response.json({ ok: true, taskId: id, runId: t.runId, note: "run not reachable; placed through the guard directly", result }, { status: 200 });
  }
}
