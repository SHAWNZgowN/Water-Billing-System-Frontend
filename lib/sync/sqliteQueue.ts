import * as SQLite from "expo-sqlite";
import type { QueuedSubmission, SubmissionQueue, SubmissionStatus } from "@/lib/sync/queue";

const DATABASE = "submission-queue.db";

type Row = {
  client_submission_id: string;
  payload: string;
  status: SubmissionStatus;
  attempts: number;
  created_at: number;
  updated_at: number;
  next_attempt_at: number;
  last_error: string | null;
  last_error_status: number | null;
  server_reading_id: number | null;
  owner_id: string | null;
};

let database: Promise<SQLite.SQLiteDatabase> | null = null;

/** Open once per app run; the table is created before any read or write. */
function open() {
  if (!database) {
    database = SQLite.openDatabaseAsync(DATABASE)
      .then(async (db) => {
        await db.execAsync(`
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS submission_queue (
            client_submission_id TEXT PRIMARY KEY NOT NULL,
            payload TEXT NOT NULL,
            status TEXT NOT NULL,
            attempts INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            next_attempt_at INTEGER NOT NULL,
            last_error TEXT,
            last_error_status INTEGER,
            server_reading_id INTEGER,
            owner_id TEXT
          );
        `);
        // Existing installs predate newer columns; add them once, ignore duplicate-column errors.
        await db
          .execAsync(`ALTER TABLE submission_queue ADD COLUMN last_error_status INTEGER`)
          .catch(() => {});
        await db
          .execAsync(`ALTER TABLE submission_queue ADD COLUMN owner_id TEXT`)
          .catch(() => {});
        return db;
      })
      .catch((error) => {
        database = null;
        throw error;
      });
  }
  return database;
}

function toRecord(row: Row): QueuedSubmission {
  return {
    clientSubmissionId: row.client_submission_id,
    payload: JSON.parse(row.payload),
    status: row.status,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    lastErrorStatus: row.last_error_status,
    serverReadingId: row.server_reading_id,
    ownerId: row.owner_id ?? null,
  };
}

/** Durable queue in app-private SQLite; survives restarts and crashes. */
export const sqliteSubmissionQueue: SubmissionQueue = {
  async list(ownerId) {
    if (ownerId === null) return [];
    const db = await open();
    const rows =
      typeof ownerId === "string"
        ? await db.getAllAsync<Row>(
            "SELECT * FROM submission_queue WHERE owner_id = ? ORDER BY created_at ASC, rowid ASC",
            [ownerId]
          )
        : await db.getAllAsync<Row>(
            "SELECT * FROM submission_queue ORDER BY created_at ASC, rowid ASC"
          );
    return rows.map(toRecord);
  },

  async put(record) {
    const db = await open();
    await db.runAsync(
      `INSERT INTO submission_queue (
        client_submission_id, payload, status, attempts, created_at, updated_at,
        next_attempt_at, last_error, last_error_status, server_reading_id, owner_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(client_submission_id) DO UPDATE SET
        payload = excluded.payload,
        status = excluded.status,
        attempts = excluded.attempts,
        updated_at = excluded.updated_at,
        next_attempt_at = excluded.next_attempt_at,
        last_error = excluded.last_error,
        last_error_status = excluded.last_error_status,
        server_reading_id = excluded.server_reading_id,
        owner_id = excluded.owner_id`,
      [
        record.clientSubmissionId,
        JSON.stringify(record.payload),
        record.status,
        record.attempts,
        record.createdAt,
        record.updatedAt,
        record.nextAttemptAt,
        record.lastError,
        record.lastErrorStatus,
        record.serverReadingId,
        record.ownerId ?? null,
      ]
    );
  },

  async remove(clientSubmissionId) {
    const db = await open();
    await db.runAsync(
      "DELETE FROM submission_queue WHERE client_submission_id = ?",
      [clientSubmissionId]
    );
  },
};
