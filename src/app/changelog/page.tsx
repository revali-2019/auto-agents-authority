import { Band } from "../components/Nav";
import { COMMIT, RELEASES } from "@/release";

export const metadata = { title: "What's new · Auto Agents Authority" };

export default function Changelog() {
  return (
    <div className="min-h-screen">
      <Band title="What's new" sub="Every production deploy: its version, what changed, and why it matters." />
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-8">
        {RELEASES.map((r, i) => (
          <article key={r.version} className={`rounded-xl p-4 ${i === 0 ? "border-2 border-navy" : "border border-rule bg-panel"}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-xl font-extrabold">v{r.version}</h2>
              <span className="text-sm text-mute">{r.date}{i === 0 ? ` · live now · build ${COMMIT}` : ""}</span>
            </div>
            <p className="mt-1 font-semibold">{r.title}</p>
            <p className="mt-1 text-mute">{r.summary}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {r.changes.map((c) => <li key={c}>{c}</li>)}
            </ul>
          </article>
        ))}
      </main>
    </div>
  );
}
