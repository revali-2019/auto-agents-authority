import { Suspense } from "react";
import Approvals from "../components/Approvals";
import Approvers from "../components/Approvers";
import B2BApprovals from "../components/B2BApprovals";
import { Band } from "../components/Nav";

export const metadata = { title: "Approvals · Auto Agents Authority" };

export default function ApprovePage() {
  return (
    <div className="min-h-screen">
      <Band title="Approvals" sub="Trades over $1,000 and B2B payments over $10,000 wait for a person. Any one of the four approvers releases one with Face ID on their own phone." />
      <main className="mx-auto grid max-w-[1400px] gap-8 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-8"><Approvals /><B2BApprovals /></div>
        <Suspense fallback={null}><Approvers /></Suspense>
      </main>
    </div>
  );
}
