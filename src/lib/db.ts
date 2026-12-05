// MongoDB connection, shared across requests (one client per server instance).
// Not configured = the app still runs; callers check dbConfigured() first.
import { MongoClient, type Db } from "mongodb";

export const dbConfigured = () => Boolean(process.env.MONGODB_URI);
export const dbName = () => process.env.MONGODB_DB || "auto_agents";

const g = globalThis as unknown as { __mongo?: Promise<MongoClient> };

function client(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return Promise.reject(new Error("MONGODB_URI is not set"));
  if (!g.__mongo) {
    g.__mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000, maxPoolSize: 5, appName: "auto-agents-authority" })
      .connect()
      .catch((e) => { g.__mongo = undefined; throw e; }); // retry on the next call
  }
  return g.__mongo;
}

export async function getDb(): Promise<Db> {
  return (await client()).db(dbName());
}

/** Never leak the connection string in an error message. */
export function safeError(e: unknown): string {
  let s = e instanceof Error ? e.message : String(e);
  const uri = process.env.MONGODB_URI;
  if (uri) s = s.split(uri).join("mongodb://***");
  return s.replace(/mongodb(\+srv)?:\/\/[^\s@]+@/g, "mongodb$1://***@");
}
