import { nextLab, yearAtMost, type WorkRow } from "./model";
import { judgeRestore } from "./restore";

const DB_NAME = "boon-ledger";
const STORE = "rows";
const FILE_STORE = "files";
const META_STORE = "meta";
const BACKUP_AT_KEY = "boon-ledger-backup-at";
const DRILL_KEY = "boon-ledger-recovery-drill";
const BACKUP_GAP = 24 * 60 * 60 * 1000;
const DRILL_GAP = 7 * 24 * 60 * 60 * 1000;
const JOURNAL_KEY = "boon-ledger-journal-v1";
const META_KEY = "boon-ledger-meta";
const OLD_YEAR_KEY = "boon-ledger-drop-through-2567";

let queue: Promise<void> = Promise.resolve();
let changed = false;
let baseline = new Map<string, string>();

type Journal = { upserts: Record<string, WorkRow>; deleted: string[] };

function emptyJournal(): Journal {
  return { upserts: {}, deleted: [] };
}

function readJournal(): Journal {
  if (typeof localStorage === "undefined") return emptyJournal();
  try {
    const raw = localStorage.getItem(JOURNAL_KEY);
    if (!raw) return emptyJournal();
    const parsed = JSON.parse(raw) as Partial<Journal>;
    return {
      upserts: parsed.upserts ?? {},
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
    };
  } catch {
    return emptyJournal();
  }
}

function writeJournal(journal: Journal) {
  localStorage.setItem(JOURNAL_KEY, JSON.stringify(journal));
}

export function applyJournal(rows: WorkRow[]) {
  const journal = readJournal();
  const gone = new Set(journal.deleted);
  const extras = Object.values(journal.upserts).filter((row) => !gone.has(row.id) && !rows.some((item) => item.id === row.id));
  const kept = rows
    .filter((row) => !gone.has(row.id))
    .map((row) => journal.upserts[row.id] ?? row);
  return [...extras, ...kept];
}

export function readLedgerMeta(): { n: number; yy: string } | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(META_KEY) || "") as { n?: unknown; yy?: unknown };
    if (typeof parsed.n !== "number" || typeof parsed.yy !== "string") return null;
    return { n: parsed.n, yy: parsed.yy };
  } catch {
    return null;
  }
}

function writeLedgerMeta(rows: WorkRow[]) {
  if (typeof localStorage === "undefined" || !rows.length) return;
  localStorage.setItem(META_KEY, JSON.stringify(nextLab(rows)));
}

export function stampLedger(rows: WorkRow[]) {
  writeLedgerMeta(rows);
}

export function oldYearsDropDone() {
  return typeof localStorage !== "undefined" && localStorage.getItem(OLD_YEAR_KEY) === "1";
}

export function markOldYearsDrop() {
  localStorage.setItem(OLD_YEAR_KEY, "1");
}

export function withoutOldYears(rows: WorkRow[]) {
  if (oldYearsDropDone()) return { rows, removed: 0 };
  const kept = rows.filter((row) => !yearAtMost(row, 2567));
  try {
    const journal = readJournal();
    const gone = new Set(journal.deleted);
    for (const row of rows) {
      if (yearAtMost(row, 2567)) gone.add(row.id);
    }
    for (const [id, row] of Object.entries(journal.upserts)) {
      if (yearAtMost(row, 2567)) {
        gone.add(id);
        delete journal.upserts[id];
      }
    }
    journal.deleted = [...gone];
    writeJournal(journal);
  } catch {
    return { rows: kept, removed: rows.length - kept.length };
  }
  return { rows: kept, removed: rows.length - kept.length };
}

export function noteBaseline(rows: WorkRow[]) {
  writeLedgerMeta(rows);
  baseline = new Map(rows.map((row) => [row.id, JSON.stringify(row)]));
}

