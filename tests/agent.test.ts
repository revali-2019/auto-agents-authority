import { describe, expect, it } from "vitest";
import { decide, Proposal } from "../src/lib/agent";

describe("agent", () => {
  it("refuses to run without a Claude key (no broker call is made)", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const d = await decide();
    expect(d.ok).toBe(false);
  });
  it("only accepts BTC/ETH and buy/sell/hold proposals", () => {
    expect(Proposal.safeParse({ action: "buy", symbol: "BTC/USD", notional: 20, reason: "x" }).success).toBe(true);
    expect(Proposal.safeParse({ action: "withdraw", symbol: "BTC/USD", notional: 20, reason: "x" }).success).toBe(false);
    expect(Proposal.safeParse({ action: "buy", symbol: "DOGE/USD", notional: 20, reason: "x" }).success).toBe(false);
  });
});
