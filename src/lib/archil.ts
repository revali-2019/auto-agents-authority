// Archil (partner's account): a disk for the shared agent journal, and one-shot exec for the fraud agent.
// Optional: with no settings every Archil step is skipped and the app works as before.
// API keys are regional. The fraud route writes the case with the S3-compatible API (Bearer API key)
// and runs the investigation with POST /api/disks/{id}/exec.
export const archilConfigured = () => Boolean(process.env.ARCHIL_API_KEY && process.env.ARCHIL_DISK);
export const archilRegion = () => process.env.ARCHIL_REGION || "aws-us-east-1";
export const archilDisk = () => process.env.ARCHIL_DISK || "";

const HOSTS: Record<string, { control: string; s3: string }> = {
  "aws-us-east-1": { control: "https://control.green.us-east-1.aws.prod.archil.com", s3: "https://s3.green.us-east-1.aws.prod.archil.com" },
  "aws-us-west-2": { control: "https://control.green.us-west-2.aws.prod.archil.com", s3: "https://s3.green.us-west-2.aws.prod.archil.com" },
  "aws-eu-west-1": { control: "https://control.green.eu-west-1.aws.prod.archil.com", s3: "https://s3.green.eu-west-1.aws.prod.archil.com" },
  "gcp-us-central1": { control: "https://control.blue.us-central1.gcp.prod.archil.com", s3: "https://s3.blue.us-central1.gcp.prod.archil.com" },
};

function hosts() {
  const h = HOSTS[archilRegion()];
  if (!h) throw new Error(`Unknown ARCHIL_REGION "${archilRegion()}"`);
  return h;
}

function objectUrl(key: string) {
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  return `${hosts().s3}/${archilDisk()}/${encoded}`;
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${process.env.ARCHIL_API_KEY}` };
}

export async function archilPut(key: string, body: string, contentType: string) {
  const res = await fetch(objectUrl(key), { method: "PUT", headers: { ...authHeaders(), "content-type": contentType }, body, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Archil put ${key} failed: HTTP ${res.status}`);
}

export async function archilGet(key: string): Promise<string | null> {
  const res = await fetch(objectUrl(key), { headers: authHeaders(), signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Archil get ${key} failed: HTTP ${res.status}`);
  return res.text();
}

export type ArchilExec = { exitCode: number; stdout: string; stderr: string };

export async function archilExec(command: string): Promise<ArchilExec> {
  const res = await fetch(`${hosts().control}/api/disks/${archilDisk()}/exec`, {
    method: "POST",
    headers: { ...authHeaders(), "content-type": "application/json" },
    body: JSON.stringify({
      command,
      baseImage: "node:24-bookworm",
      network: { egress: { default: "deny", allow: ["generativelanguage.googleapis.com"] } },
    }),
    signal: AbortSignal.timeout(170000),
  });
  const json = await res.json().catch(() => ({})) as { success?: boolean; error?: string; data?: ArchilExec };
  if (!res.ok || json.success === false || !json.data) throw new Error(json.error || `Archil exec failed: HTTP ${res.status}`);
  return json.data;
}
