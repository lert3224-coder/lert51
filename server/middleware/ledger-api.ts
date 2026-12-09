/**
 * Shared cloud ledger API (`/api/ledger`) backed by Postgres (`DATABASE_URL` or `POSTGRES_URL`).
 * When no database env var is configured, returns 501 so the client falls back
 * cleanly to local IndexedDB + `/ledger-now.json`.
 */
import type { Pool } from "pg";

interface LedgerEvent {
  url: URL;
  req: Request;
}

const globalRef = globalThis as typeof globalThis & {
  __ledgerPool__?: Pool;
  __ledgerSchemaReady__?: Promise<void>;
};

function getDatabaseUrl(): string | undefined {
  if (typeof process === "undefined") return undefined;
  const raw = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  return raw && raw.trim() ? raw.trim() : undefined;
}

async function getPool(): Promise<Pool | null> {
  const url = getDatabaseUrl();
  if (!url) return null;

  if (!globalRef.__ledgerPool__) {
    const { Pool: PgPool } = await import("pg");
    globalRef.__ledgerPool__ = new PgPool({ connectionString: url, max: 3 });
  }

  if (!globalRef.__ledgerSchemaReady__) {
    globalRef.__ledgerSchemaReady__ = globalRef.__ledgerPool__
      .query(
        `CREATE TABLE IF NOT EXISTS ledger_state (
          id TEXT PRIMARY KEY,
          rows_json JSONB NOT NULL,
          version BIGINT NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`,
      )
      .then(() => undefined)
      .catch((err) => {
        globalRef.__ledgerSchemaReady__ = undefined;
        throw err;
      });
  }

  await globalRef.__ledgerSchemaReady__;
  return globalRef.__ledgerPool__;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export default async function ledgerApiMiddleware(
  event: LedgerEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  if (event.url.pathname !== "/api/ledger") return next();

  const method = (event.req.method ?? "GET").toUpperCase();
  const pool = await getPool().catch((err) => {
    console.error("[api/ledger] db init error:", err);
    return null;
  });

  if (!pool) {
    return jsonResponse({ ok: false, reason: "no_database" }, 501);
  }

  try {
    if (method === "GET") {
      const clientVersion = Number(event.url.searchParams.get("version") ?? "0");
      const head = await pool.query<{ version: string | number }>(
        "SELECT version FROM ledger_state WHERE id = 'main'",
      );
      if (head.rows.length === 0) {
        return jsonResponse({ ok: true, empty: true, version: 0 });
      }
      const version = Number(head.rows[0].version);
      if (clientVersion > 0 && version === clientVersion) {
        return jsonResponse({ ok: true, unchanged: true, version });
      }
      const full = await pool.query<{ version: string | number; rows_json: unknown }>(
        "SELECT version, rows_json FROM ledger_state WHERE id = 'main'",
      );
      if (full.rows.length === 0) {
        return jsonResponse({ ok: true, empty: true, version: 0 });
      }
      return jsonResponse({
        ok: true,
        version: Number(full.rows[0].version),
        rows: full.rows[0].rows_json,
      });
    }

    if (method === "PUT" || method === "POST") {
      const body = (await event.req.json()) as { rows?: unknown };
      if (!Array.isArray(body?.rows)) {
        return jsonResponse({ ok: false, error: "rows must be an array" }, 400);
      }
      const res = await pool.query<{ version: string | number }>(
        `INSERT INTO ledger_state (id, rows_json, version, updated_at)
         VALUES ('main', $1::jsonb, 1, now())
         ON CONFLICT (id) DO UPDATE
         SET rows_json = EXCLUDED.rows_json,
             version = ledger_state.version + 1,
             updated_at = now()
         RETURNING version`,
        [JSON.stringify(body.rows)],
      );
      return jsonResponse({ ok: true, version: Number(res.rows[0].version) });
    }

    return jsonResponse({ ok: false, error: "Method Not Allowed" }, 405);
  } catch (err) {
    console.error("[api/ledger] request failed:", err);
    return jsonResponse({ ok: false, error: "Database error" }, 500);
  }
}