function remember(rows: WorkRow[]) {
  const journal = readJournal();
  const seen = new Set(rows.map((row) => row.id));
  if (baseline.size) {
    for (const id of baseline.keys()) {
      if (!seen.has(id)) journal.deleted.push(id);
    }
  }
  journal.deleted = [...new Set(journal.deleted)];
  for (const row of rows) {
    journal.deleted = journal.deleted.filter((id) => id !== row.id);
    const prev = baseline.get(row.id);
    const now = JSON.stringify(row);
    if (baseline.size === 0) {
      if (row.id.startsWith("n")) journal.upserts[row.id] = row;
    } else if (prev !== now) journal.upserts[row.id] = row;
  }
  for (const id of journal.deleted) delete journal.upserts[id];
  writeJournal(journal);
  baseline = new Map(rows.map((row) => [row.id, JSON.stringify(row)]));
  writeLedgerMeta(rows);
}

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(FILE_STORE)) db.createObjectStore(FILE_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readKey(db: IDBDatabase, key: string) {
  return new Promise<WorkRow[] | null>((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    request.onsuccess = () => resolve((request.result as WorkRow[] | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

function putRows(db: IDBDatabase, key: string, rows: WorkRow[]) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(rows, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("abort"));
  });
}

function deleteKey(db: IDBDatabase, key: string) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("abort"));
  });
}

function readRows(db: IDBDatabase) {
  return readKey(db, "latest");
}

function writeRows(db: IDBDatabase, rows: WorkRow[]) {
  return putRows(db, "latest", rows);
}

function enqueue<T>(job: () => Promise<T>) {
  const run = queue.then(job, job);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function loadLedger(): Promise<WorkRow[] | null> {
  try {
    const db = await openDb();
    const latest = await readRows(db);
    if (latest?.length) return latest;
    return await readKey(db, "backup");
  } catch {
    return null;
  }
}

export function readBackupInfo(): { at: string; count: number } | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(BACKUP_AT_KEY) || "") as { at?: unknown; count?: unknown };
    if (typeof parsed.at !== "string" || typeof parsed.count !== "number") return null;
    return { at: parsed.at, count: parsed.count };
  } catch {
    return null;
  }
}

function backupDue() {
  const info = readBackupInfo();
  if (!info) return true;
  const at = Date.parse(info.at);
  return !Number.isFinite(at) || Date.now() - at >= BACKUP_GAP;
}

function rememberBackup(count: number) {
  const at = new Date().toISOString();
  localStorage.setItem(BACKUP_AT_KEY, JSON.stringify({ at, count }));
  return { at, count };
}

async function keepBackup(db: IDBDatabase, rows: WorkRow[]) {
  if (!rows.length) return readBackupInfo();
  const info = readBackupInfo();
  if (info && !backupDue() && rows.length < info.count) return info;
  await putRows(db, "backup", rows);
  return rememberBackup(rows.length);
}

export function backupLedger(rows: WorkRow[]) {
  if (!rows.length) return Promise.resolve(readBackupInfo());
  return enqueue(async () => {
    const db = await openDb();
    return await keepBackup(db, rows);
  }).catch(() => readBackupInfo());
}

export function loadBackup() {
  return enqueue(async () => {
    const db = await openDb();
    return await readKey(db, "backup");
  }).catch(() => null);
}

export type RecoveryDrill = { at: string; ok: boolean; count: number; issue: string };

export function readRecoveryDrill(): RecoveryDrill | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(DRILL_KEY) || "") as Partial<RecoveryDrill>;
    if (typeof parsed.at !== "string" || typeof parsed.ok !== "boolean") return null;
    return { at: parsed.at, ok: parsed.ok, count: Number(parsed.count) || 0, issue: typeof parsed.issue === "string" ? parsed.issue : "" };
  } catch {
    return null;
  }
}

export function recoveryDrillDue() {
  const last = readRecoveryDrill();
  if (!last) return true;
  const at = Date.parse(last.at);
  return !Number.isFinite(at) || Date.now() - at >= DRILL_GAP;
}

