import { normalizeRow, type WorkRow } from "./model";

export const FIREBASE_DB_URL = "https://lert51-sync-default-rtdb.asia-southeast1.firebasedatabase.app";

export type CloudSyncState = "idle" | "syncing" | "synced" | "offline" | "error";

export type CloudSyncResult = {
  rows: WorkRow[];
  changed: boolean;
  status: CloudSyncState;
  updatedAt: number;
  error?: string;
};

type CloudMeta = {
  updatedAt: number;
  count: number;
  deviceId: string;
};

type CloudPayload = {
  meta?: CloudMeta | null;
  rows?: Record<string, WorkRow> | null;
  deleted?: Record<string, number> | null;
};

type PendingState = {
  dirtyIds: string[];
  deletedIds: string[];
  lastCloudAt: number;
};

const PENDING_KEY = "boon-cloud-pending-v1";
const DEVICE_KEY = "boon-cloud-device-v1";
const FETCH_TIMEOUT_MS = 45000;
const SEED_CHUNK_SIZE = 400;

function safeKey(id: string): string {
  return id.replace(/[.#$\[\]/]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}`);
}

function getDeviceId(): string {
  if (typeof localStorage === "undefined") return "server";
  const existing = localStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const created =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    localStorage.setItem(DEVICE_KEY, created);
  } catch {
    // ignore storage quota errors
  }
  return created;
}

function readPending(): PendingState {
  if (typeof localStorage === "undefined") return { dirtyIds: [], deletedIds: [], lastCloudAt: 0 };
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return { dirtyIds: [], deletedIds: [], lastCloudAt: 0 };
    const parsed = JSON.parse(raw) as Partial<PendingState>;
    return {
      dirtyIds: Array.isArray(parsed.dirtyIds) ? parsed.dirtyIds : [],
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
      lastCloudAt: typeof parsed.lastCloudAt === "number" ? parsed.lastCloudAt : 0,
    };
  } catch {
    return { dirtyIds: [], deletedIds: [], lastCloudAt: 0 };
  }
}

function writePending(next: PendingState) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

