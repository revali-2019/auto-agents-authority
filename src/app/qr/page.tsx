import QRPage from "../components/QRPage";
import { Band } from "../components/Nav";

export const metadata = { title: "QR code · Auto Agents Authority" };

export default function QR() {
  return (
    <div className="min-h-screen">
      <Band title="Open on your phone" sub="Scan the code with a phone camera to open the app. Pick the page, then download the PNG or copy the link." />
      <main className="mx-auto max-w-[1400px] px-4 py-8 sm:px-8">
        <QRPage />
      </main>
    </div>
  );
}
