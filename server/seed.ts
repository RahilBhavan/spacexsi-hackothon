import type { Db } from "./db.ts";

/** Fictional geography. Coordinates are a synthetic frame used only by the simulated map. */
export const GEO = {
  bbox: { minLat: 40.0, maxLat: 40.03, minLng: -75.04, maxLng: -74.99 },
  stations: {
    s1: { name: "Station 1 · North Yard", lat: 40.0262, lng: -75.0318 },
    s2: { name: "Station 2 · Ridge Road", lat: 40.0226, lng: -75.0012 },
    s3: { name: "Station 3 · Canal Depot", lat: 40.0052, lng: -74.9968 },
  },
  harbor: { name: "Harbor Terminal (simulated standby)", lat: 40.0046, lng: -75.0352 },
  roads: [
    // [lat, lng] polylines for the simulated basemap
    [[40.0226, -75.0012], [40.0226, -75.0140], [40.0226, -75.0318]],
    [[40.0262, -75.0318], [40.0226, -75.0318], [40.0046, -75.0318], [40.0046, -75.0352]],
    [[40.0226, -75.0140], [40.0135, -75.0140], [40.0052, -75.0140], [40.0052, -74.9968]],
    [[40.0135, -75.0400], [40.0135, -75.0140], [40.0135, -74.9900]],
    [[40.0300, -75.0012], [40.0226, -75.0012], [40.0052, -75.0012], [40.0000, -75.0012]],
  ] as Array<Array<[number, number]>>,
  river: [[40.0018, -75.04], [40.0034, -75.025], [40.0022, -75.01], [40.0035, -74.99]] as Array<[number, number]>,
};

/** Engine 2 replay track: Station 2 → Ridge Road → Gate A. Timestamps are assigned on replay. */
export const ENGINE2_TRACK: Array<[number, number]> = [
  [40.0226, -75.0012],
  [40.0226, -75.0045],
  [40.0226, -75.0082],
  [40.0226, -75.0118],
  [40.0222, -75.0140],
  [40.0196, -75.0140],
  [40.0168, -75.0140],
  [40.0142, -75.0140],
];

