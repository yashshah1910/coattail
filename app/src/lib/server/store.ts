/**
 * A tiny JSON store for profiles and comments. Good enough for a single server and the local demo;
 * a real deployment would swap this for a database. Every record is wallet-signed, so the store
 * is a cache of signed messages, not a source of trust.
 */
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { READ_ONLY_MESSAGE, SNAPSHOT } from "@/lib/snapshot";
import type { Comment, StoredProfile } from "@/lib/social";
import seeded from "@/snapshot/social.json";

const DIR = process.env.COATTAIL_DATA_DIR || path.join(process.cwd(), ".data");

type Db = { profiles: Record<string, StoredProfile>; comments: Record<string, Comment[]> };

// Next bundles each route separately, so several copies of this module can run in one server.
// Re-read the file whenever it changed on disk, so a write through one route is seen by all.
let cache: Db | null = null;
let cachedMtime = -1;
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<Db> {
  if (SNAPSHOT) return seeded as unknown as Db;
  const file = path.join(DIR, "social.json");
  let mtime = 0;
  try {
    mtime = (await stat(file)).mtimeMs;
  } catch {
    mtime = 0;
  }
  if (cache && mtime === cachedMtime) return cache;
  try {
    cache = JSON.parse(await readFile(file, "utf8")) as Db;
  } catch {
    cache = { profiles: {}, comments: {} };
  }
  cachedMtime = mtime;
  return cache;
}

async function save(db: Db) {
  await mkdir(DIR, { recursive: true });
  const tmp = path.join(DIR, `social.${process.pid}.tmp`);
  await writeFile(tmp, JSON.stringify(db));
  await rename(tmp, path.join(DIR, "social.json"));
}

/** Serialize writes so two requests can't overwrite each other's changes. */
function mutate<T>(fn: (db: Db) => T): Promise<T> {
  if (SNAPSHOT) return Promise.reject(new Error(READ_ONLY_MESSAGE));
  const run = queue.then(async () => {
    const db = await load();
    const out = fn(db);
    await save(db);
    return out;
  });
  queue = run.catch(() => undefined);
  return run;
}

export async function getProfile(vault: string): Promise<StoredProfile | null> {
  return (await load()).profiles[vault] ?? null;
}

export function putProfile(p: StoredProfile): Promise<void> {
  return mutate((db) => {
    db.profiles[p.vault] = p;
  });
}

export function markVerified(vault: string, kind: "x" | "telegram", proofUrl: string): Promise<StoredProfile | null> {
  return mutate((db) => {
    const p = db.profiles[vault];
    if (!p) return null;
    p.verified = { ...p.verified, [kind]: proofUrl };
    return p;
  });
}

export async function listComments(vault: string): Promise<Comment[]> {
  return (await load()).comments[vault] ?? [];
}

export function addComment(c: Comment): Promise<void> {
  return mutate((db) => {
    const list = (db.comments[c.vault] ??= []);
    list.push(c);
    if (list.length > 500) list.splice(0, list.length - 500);
  });
}

export async function allProfiles(): Promise<Record<string, StoredProfile>> {
  return (await load()).profiles;
}
