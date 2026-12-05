import { connection } from "next/server";
import { start } from "workflow/api";
import { dbConfigured } from "@/lib/db";
import { pinOk } from "@/lib/pin";
import { AskSchema, createTask, listTasks, setTaskRun } from "@/lib/tasks";
import { atlasTaskWorkflow, taskToken } from "@/workflows/atlasTask";

// GET  /api/atlas/tasks          -> recent tasks for Atlas (on Coder) and what happened to each
// POST /api/atlas/tasks {ask?}   -> (PIN) give Atlas a trade task; a Vercel Workflow run waits for its answer
export async function GET() {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: true, tasks: [] });
  return Response.json({ ok: true, tasks: await listTasks(10) });
}

export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const ask = AskSchema.safeParse(body?.ask ?? {});
  if (!ask.success) return Response.json({ ok: false, reason: "bad ask" }, { status: 400 });
  const t = await createTask(ask.data);
  // The pause (hook) exists from the moment the run is admitted, so even an instant answer is kept.
  const run = await start(atlasTaskWorkflow, [t._id], { hook: { token: taskToken(t._id) } });
  await setTaskRun(t._id, run.runId);
  return Response.json({ ok: true, taskId: t._id, runId: run.runId }, { status: 201 });
}
