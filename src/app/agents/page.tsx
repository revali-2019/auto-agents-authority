import AgentHistory from "../components/AgentHistory";
import { Band } from "../components/Nav";

export const metadata = { title: "Agent history · Auto Agents Authority" };

export default function AgentsPage() {
  return (
    <div className="min-h-screen">
      <Band title="Agent history" sub="Every time Atlas was asked to trade: what it proposed, its reason in its own words, and what the guard or the approvers did." />
      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8">
        <AgentHistory />
      </main>
    </div>
  );
}
