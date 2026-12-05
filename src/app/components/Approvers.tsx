"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { startRegistration } from "@simplewebauthn/browser";
import QR from "./QR";

// The 4 approvers: who is registered, invite links, and (when opened from an invite link) registering this device.
type Row = { id: string; name: string; createdAt: string };
const PIN_KEY = "aaa-trade-pin";

export default function Approvers() {
  const invite = useSearchParams().get("invite");
  const [rows, setRows] = useState<Row[]>([]);
  const [max, setMax] = useState(4);
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState(false);

  const load = () => fetch("/api/approvers", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (j?.approvers) { setRows(j.approvers); setMax(j.max); } }).catch(() => {});
  useEffect(() => {
    let live = true;
    fetch("/api/approvers", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live && j?.approvers) { setRows(j.approvers); setMax(j.max); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  const makeInvite = async () => {
    setBusy(true); setMsg(null); setLink(null);
    let p = pin;
    try { if (pin) localStorage.setItem(PIN_KEY, pin); else p = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    const j = await (await fetch("/api/approvers/invite", { method: "POST", headers: { "content-type": "application/json", "x-trade-pin": p }, body: JSON.stringify({ name }) })).json().catch(() => ({}));
    if (j.ok) { setLink(j.link); setName(""); } else setMsg({ tone: "bad", text: j.reason ?? "Could not create invite" });
    setBusy(false);
  };

  const register = async () => {
    setBusy(true); setMsg(null);
    try {
      const o = await (await fetch("/api/approvers/register/options", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invite }) })).json();
      if (!o.ok) throw new Error(o.reason);
      const response = await startRegistration({ optionsJSON: o.options });
      const v = await (await fetch("/api/approvers/register/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invite, flowId: o.flowId, response }) })).json();
      if (!v.ok) throw new Error(v.reason);
      setRegistered(true);
      setMsg({ tone: "good", text: `Done. ${v.name}, your Face ID is now an approver. Keep this page: approval requests appear below.` });
      load();
    } catch (e) {
      const err = e as Error;
      setMsg({ tone: "bad", text: err.name === "NotAllowedError" ? "Face ID cancelled." : err.name === "InvalidStateError" ? "This device is already registered as an approver." : err.message });
    }
    setBusy(false);
  };

  const remove = async (r: Row) => {
    if (!window.confirm(`Remove ${r.name} as an approver?`)) return;
    let p = pin;
    try { if (!p) p = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    const j = await (await fetch(`/api/approvers/${encodeURIComponent(r.id)}`, { method: "DELETE", headers: { "x-trade-pin": p } })).json().catch(() => ({}));
    setMsg(j.ok ? { tone: "good", text: `${r.name} removed.` } : { tone: "bad", text: j.reason ?? "Could not remove" });
    load();
  };

  const copy = async () => { try { if (link) await navigator.clipboard.writeText(link); setMsg({ tone: "good", text: "Link copied. Send it to the approver; it works once, for 24 hours." }); } catch { setMsg({ tone: "bad", text: "Copy failed; select the link and copy it." }); } };

  return (
    <section className="space-y-4">
      {invite && !registered && (
        <div className="rounded-xl border-2 border-navy p-4">
          <h2 className="font-display text-xl font-extrabold">Register your Face ID as an approver</h2>
          <p className="mt-1 text-sm text-mute">Do this on your own phone. Your face never leaves the phone; the site only stores a public key.</p>
          <button disabled={busy} onClick={register} className="mt-3 min-h-12 w-full rounded-lg bg-navy font-bold text-white disabled:opacity-50 sm:w-auto sm:px-6">{busy ? "Waiting for Face ID…" : "Register Face ID"}</button>
        </div>
      )}
      {msg && <p className={`pop font-semibold ${msg.tone === "good" ? "text-green" : "text-magenta"}`}>{msg.text}</p>}

      <div className="rounded-xl border border-rule bg-panel p-4">
        <h2 className="font-display text-xl font-extrabold">Approvers <span className="text-base font-normal text-mute">{rows.length} of {max}</span></h2>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {Array.from({ length: max }).map((_, i) => {
            const r = rows[i];
            return (
              <li key={i} className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 ${r ? "border-green bg-page" : "border-dashed border-rule"}`}>
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${r ? "bg-green text-white" : "bg-rule text-mute"}`}>{r ? "✓" : i + 1}</span>
                <span className={`flex-1 ${r ? "font-semibold" : "text-mute"}`}>{r ? r.name : "open seat"}</span>
                {r && <button onClick={() => remove(r)} className="min-h-11 px-2 text-sm text-mute underline">Remove</button>}
              </li>
            );
          })}
        </ul>
        {rows.length < max && (
          <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
            <label className="text-sm font-semibold" htmlFor="appr-name">Approver name
              <input id="appr-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Felipe" className="mt-1 w-full rounded-lg border border-rule bg-page px-3 py-2 text-base" />
            </label>
            <label className="text-sm font-semibold" htmlFor="appr-pin">Trade PIN
              <input id="appr-pin" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="saved" className="mt-1 w-full rounded-lg border border-rule bg-page px-3 py-2 text-base" />
            </label>
            <button disabled={busy || !name.trim()} onClick={makeInvite} className="min-h-11 self-end rounded-lg bg-navy px-4 font-bold text-white disabled:opacity-50">Make invite link</button>
          </div>
        )}
        {link && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-page p-3">
            <code className="min-w-0 flex-1 text-sm">{link}</code>
            <button onClick={copy} className="min-h-11 rounded-lg border border-rule px-3 text-sm font-bold">Copy</button>
          </div>
        )}
        {link && (
          <div className="mt-3 flex justify-center">
            <QR value={link} size={220} label="Approver: scan this with your phone camera, then tap Register Face ID." />
          </div>
        )}
      </div>
    </section>
  );
}
