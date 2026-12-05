// Archil (partner's account): a disk for the shared agent journal, and sandboxes to run agents.
// Optional: with no settings every Archil step is skipped and the app works as before.
export const archilConfigured = () => Boolean(process.env.ARCHIL_API_KEY && process.env.ARCHIL_DISK);
export const archilRegion = () => process.env.ARCHIL_REGION || "aws-us-east-1";
export const archilDisk = () => process.env.ARCHIL_DISK || "";
