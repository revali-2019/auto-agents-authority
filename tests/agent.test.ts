import { describe, expect, it } from "vitest";
import { brain, Proposal } from "../src/lib/agent";

describe("agent", () => {
  it("uses the built-in rules when no AI key is set, Claude only when one is", () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(brain()).toBe("rules");
    process.env.ANTHROPIC_API_KEY = "x";
    expect(brain()).toBe("claude");
    delete process.env.ANTHROPIC_API_KEY;
  });
  it("only accepts BTC/ETH and buy/sell/hold proposals", () => {
    expect(Proposal.safeParse({ action: "buy", symbol: "BTC/USD", notional: 20, reason: "x" }).success).toBe(true);
    expect(Proposal.safeParse({ action: "withdraw", symbol: "BTC/USD", notional: 20, reason: "x" }).success).toBe(false);
    expect(Proposal.safeParse({ action: "buy", symbol: "DOGE/USD", notional: 20, reason: "x" }).success).toBe(false);
  });
});
