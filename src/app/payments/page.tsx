import Payments from "../components/Payments";
import { Band } from "../components/Nav";

export const metadata = { title: "Payments B2B · Auto Agents Authority" };

export default function PaymentsPage() {
  return (
    <div className="min-h-screen">
      <Band title="Payments B2B" sub="Zhen LLC in the middle: vendors we pay on the left, clients who pay us on the right. Three agents decide when to pay and how to receive; the guard has the final word. Simulated money, resettable." />
      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-8">
        <Payments />
      </main>
    </div>
  );
}