function backupReadable(row: WorkRow) {
  return Boolean(row && typeof row.id === "string" && row.id && (row.place === "lab" || row.place === "field") && typeof row.lab === "string");
}

export function testRecovery() {
  return enqueue(async () => {
    const info = readBackupInfo();
    const db = await openDb();
    const live = await readRows(db);
    const backup = await readKey(db, "backup");
    let written: WorkRow[] | null = null;
    if (backup?.length && backup.every(backupReadable)) {
      await putRows(db, "rehearsal", backup);
      written = await readKey(db, "rehearsal");
      await deleteKey(db, "rehearsal");
    }
    const liveAfter = await readRows(db);
    const verdict = judgeRestore(backup, written, live, liveAfter, info?.count ?? null);
    const result: RecoveryDrill = { at: new Date().toISOString(), ...verdict };
    localStorage.setItem(DRILL_KEY, JSON.stringify(result));
    return result;
  }).catch(() => {
    const result: RecoveryDrill = { at: new Date().toISOString(), ok: false, count: 0, issue: "ทดสอบกู้คืนไม่ได้" };
    try {
      localStorage.setItem(DRILL_KEY, JSON.stringify(result));
    } catch {
      return result;
    }
    return result;
  });
}

export function saveLedger(rows: WorkRow[], replaceBackup = false) {
  changed = true;
  let journalOk = false;
  try {
    remember(rows);
    journalOk = true;
  } catch {
    journalOk = false;
  }
  return enqueue(async () => {
    const db = await openDb();
    if (replaceBackup) {
      await putRows(db, "backup", rows);
      rememberBackup(rows.length);
    } else {
      const current = await readRows(db);
      const shot = current?.length && current.length >= rows.length ? current : rows;
      await keepBackup(db, shot);
    }
    await writeRows(db, rows);
    return true;
  }).catch(() => journalOk);
}

export function seedLedger(rows: WorkRow[]) {
  return enqueue(async () => {
    const db = await openDb();
    const existing = await readRows(db);
    if (changed || existing?.length) return existing ?? rows;
    await writeRows(db, rows);
    return rows;
  }).catch(() => null);
}

export type DocFile = {
  id: string;
  name: string;
  lab: string;
  book: string;
  size: string;
  at: string;
  type: string;
  disk?: string;
  job?: string;
  link?: string;
};

type DocRecord = DocFile & { blob: Blob };

export function listDocFiles() {
  return enqueue(async () => {
    const db = await openDb();
    const rows = await new Promise<DocRecord[]>((resolve, reject) => {
      const request = db.transaction(FILE_STORE, "readonly").objectStore(FILE_STORE).getAll();
      request.onsuccess = () => resolve((request.result as DocRecord[]) ?? []);
      request.onerror = () => reject(request.error);
    });
    return rows.map(({ blob: _blob, ...meta }) => meta).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }).catch(() => [] as DocFile[]);
}

export function saveDocFile(meta: DocFile, blob?: Blob) {
  return enqueue(async () => {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILE_STORE, "readwrite");
      tx.objectStore(FILE_STORE).put({ ...meta, blob: blob ?? new Blob() }, meta.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return true;
  }).catch(() => false);
}

export function deleteDocFile(id: string) {
  return enqueue(async () => {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILE_STORE, "readwrite");
      tx.objectStore(FILE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  }).catch(() => false);
}

