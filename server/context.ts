import type { Config } from "./config.ts";
import type { Db } from "./db.ts";

export interface Ctx {
  cfg: Config;
  db: Db;
  cadDb: Db;
  /** Wake the background worker immediately (webhooks, CAD sync, telemetry). */
  kick: () => void;
}
