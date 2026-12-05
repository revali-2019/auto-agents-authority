import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// "@/..." as in tsconfig, so a test can load a route handler (tests/archil.test.ts runs POST /api/fraud/investigate).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/**/*.test.ts"] },
});
