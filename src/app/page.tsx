import TradePanel from "./components/TradePanel";

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-extrabold tracking-tight">Auto Agents Authority</h1>
        <p className="text-zinc-600 dark:text-zinc-300">Paper trading on Alpaca (BTC, ETH). Every order passes a guard written in plain code before it reaches the broker, and every decision is logged to MongoDB.</p>
      </header>
      <TradePanel />
    </main>
  );
}
