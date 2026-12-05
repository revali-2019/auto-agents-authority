// Trading is closed unless TRADE_PIN is set and the request carries it. Fails closed.
import { timingSafeEqual } from "node:crypto";
export function pinOk(given: string | null | undefined, expected = process.env.TRADE_PIN): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
