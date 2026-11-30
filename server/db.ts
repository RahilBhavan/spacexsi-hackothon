import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = any;

export class Db {
  raw: DatabaseSync;
  private depth = 0;
  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }
  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }
  run(sql: string, ...params: SQLInputValue[]) {
    return this.raw.prepare(sql).run(...params);
  }
  exec(sql: string) {
    this.raw.exec(sql);
  }
  /** Serialized write transaction (BEGIN IMMEDIATE takes the write lock up front). */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      const sp = `sp${this.depth}`;
      this.depth++;
      this.raw.exec(`SAVEPOINT ${sp}`);
      try {
        const r = fn();
        this.raw.exec(`RELEASE ${sp}`);
        return r;
      } catch (e) {
        this.raw.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      } finally {
        this.depth--;
      }
    }
    this.depth++;
    this.raw.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.raw.exec("COMMIT");
      return r;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }
  close() {
    this.raw.close();
  }
}

export const APP_SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT,
  role TEXT NOT NULL CHECK (role IN ('site_manager','dispatcher','crew')),
  customer_id TEXT REFERENCES customers(id), unit_id TEXT
);
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL, address TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, hazards TEXT
);
CREATE TABLE IF NOT EXISTS site_features (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
  kind TEXT NOT NULL CHECK (kind IN ('building','access')), label TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL, notes TEXT
);
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
  crew_cert TEXT NOT NULL, apparatus_kind TEXT NOT NULL, min_hours REAL NOT NULL, max_hours REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS crews (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, certs TEXT NOT NULL, lead TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apparatus (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('engine','watch')),
  bookable INTEGER NOT NULL DEFAULT 0, dispatchable INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available','assigned','en_route','on_scene','busy','out_of_service')),
  status_note TEXT, station TEXT NOT NULL, station_lat REAL NOT NULL, station_lng REAL NOT NULL,
  capabilities TEXT NOT NULL DEFAULT '[]', current_incident_id TEXT, status_updated_at TEXT
);
CREATE TABLE IF NOT EXISTS coverage_requests (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT NOT NULL REFERENCES sites(id), service_id TEXT NOT NULL REFERENCES services(id),
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, access_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','needs_review','failed')),
  client_key TEXT NOT NULL, rationale TEXT, exception_reason TEXT, alternative TEXT,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (customer_id, client_key)
);
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE REFERENCES coverage_requests(id),
  run_id TEXT NOT NULL UNIQUE, crew_id TEXT NOT NULL REFERENCES crews(id),
  apparatus_id TEXT NOT NULL REFERENCES apparatus(id),
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES customers(id),
  site_id TEXT NOT NULL REFERENCES sites(id), coverage_request_id TEXT NOT NULL REFERENCES coverage_requests(id),
  nature TEXT NOT NULL, status TEXT NOT NULL
    CHECK (status IN ('reported','needs_review','assigned','en_route','on_scene','cleared')),
  current_revision INTEGER NOT NULL DEFAULT 0, assigned_unit_id TEXT REFERENCES apparatus(id),
  location_feature_id TEXT REFERENCES site_features(id), review_reason TEXT,
  client_key TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (customer_id, client_key)
);
CREATE TABLE IF NOT EXISTS source_reports (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, incident_id TEXT NOT NULL REFERENCES incidents(id),
  kind TEXT NOT NULL CHECK (kind IN ('initial','correction')), reporter_id TEXT NOT NULL,
  location_feature_id TEXT REFERENCES site_features(id), location_text TEXT NOT NULL,
  description TEXT NOT NULL, client_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS brief_revisions (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id), revision INTEGER NOT NULL,
  base_revision INTEGER NOT NULL, run_id TEXT NOT NULL UNIQUE, unit_id TEXT NOT NULL,
  location_feature_id TEXT NOT NULL REFERENCES site_features(id),
  summary TEXT NOT NULL, facts TEXT NOT NULL, changed_fields TEXT NOT NULL, source_ids TEXT NOT NULL,
  rationale TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (incident_id, revision)
);
CREATE TABLE IF NOT EXISTS acknowledgments (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id), unit_id TEXT NOT NULL,
  revision INTEGER NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (incident_id, unit_id, revision)
);
CREATE TABLE IF NOT EXISTS unit_status_events (
  id TEXT PRIMARY KEY, unit_id TEXT NOT NULL, incident_id TEXT, status TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('crew','cad','dispatch','bot','system')),
  external_event_id TEXT UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS location_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, unit_id TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
  recorded_at TEXT NOT NULL, received_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('replay','upload','seed')),
  UNIQUE (unit_id, recorded_at)
);
CREATE TABLE IF NOT EXISTS telemetry_replays (
  id TEXT PRIMARY KEY, unit_id TEXT NOT NULL, incident_id TEXT, track TEXT NOT NULL,
  next_index INTEGER NOT NULL DEFAULT 0, interval_ms INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('playing','paused','done')), next_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('booking','response')),
  subject_id TEXT NOT NULL, source_report_id TEXT, customer_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','accepted','succeeded','needs_review','failed')),
  delivery_state TEXT NOT NULL CHECK (delivery_state IN ('pending','delivered','failed')),
  bot TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, token_nonce TEXT NOT NULL,
  base_revision INTEGER, outcome TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  accepted_at TEXT, closed_at TEXT, next_attempt_at TEXT, request_log_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES workflow_runs(id),
  type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES workflow_runs(id), idempotency_key TEXT NOT NULL,
  body TEXT NOT NULL, http_status INTEGER NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (run_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS cad_sync (
  incident_id TEXT PRIMARY KEY REFERENCES incidents(id), external_id TEXT,
  desired_revision INTEGER NOT NULL, synced_revision INTEGER, desired_status TEXT NOT NULL,
  synced_status TEXT, state TEXT NOT NULL CHECK (state IN ('pending','synced','failed')),
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, last_attempt_at TEXT, next_attempt_at TEXT NOT NULL,
  synced_at TEXT
);
CREATE TABLE IF NOT EXISTS timeline (
  id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id TEXT NOT NULL REFERENCES incidents(id),
  kind TEXT NOT NULL CHECK (kind IN ('report','bot','revision','ack','status','cad','review','ems')),
  title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', actor TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ems_handoffs (
  incident_id TEXT PRIMARY KEY REFERENCES incidents(id), observed TEXT NOT NULL DEFAULT '[]',
  review_state TEXT NOT NULL DEFAULT 'awaiting_review' CHECK (review_state IN ('awaiting_review','reviewed')),
  reviewer TEXT, review_note TEXT, reviewed_at TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_flags (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_samples_unit ON location_samples(unit_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_runs_delivery ON workflow_runs(delivery_state, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_timeline_incident ON timeline(incident_id, id);
`;

export const CAD_SCHEMA = `
CREATE TABLE IF NOT EXISTS cad_incidents (
  cad_id TEXT PRIMARY KEY, app_incident_id TEXT NOT NULL UNIQUE, app_ref TEXT NOT NULL,
  revision INTEGER NOT NULL, nature TEXT NOT NULL, location TEXT NOT NULL, unit TEXT,
  status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cad_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cad_id TEXT, direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  type TEXT NOT NULL, detail TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cad_flags (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cad_counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
`;

export function nextCounter(db: Db, name: string, table = "counters"): number {
  db.run(`INSERT INTO ${table}(name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1`, name);
  return db.get<{ value: number }>(`SELECT value FROM ${table} WHERE name = ?`, name)!.value;
}
