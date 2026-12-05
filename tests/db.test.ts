import { afterEach, describe, expect, it } from "vitest";
import { dbConfigured, safeError } from "../src/lib/db";

describe("db helpers", () => {
  afterEach(() => { delete process.env.MONGODB_URI; });
  it("reports not configured without MONGODB_URI", () => {
    delete process.env.MONGODB_URI;
    expect(dbConfigured()).toBe(false);
  });
  it("never leaks credentials in error text", () => {
    process.env.MONGODB_URI = "mongodb+srv://user:secret@cluster0.example.net/x";
    expect(safeError(new Error("failed mongodb+srv://user:secret@cluster0.example.net/x"))).not.toContain("secret");
    expect(safeError(new Error("bad mongodb+srv://a:b@host"))).not.toContain("a:b");
  });
});
