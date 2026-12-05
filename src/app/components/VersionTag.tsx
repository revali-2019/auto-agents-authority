import Link from "next/link";
import { COMMIT, CURRENT } from "@/release";

/** "v0.8.1 · abc1234" in the top bar; opens What's new. */
export default function VersionTag() {
  return (
    <Link href="/changelog" title="What's new in this version"
      className="tnum rounded-full bg-white/10 px-3 py-1 text-sm text-navy-ink hover:bg-white/20">
      v{CURRENT.version} · {COMMIT}
    </Link>
  );
}