export function overnightWindow(base = new Date()) {
  const start = new Date(base);
  start.setHours(22, 0, 0, 0);
  if (start.getTime() < base.getTime() - 60 * 60 * 1000) start.setDate(start.getDate() + 1);
  const end = new Date(start.getTime() + 8 * 60 * 60 * 1000);
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

export function seed(db: Db) {
  const now = new Date();
  const iso = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();
  db.tx(() => {
    db.run("INSERT INTO customers VALUES ('cust_northgate', 'Northgate Logistics')");
    db.run("INSERT INTO customers VALUES ('cust_lakeshore', 'Lakeshore Builders')");

    const users: Array<[string, string, string, string, string | null, string | null]> = [
      ["usr_dana", "Dana Ortiz", "Site manager · Northgate Logistics", "site_manager", "cust_northgate", null],
      ["usr_lee", "Lee Park", "Site manager · Lakeshore Builders", "site_manager", "cust_lakeshore", null],
      ["usr_sam", "Sam Rivera", "Dispatcher · Operations", "dispatcher", null, null],
      ["usr_priya", "Lt. Priya Shah", "Officer · Engine 2", "crew", null, "eng_2"],
      ["usr_marco", "Marco Diaz", "Officer · Engine 1", "crew", null, "eng_1"],
    ];
    for (const u of users) db.run("INSERT INTO users VALUES (?,?,?,?,?,?)", ...u);

    db.run(
      "INSERT INTO sites VALUES (?,?,?,?,?,?,?)",
      "site_northgate",
      "cust_northgate",
      "Northgate Distribution Warehouse",
      "1400 Ridge Service Rd (fictional)",
      40.012,
      -75.016,
      "Rack storage, lithium battery staging in Building 3, propane forklift cage at Building 2 east wall",
    );
    db.run(
      "INSERT INTO sites VALUES (?,?,?,?,?,?,?)",
      "site_pier9",
      "cust_lakeshore",
      "Pier 9 Tower Project",
      "Pier 9 Quay (fictional)",
      40.0062,
      -75.027,
      "Hot work on levels 12-14",
    );
    const features: Array<[string, string, string, string, number, number, string]> = [
      ["feat_b2", "site_northgate", "building", "Building 2", 40.0128, -75.0172, "Cold storage, 2 floors. Sprinklered. Standpipe at NE corner."],
      ["feat_b3", "site_northgate", "building", "Building 3", 40.0110, -75.0151, "Battery staging and dry goods. Single storey. FDC on south wall."],
      ["feat_gate", "site_northgate", "access", "Gate A", 40.0135, -75.0140, "Primary apparatus access from Ridge Service Rd. Knox box on post."],
      ["feat_p9", "site_pier9", "building", "Tower core", 40.0062, -75.027, "Construction core"],
    ];
    for (const f of features) db.run("INSERT INTO site_features VALUES (?,?,?,?,?,?,?)", ...f);

    db.run(
      "INSERT INTO services VALUES (?,?,?,?,?,?,?)",
      "svc_fire_watch",
      "Overnight fire watch",
      "Certified fire watch patrol with a watch vehicle for the whole window.",
      "fire_watch",
      "watch",
      4,
      14,
    );
    db.run(
      "INSERT INTO services VALUES (?,?,?,?,?,?,?)",
      "svc_standby",
      "Apparatus standby",
      "Staffed engine parked on site for the whole window.",
      "engine_ops",
      "engine",
      2,
      12,
    );

    db.run("INSERT INTO crews VALUES ('crew_alpha','Alpha watch team','[\"fire_watch\"]','J. Okafor')");
    db.run("INSERT INTO crews VALUES ('crew_bravo','Bravo engine team','[\"engine_ops\",\"fire_watch\"]','R. Chen')");

    const s = GEO.stations;
    const app = (
      id: string, name: string, kind: string, bookable: number, dispatchable: number, status: string,
      note: string | null, st: { name: string; lat: number; lng: number }, caps: string[],
    ) =>
      db.run(
        `INSERT INTO apparatus (id,name,kind,bookable,dispatchable,status,status_note,station,station_lat,station_lng,capabilities,status_updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, name, kind, bookable, dispatchable, status, note, st.name, st.lat, st.lng, JSON.stringify(caps), iso(-25 * 60000),
      );
    app("eng_1", "Engine 1", "engine", 0, 1, "busy", "Committed to Harbor Terminal standby (simulated)", s.s1, ["structure_fire", "foam"]);
    app("eng_2", "Engine 2", "engine", 0, 1, "available", null, s.s2, ["structure_fire", "standpipe"]);
    app("eng_3", "Engine 3", "engine", 1, 0, "available", "Standby engine (booking only)", s.s3, ["structure_fire"]);
    app("wat_7", "Watch 7", "watch", 1, 0, "available", "Fire watch vehicle (booking only)", s.s3, ["patrol"]);

    // Seed telemetry: Engine 1 feed dropped 9 minutes ago (shows stale), others fresh at station.
    const sample = (unit: string, lat: number, lng: number, ago: number) =>
      db.run(
        "INSERT INTO location_samples (unit_id,lat,lng,recorded_at,received_at,source) VALUES (?,?,?,?,?, 'seed')",
        unit, lat, lng, iso(-ago), iso(-ago),
      );
    sample("eng_1", GEO.harbor.lat + 0.0006, GEO.harbor.lng + 0.0010, 11 * 60000);
    sample("eng_1", GEO.harbor.lat, GEO.harbor.lng, 9 * 60000);
    sample("eng_2", s.s2.lat, s.s2.lng, 5000);
    sample("eng_3", s.s3.lat, s.s3.lng, 6000);
    sample("wat_7", s.s3.lat + 0.0014, s.s3.lng - 0.0024, 7000);

    // Another customer's past booking (proves customer scoping; does not overlap tonight).
    const y0 = iso(-30 * 3600000);
    const y1 = iso(-22 * 3600000);
    db.run(
      `INSERT INTO coverage_requests (id,ref,customer_id,site_id,service_id,starts_at,ends_at,access_notes,status,client_key,rationale,created_by,created_at,updated_at)
       VALUES ('req_lakeshore_1','COV-0900','cust_lakeshore','site_pier9','svc_fire_watch',?,?,'Badge at quay gate','confirmed','seed-1','Seeded history',
       'usr_lee',?,?)`,
      y0, y1, y0, y0,
    );
    db.run("INSERT INTO workflow_runs (id,kind,subject_id,customer_id,status,delivery_state,bot,token_nonce,created_at,updated_at,closed_at,request_log_id) VALUES ('run_seed_1','booking','req_lakeshore_1','cust_lakeshore','succeeded','delivered','seed','x',?,?,?,'seed')", y0, y0, y0);
    db.run("INSERT INTO reservations VALUES ('res_seed_1','req_lakeshore_1','run_seed_1','crew_alpha','wat_7',?,?,?)", y0, y1, y0);
    db.run("INSERT INTO counters VALUES ('COV', 0), ('PFP', 0), ('SR', 0)");
  });
}

export function resetAppData(db: Db) {
  const tables = [
    "timeline", "ems_handoffs", "cad_sync", "decisions", "run_events", "acknowledgments", "brief_revisions",
    "source_reports", "unit_status_events", "telemetry_replays", "location_samples", "reservations", "incidents",
    "workflow_runs", "coverage_requests", "apparatus", "crews", "services", "site_features", "sites", "users",
    "customers", "sim_flags", "counters",
  ];
  db.exec("PRAGMA foreign_keys = OFF");
  db.tx(() => {
    for (const t of tables) db.run(`DELETE FROM ${t}`);
  });
  db.exec("PRAGMA foreign_keys = ON");
  seed(db);
}
