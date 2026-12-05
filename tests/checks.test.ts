import { describe, expect, it } from "vitest";
import { countByStatus, explain, pathOf, pointsOf, type Check, type Row } from "../src/lib/checks";
import { scoreTransactions, type TxInput } from "../src/lib/fraud";
import { GUARD_RULES } from "../src/lib/guard";

const T0 = Date.parse("2026-12-05T15:00:00Z");
const row = (o: Partial<Row> = {}): Row => ({ at: new Date(T0), decision: "allowed", symbol: "BTC/USD", side: "buy", notional: 25, ...o });
const by = (cs: Check[], id: string) => cs.find((c) => c.id === id)!;
const status = (cs: Check[], group: Check["group"]) => cs.filter((c) => c.group === group).map((c) => c.status);
const step = (s: "approval" | "broker" | "fill", ok: boolean, note: string, wait?: boolean) => ({ step: s, ok, note, ...(wait ? { wait } : {}) });

describe("checks: guard rules", () => {
  it("lists every rule, in the order the guard runs them", () => {
    const cs = explain(row(), []);
    expect(cs.filter((c) => c.group === "guard").map((c) => c.id)).toEqual(GUARD_RULES.map((r) => r.id));
    expect(cs).toHaveLength(7 + 6 + 3);
    expect(new Set(cs.map((c) => c.id)).size).toBe(cs.length);
  });

  it("an allowed buy passes every rule; no-short is skipped because it only checks sells", () => {
    const cs = explain(row(), []);
    expect(status(cs, "guard")).toEqual(["pass", "pass", "pass", "pass", "pass", "skip", "pass"]);
    expect(by(cs, "symbol-allowlist").result).toContain("BTC/USD");
    expect(by(cs, "no-short").result).toMatch(/only sells/i);
  });

  it("an allowed sell passes no-short", () => {
    expect(by(explain(row({ side: "sell" }), []), "no-short").status).toBe("pass");
  });

  it("a block fails its rule with the guard's own reason, and the rules after it are skipped", () => {
    const cs = explain(row({ symbol: "DOGE/USD", decision: "blocked", rule: "symbol-allowlist", reason: "only BTC/USD, ETH/USD may be traded" }), []);
    expect(status(cs, "guard")).toEqual(["fail", "skip", "skip", "skip", "skip", "skip", "skip"]);
    expect(by(cs, "symbol-allowlist")).toMatchObject({ result: "only BTC/USD, ETH/USD may be traded", points: 45, signal: "off-allowlist" });
    expect(by(cs, "side").result).toMatch(/stops at the first rule/i);
  });

  it("rules before the failing one passed", () => {
    const cs = explain(row({ notional: 6000, decision: "blocked", rule: "hard-cap" }), []);
    expect(status(cs, "guard")).toEqual(["pass", "pass", "pass", "pass", "fail", "skip", "skip"]);
    expect(by(cs, "hard-cap").points).toBe(55);
  });

  it("a short sale fails no-short", () => {
    const cs = explain(row({ side: "sell", decision: "blocked", rule: "no-short", reason: "you hold about $120.00" }), []);
    expect(by(cs, "no-short")).toMatchObject({ status: "fail", points: 25 });
    expect(by(cs, "broker-minimum").status).toBe("pass");
  });

  it("a rule this code doesn't know is shown as not recorded, not guessed", () => {
    const cs = explain(row({ decision: "blocked", rule: "made-up-rule" }), []);
    expect(status(cs, "guard").every((s) => s === "skip")).toBe(true);
  });

  it("an order over the limit waits for Face ID, then passes once approved", () => {
    const waiting = explain(row({ notional: 1500, decision: "pending-approval", rule: "needs-approval" }), []);
    expect(by(waiting, "needs-approval").status).toBe("wait");
    const approved = explain(row({ notional: 1500, approvedBy: "Ana" }), []);
    expect(by(approved, "needs-approval")).toMatchObject({ status: "pass" });
    expect(by(approved, "needs-approval").result).toContain("Ana");
  });
});

describe("checks: fraud patterns", () => {
  it("every pattern is listed whether or not it fired", () => {
    const cs = explain(row(), []);
    expect(cs.filter((c) => c.group === "fraud").map((c) => c.id)).toEqual(["large-amount", "very-large", "near-limit", "burst", "probing", "denied"]);
    expect(status(cs, "fraud")).toEqual(["pass", "pass", "pass", "pass", "pass", "skip"]);
  });

  it("flags size, closeness to the cap and just-under-the-line", () => {
    expect(by(explain(row({ notional: 1500 }), []), "large-amount")).toMatchObject({ status: "flag", points: 20 });
    expect(by(explain(row({ notional: 4500 }), []), "very-large")).toMatchObject({ status: "flag", points: 15 });
    expect(by(explain(row({ notional: 950 }), []), "near-limit")).toMatchObject({ status: "flag", points: 20 });
  });

  it("over the cap, closeness to the cap is skipped (the hard-cap rule already counts it)", () => {
    expect(by(explain(row({ notional: 6000 }), []), "very-large").status).toBe("skip");
  });

  it("burst and probing report the counts even when they pass", () => {
    const earlier = [row({ at: new Date(T0 - 30_000) }), row({ at: new Date(T0 - 60_000), decision: "blocked" })];
    const cs = explain(row(), earlier);
    expect(by(cs, "burst")).toMatchObject({ status: "pass" });
    expect(by(cs, "burst").result).toContain("2 other requests");
    expect(by(cs, "probing").result).toContain("1 blocked request");
  });

  it("a denied approval is flagged; any other approval state passes", () => {
    expect(by(explain(row({ approval: "denied" }), []), "denied")).toMatchObject({ status: "flag", points: 30 });
    expect(by(explain(row({ approval: "expired" }), []), "denied")).toMatchObject({ status: "pass" });
  });
});

