"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** A QR code for `value`, drawn as SVG in the browser (dark on white so phones read it in dark mode too). */
export default function QR({ value, size = 200, label }: { value: string; size?: number; label?: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0b1f4b", light: "#ffffff" } })
      .then((s) => { if (live) setSvg(s); })
      .catch(() => {});
    return () => { live = false; };
  }, [value]);
  return (
    <figure className="inline-flex flex-col items-center gap-2">
      <div role="img" aria-label={label ?? `QR code for ${value}`} className="rounded-lg bg-white p-2" style={{ width: size, height: size }}
        dangerouslySetInnerHTML={{ __html: svg }} />
      {label && <figcaption className="text-center text-sm text-mute">{label}</figcaption>}
    </figure>
  );
}

/** Download a PNG of the QR for `url` (for slides or printing). */
export async function downloadQR(url: string, name = "qr") {
  const data = await QRCode.toDataURL(url, { width: 1024, margin: 2, errorCorrectionLevel: "M", color: { dark: "#0b1f4b", light: "#ffffff" } });
  const a = document.createElement("a");
  a.href = data;
  a.download = `${name}.png`;
  a.click();
}

/** "Open on phone" button: shows a QR of this page's address. */
export function PhoneQR() {
  const [url, setUrl] = useState<string | null>(null);
  return (
    <>
      <button onClick={() => setUrl(window.location.origin + window.location.pathname)}
        className="flex min-h-11 items-center rounded-lg px-4 text-sm font-bold text-navy-ink hover:bg-white/10">
        Open on phone
      </button>
      {url && (
        <div role="dialog" aria-modal="true" aria-label="Scan to open on your phone" onClick={() => setUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div onClick={(e) => e.stopPropagation()} className="rounded-2xl bg-page p-6 text-center text-ink shadow-xl">
            <h2 className="font-display text-xl font-extrabold">Scan with your phone camera</h2>
            <div className="mt-4"><QR value={url} size={260} label={url} /></div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button onClick={() => downloadQR(url)} className="min-h-11 rounded-lg bg-panel font-bold text-ink">Download PNG</button>
              <a href="/qr" className="flex min-h-11 items-center justify-center rounded-lg bg-panel font-bold text-ink">Full screen</a>
            </div>
            <button onClick={() => setUrl(null)} className="mt-2 min-h-11 w-full rounded-lg bg-navy font-bold text-white">Close</button>
          </div>
        </div>
      )}
    </>
  );
}