async function fbFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {};
    if (init?.body) headers["Content-Type"] = "application/json";
    const response = await fetch(`${FIREBASE_DB_URL}${path}`, {
      cache: "no-store",
      ...init,
      signal: controller.signal,
      headers: {
        ...headers,
        ...(init?.headers as Record<string, string> | undefined),
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function rowsSignatureChanged(a: WorkRow, b: WorkRow): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

async function seedCloud(rows: WorkRow[], deviceId: string): Promise<number> {
  const now = Date.now();
  for (let i = 0; i < rows.length; i += SEED_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + SEED_CHUNK_SIZE);
    const chunkMap: Record<string, WorkRow> = {};
    for (const row of chunk) {
      chunkMap[safeKey(row.id)] = row;
    }
    await fbFetch("/sync/rows.json", {
      method: "PATCH",
      body: JSON.stringify(chunkMap),
    });
  }
  const meta: CloudMeta = { updatedAt: now, count: rows.length, deviceId };
  await fbFetch("/sync/meta.json", {
    method: "PUT",
    body: JSON.stringify(meta),
  });
  return now;
}

async function pushDelta(
  rows: WorkRow[],
  dirtyIds: string[],
  deletedIds: string[],
  deviceId: string,
): Promise<number> {
  const now = Date.now();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rowPatch: Record<string, WorkRow | null> = {};
  for (const id of dirtyIds) {
    const row = byId.get(id);
    if (row) rowPatch[safeKey(id)] = row;
  }
  for (const id of deletedIds) {
    rowPatch[safeKey(id)] = null;
  }
  if (Object.keys(rowPatch).length > 0) {
    await fbFetch("/sync/rows.json", {
      method: "PATCH",
      body: JSON.stringify(rowPatch),
    });
  }
  if (deletedIds.length > 0) {
    const delPatch: Record<string, number> = {};
    for (const id of deletedIds) {
      delPatch[safeKey(id)] = now;
    }
    await fbFetch("/sync/deleted.json", {
      method: "PATCH",
      body: JSON.stringify(delPatch),
    });
  }
  const meta: CloudMeta = { updatedAt: now, count: rows.length, deviceId };
  await fbFetch("/sync/meta.json", {
    method: "PUT",
    body: JSON.stringify(meta),
  });
  return now;
}

export async function syncLedgerWithCloud(localRows: WorkRow[]): Promise<CloudSyncResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { rows: localRows, changed: false, status: "offline", updatedAt: readPending().lastCloudAt };
  }
  const deviceId = getDeviceId();
  const pending = readPending();

  try {
    const meta = await fbFetch<CloudMeta | null>("/sync/meta.json");
    if (!meta) {
      const updatedAt = await seedCloud(localRows, deviceId);
      writePending({ dirtyIds: [], deletedIds: [], lastCloudAt: updatedAt });
      return { rows: localRows, changed: false, status: "synced", updatedAt };
    }

    if (
      meta.updatedAt === pending.lastCloudAt &&
      pending.dirtyIds.length === 0 &&
      pending.deletedIds.length === 0
    ) {
      return { rows: localRows, changed: false, status: "synced", updatedAt: meta.updatedAt };
    }

    const cloud = await fbFetch<CloudPayload | null>("/sync.json");
    const cloudRowsMap = new Map<string, WorkRow>();
    if (cloud?.rows) {
      for (const raw of Object.values(cloud.rows)) {
        if (!raw || typeof raw.id !== "string") continue;
        const norm = normalizeRow(raw);
        cloudRowsMap.set(norm.id, norm);
      }
    }
    const cloudDeletedIds = new Set<string>(Object.keys(cloud?.deleted ?? {}));
    const dirtySet = new Set(pending.dirtyIds);
    const localDeletedSet = new Set(pending.deletedIds);

    const mergedMap = new Map<string, WorkRow>();
    const extraLocalIds: string[] = [];

    for (const row of localRows) {
      if (localDeletedSet.has(row.id)) continue;
      mergedMap.set(row.id, row);
      if (!cloudRowsMap.has(row.id) && !cloudDeletedIds.has(safeKey(row.id)) && !cloudDeletedIds.has(row.id)) {
        extraLocalIds.push(row.id);
      }
    }

    for (const key of cloudDeletedIds) {
      if (!dirtySet.has(key)) {
        for (const [id] of mergedMap) {
          if (id === key || safeKey(id) === key) {
            mergedMap.delete(id);
          }
        }
      }
    }

    for (const [id, cloudRow] of cloudRowsMap) {
      if (localDeletedSet.has(id)) continue;
      if (dirtySet.has(id)) continue;
      mergedMap.set(id, cloudRow);
    }

    const mergedRows = Array.from(mergedMap.values());
    const toPushIds = Array.from(new Set([...pending.dirtyIds, ...extraLocalIds]));

    let finalUpdatedAt = meta.updatedAt;
    if (toPushIds.length > 0 || pending.deletedIds.length > 0) {
      finalUpdatedAt = await pushDelta(mergedRows, toPushIds, pending.deletedIds, deviceId);
    }

    writePending({ dirtyIds: [], deletedIds: [], lastCloudAt: finalUpdatedAt });

    const changed =
      mergedRows.length !== localRows.length ||
      mergedRows.some((row, idx) => {
        const prev = localRows[idx];
        return !prev || prev.id !== row.id || rowsSignatureChanged(prev, row);
      });

    return { rows: mergedRows, changed, status: "synced", updatedAt: finalUpdatedAt };
  } catch (err) {
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    return {
      rows: localRows,
      changed: false,
      status: isOffline ? "offline" : "error",
      updatedAt: pending.lastCloudAt,
      error: err instanceof Error ? err.message : "sync error",
    };
  }
}

export async function pushLedgerChangesToCloud(
  prevRows: WorkRow[],
  nextRows: WorkRow[],
): Promise<{ status: CloudSyncState; updatedAt: number }> {
  const prevById = new Map(prevRows.map((r) => [r.id, r]));
  const nextById = new Map(nextRows.map((r) => [r.id, r]));

  const dirtyIds: string[] = [];
  const deletedIds: string[] = [];

  for (const row of nextRows) {
    const prev = prevById.get(row.id);
    if (!prev || rowsSignatureChanged(prev, row)) {
      dirtyIds.push(row.id);
    }
  }
  for (const row of prevRows) {
    if (!nextById.has(row.id)) {
      deletedIds.push(row.id);
    }
  }

  const pending = readPending();
  const mergedDirty = Array.from(
    new Set([...pending.dirtyIds.filter((id) => nextById.has(id)), ...dirtyIds]),
  );
  const mergedDeleted = Array.from(
    new Set([...pending.deletedIds.filter((id) => !nextById.has(id)), ...deletedIds]),
  );

  writePending({
    dirtyIds: mergedDirty,
    deletedIds: mergedDeleted,
    lastCloudAt: pending.lastCloudAt,
  });

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { status: "offline", updatedAt: pending.lastCloudAt };
  }

  if (mergedDirty.length === 0 && mergedDeleted.length === 0) {
    return { status: "synced", updatedAt: pending.lastCloudAt };
  }

  try {
    const deviceId = getDeviceId();
    const updatedAt = await pushDelta(nextRows, mergedDirty, mergedDeleted, deviceId);
    writePending({ dirtyIds: [], deletedIds: [], lastCloudAt: updatedAt });
    return { status: "synced", updatedAt };
  } catch {
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    return { status: isOffline ? "offline" : "error", updatedAt: pending.lastCloudAt };
  }
}
