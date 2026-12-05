import { describe, expect, it } from "vitest";
import { explain, pointsOf, type CheckStatus } from "../src/lib/checks";
import { scoreTransactions } from "../src/lib/fraud";
import { GUARD_RULES } from "../src/lib/guard";
import { sampleTransactions } from "../src/lib/sample";

const NOW = Date.parse("2026-12-05T15:05:00Z");
const scored = scoreTransactions(sampleTransactions(NOW));
// What the modal computes for each row: its checks, given the rows older than it.
const all = scored.map((t, k) => ({ t, checks: explain(t, scored.slice(k + 1)) }));
const seen = (group: string, id: string, st: CheckStatus) => all.some(({ checks }) => checks.some((c) => c.group === group && c.id === id && c.status === st));

describe("sample transactions", () => {
  it("are at least 30, each marked as a sample, with unique ids", () => {
    expect(scored.length).toBeGreaterThanOrEqual(30);
    expect(scored.every((t) => t.sample === true)).toBe(true);
    expect(new Set(scored.map((t) => t.id)).size).toBe(scored.length);
  });

  it("cover all three verdicts, several times each", () => {
    for (const k of ["none", "possible", "high"] as const) expect(scored.filter((t) => t.classification === k).length).toBeGreaterThanOrEqual(3);
  });

  it("make every guard rule fail at least once, and one wait for Face ID", () => {
    for (const r of GUARD_RULES) if (r.id !== "needs-approval") expect(seen("guard", r.id, "fail"), `guard rule ${r.id} never fails`).toBe(true);
    expect(seen("guard", "needs-approval", "wait")).toBe(true);
    expect(seen("guard", "needs-approval", "pass")).toBe(true);
  });

  it("flag every fraud pattern at least once, and pass each of them elsewhere", () => {
    for (const id of ["large-amount", "very-large", "near-limit", "burst", "probing", "denied"]) {
      expect(seen("fraud", id, "flag"), `pattern ${id} never flags`).toBe(true);
      expect(seen("fraud", id, "pass") || id === "denied", `pattern ${id} never passes`).toBe(true);
    }
  });

  it("show every outcome on the order path", () => {
    expect(seen("path", "approval", "wait")).toBe(true);
    expect(seen("path", "approval", "pass")).toBe(true);
    expect(seen("path", "broker", "fail")).toBe(true);
    expect(seen("path", "broker", "pass")).toBe(true);
    expect(seen("path", "fill", "wait")).toBe(true);
    expect(seen("path", "fill", "pass")).toBe(true);
    expect(seen("path", "fill", "skip")).toBe(true);
  });

  it("use every check status somewhere", () => {
    const used = new Set(all.flatMap(({ checks }) => checks.map((c) => c.status)));
    expect([...used].sort()).toEqual(["fail", "flag", "pass", "skip", "wait"]);
  });

  it("include people and Atlas, Face ID approvals, a denial and an expiry", () => {
    expect(new Set(scored.map((t) => t.actor))).toEqual(new Set(["human", "agent"]));
    expect(scored.some((t) => t.approvedBy)).toBe(true);
    expect(scored.some((t) => t.approval === "denied")).toBe(true);
    expect(scored.some((t) => t.approval === "expired")).toBe(true);
    expect(scored.some((t) => t.decision === "broker-rejected")).toBe(true);
  });

  it("the modal's checks add up to each row's score", () => {
    for (const { t, checks } of all) expect(Math.min(100, pointsOf(checks)), t.id).toBe(t.score);
  });

  it("are the same on every call within the hour, so the table doesn't jump on refresh", () => {
    const a = JSON.stringify(sampleTransactions(NOW));
    expect(JSON.stringify(sampleTransactions(NOW + 20 * 60_000))).toBe(a);
  });

  it("are all in the past", () => {
    expect(scored.every((t) => new Date(t.at).getTime() < NOW)).toBe(true);
  });
});