describe("checks: order path", () => {
  it("passes approval, broker and fill from the recorded steps", () => {
    const cs = explain(row({ path: [step("approval", true, "not needed (up to $1000 is automatic)"), step("broker", true, "sent to Alpaca paper (order a1b2c3d4)"), step("fill", true, "filled 0.000257 at $97250")] }), []);
    expect(status(cs, "path")).toEqual(["pass", "pass", "pass"]);
    expect(by(cs, "broker").result).toBe("Sent to Alpaca paper (order a1b2c3d4).");
  });

  it("a blocked order never reached the path", () => {
    const cs = explain(row({ decision: "blocked", rule: "side" }), []);
    expect(status(cs, "path")).toEqual(["skip", "skip", "skip"]);
    expect(by(cs, "broker").result).toMatch(/guard stopped/i);
  });

  it("a request waiting on Face ID shows the approval as waiting and the rest as not reached yet", () => {
    const cs = explain(row({ notional: 1500, decision: "pending-approval", rule: "needs-approval", path: [step("approval", false, "waiting for an approver's Face ID", true)] }), []);
    expect(status(cs, "path")).toEqual(["wait", "skip", "skip"]);
    expect(by(cs, "broker").result).toMatch(/waiting for Face ID/i);
  });

  it("a broker refusal fails the broker (+10) and skips the fill", () => {
    const cs = explain(row({ decision: "broker-rejected", reason: "insufficient balance", path: [step("approval", true, "not needed"), step("broker", false, "Alpaca refused: insufficient balance")] }), []);
    expect(status(cs, "path")).toEqual(["pass", "fail", "skip"]);
    expect(by(cs, "broker")).toMatchObject({ points: 10, signal: "broker-refused", result: "Insufficient balance." });
  });

  it("an order accepted but not filled yet is waiting, not failed", () => {
    const cs = explain(row({ path: [step("approval", true, "not needed"), step("broker", true, "sent"), step("fill", false, "status accepted")] }), []);
    expect(by(cs, "fill").status).toBe("wait");
  });

  it("pathOf keeps only approval, broker and fill", () => {
    const at = new Date(T0);
    const out = pathOf([
      { at, step: "request", ok: true, note: "r" }, { at, step: "guard", ok: true, note: "g" }, { at, step: "approval", ok: false, note: "a", wait: true },
      { at, step: "broker", ok: true, note: "b" }, { at, step: "fill", ok: true, note: "f" }, { at, step: "logged", ok: true, note: "l" },
    ]);
    expect(out.map((p) => p.step)).toEqual(["approval", "broker", "fill"]);
    expect(out[0].wait).toBe(true);
    expect(pathOf(undefined)).toEqual([]);
  });
});

describe("checks and the score agree", () => {
  it("the score is the points on the checks (capped), and the signals are those checks", () => {
    let i = 0;
    const mk = (secs: number, o: Partial<TxInput>): TxInput => ({ id: `r${i++}`, at: new Date(T0 + secs * 1000), symbol: "BTC/USD", side: "buy", notional: 25, decision: "allowed", steps: [], ...o }) as TxInput;
    const list = scoreTransactions([
      mk(0, { decision: "blocked", rule: "no-short", side: "sell" }), mk(30, { decision: "blocked", rule: "no-short", side: "sell" }),
      mk(60, { symbol: "DOGE/USD", decision: "blocked", rule: "symbol-allowlist" }), mk(90, { notional: 6000, decision: "blocked", rule: "hard-cap" }),
      mk(120, { notional: 1500, decision: "pending-approval", rule: "needs-approval", approval: "denied" }),
    ]);
    list.forEach((t, k) => {
      const cs = explain(t, list.slice(k + 1));   // what the modal does with the table's rows
      expect(Math.min(100, pointsOf(cs))).toBe(t.score);
      expect(cs.filter((c) => c.points).map((c) => c.signal)).toEqual(t.signals.map((s) => s.id));
    });
  });

  it("counts statuses", () => {
    // 6 guard rules pass (no-short skipped), 5 patterns pass (denied skipped), and with no recorded steps the 3 path checks are skipped.
    expect(countByStatus(explain(row(), []))).toEqual({ pass: 11, fail: 0, flag: 0, wait: 0, skip: 5 });
  });
});
