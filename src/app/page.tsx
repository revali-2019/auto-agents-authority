// Placeholder home page until the team picks the use case.
export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 p-8">
      <h1 className="text-4xl font-extrabold tracking-tight">Auto Agents Authority</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-300">
        Agentic Finance Hack, New York, 5 Dec 2026. Agents that act on money by themselves, inside limits enforced in code.
      </p>
      <p className="text-sm text-zinc-500">
        Status: scaffold. Use case being decided. <a className="underline" href="/api/health">/api/health</a> shows the database link.
      </p>
    </main>
  );
}
