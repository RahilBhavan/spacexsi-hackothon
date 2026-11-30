import { loadConfig } from "./config.ts";
import { openDatabases } from "./app.ts";
import { resetAppData } from "./seed.ts";

const cfg = loadConfig();
const { db, cadDb } = openDatabases(cfg);
resetAppData(db);
cadDb.tx(() => {
  for (const t of ["cad_events", "cad_incidents", "cad_flags", "cad_counters"]) cadDb.run(`DELETE FROM ${t}`);
});
console.log(`Demo data reset in ${cfg.dataDir}`);
