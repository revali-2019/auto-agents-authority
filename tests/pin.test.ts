import { describe, expect, it } from "vitest";
import { pinOk } from "../src/lib/pin";
describe("trade PIN", () => {
  it("fails closed when no PIN is configured", () => { expect(pinOk("1234", undefined)).toBe(false); expect(pinOk("", "")).toBe(false); });
  it("needs an exact match", () => {
    expect(pinOk("1234", "1234")).toBe(true);
    expect(pinOk("12345", "1234")).toBe(false);
    expect(pinOk(null, "1234")).toBe(false);
  });
});
