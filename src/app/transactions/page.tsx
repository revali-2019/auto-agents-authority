import TransactionHistory from "../components/TransactionHistory";
import { Band } from "../components/Nav";

export const metadata = { title: "Transactions · Auto Agents Authority" };

export default function TransactionsPage() {
  return (
    <div className="min-h-screen">
      <Band title="Transactions" sub="Every order request on record, with a fraud check: no fraud, possible fraud or likely fraud. Open a row to see each validation it went through and its result." />
      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8">
        <TransactionHistory />
      </main>
    </div>
  );
}