export function readDocBlob(id: string) {
  return enqueue(async () => {
    const db = await openDb();
    const row = await new Promise<DocRecord | null>((resolve, reject) => {
      const request = db.transaction(FILE_STORE, "readonly").objectStore(FILE_STORE).get(id);
      request.onsuccess = () => resolve((request.result as DocRecord | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
    if (!row?.blob) return null;
    return { name: row.disk || row.name, type: row.type || row.blob.type || "application/octet-stream", blob: row.blob };
  }).catch(() => null);
}

export function docStoreUsage() {
  return enqueue(async () => {
    const db = await openDb();
    const rows = await new Promise<DocRecord[]>((resolve, reject) => {
      const request = db.transaction(FILE_STORE, "readonly").objectStore(FILE_STORE).getAll();
      request.onsuccess = () => resolve((request.result as DocRecord[]) ?? []);
      request.onerror = () => reject(request.error);
    });
    return { files: rows.length, bytes: rows.reduce((sum, row) => sum + (row.blob?.size || 0), 0) };
  }).catch(() => ({ files: 0, bytes: 0 }));
}

export type FolderHandle = {
  name: string;
  queryPermission: (descriptor: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission: (descriptor: { mode: "readwrite" }) => Promise<PermissionState>;
  getFileHandle: (name: string, options: { create: boolean }) => Promise<FileSystemFileHandle>;
  removeEntry: (name: string) => Promise<void>;
};

export function diskName(name: string) {
  const clean = name.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  return clean.slice(0, 180) || "เอกสาร";
}

export function folderPickLimit(): "ok" | "unsupported" | "frame" {
  if (typeof window === "undefined" || !("showDirectoryPicker" in window)) return "unsupported";
  try {
    if (window.top !== window.self) return "frame";
  } catch {
    return "frame";
  }
  return "ok";
}

function metaGet<T>(key: string) {
  return enqueue(async () => {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const request = db.transaction(META_STORE, "readonly").objectStore(META_STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  }).catch(() => null);
}

function metaPut(key: string, value: unknown) {
  return enqueue(async () => {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  }).catch(() => false);
}

async function folderAllowed(handle: FolderHandle, ask: boolean) {
  const opts = { mode: "readwrite" as const };
  try {
    const state = await handle.queryPermission(opts);
    if (state === "granted") return true;
    if (!ask) return false;
    return (await handle.requestPermission(opts)) === "granted";
  } catch {
    return false;
  }
}

export function readFolder() {
  return metaGet<FolderHandle>("folder");
}

export async function rememberFolder() {
  const handle = await readFolder();
  if (!handle?.name) return null;
  return { name: handle.name, allowed: await folderAllowed(handle, false) };
}

export const FOLDER_CHANNEL = "boon-folder";

export function keepFolder(handle: FolderHandle) {
  return metaPut("folder", handle);
}

export type FolderPick =
  | { ok: true; name: string }
  | { ok: false; reason: "unsupported" | "cancel" | "blocked" };

export async function chooseFolder(): Promise<FolderPick> {
  if (typeof window === "undefined" || !("showDirectoryPicker" in window)) {
    return { ok: false, reason: "unsupported" };
  }
  try {
    const pick = (window as Window & { showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FolderHandle> }).showDirectoryPicker;
    if (!pick) return { ok: false, reason: "unsupported" };
    const handle = await pick({ mode: "readwrite" });
    const saved = await metaPut("folder", handle);
    if (!saved) return { ok: false, reason: "blocked" };
    return { ok: true, name: handle.name };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "AbortError") return { ok: false, reason: "cancel" };
    return { ok: false, reason: "blocked" };
  }
}

export async function grantFolder() {
  const handle = await readFolder();
  if (!handle) return false;
  return folderAllowed(handle, true);
}

export async function writeFolderFile(name: string, blob: Blob) {
  const handle = await readFolder();
  const disk = diskName(name);
  if (!handle) return { status: "none" as const, disk };
  if (!(await folderAllowed(handle, true))) return { status: "denied" as const, disk };
  try {
    const file = await handle.getFileHandle(disk, { create: true });
    const writable = await file.createWritable();
    await writable.write(blob);
    await writable.close();
    return { status: "ok" as const, disk };
  } catch {
    return { status: "denied" as const, disk };
  }
}

export async function removeFolderFile(name: string) {
  const handle = await readFolder();
  if (!handle || !(await folderAllowed(handle, false))) return false;
  try {
    await handle.removeEntry(diskName(name));
    return true;
  } catch {
    return false;
  }
}
