"use client";
import { useEffect, useState } from "react";
import QR, { downloadQR } from "./QR";

const PAGES = [
  { path: "/", label: "Home" },
  { path: "/trading", label: "Trading" },
  { path: "/payments", label: "Payments B2B" },
  { path: "/approve", label: "Approvals" },
  { path: "/agents", label: "Agent history" },
  { path: "/transactions", label: "Transactions" },
];

/** /qr: one big QR to put on the projector or print, with a page picker, Download PNG and Copy link. */
export default function QRPage() {
  const [origin, setOrigin] = useState("");
  const [path, setPath] = useState("/");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOrigin(window.location.origin), 0);
    return () => clearTimeout(t);
  }, []);
  const url = origin + path;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
  };
  return (
    <div className="flex flex-col items-center gap-5 text-center">
      <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Which page">
        {PAGES.map((p) => (
          <button key={p.path} onClick={() => setPath(p.path)} aria-pressed={path === p.path}
            className={`min-h-11 rounded-lg px-4 text-sm font-bold ${path === p.path ? "bg-navy text-white" : "bg-panel text-ink"}`}>
            {p.label}
          </button>
        ))}
      </div>
      {origin && <QR value={url} size={360} label={url} />}
      <div className="flex flex-wrap justify-center gap-2">
        <button onClick={() => downloadQR(url, `auto-agents${path === "/" ? "" : path.replace("/", "-")}`)}
          className="min-h-11 rounded-lg bg-navy px-5 font-bold text-white">Download PNG</button>
        <button onClick={copy} className="min-h-11 rounded-lg bg-panel px-5 font-bold text-ink">{copied ? "Copied" : "Copy link"}</button>
      </div>
      <p className="max-w-md text-sm text-mute">Point a phone camera at the code. Put this page on the projector during the demo, or download the PNG for a slide.</p>
    </div>
  );
}
