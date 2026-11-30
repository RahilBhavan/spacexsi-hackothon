import type { Ctx } from "../context.ts";
import type { Row } from "../db.ts";
import { HttpError, newId, nowIso, parseJson } from "../util.ts";

const HEARTBEAT_MS = 20000;
/** Engine 1's feed is deliberately dropped in the fixture so stale telemetry is visible. */
const DROPPED_FEEDS = new Set(["eng_1"]);

export function latestSample(ctx: Ctx, unitId: string) {
  return ctx.db.get("SELECT * FROM location_samples WHERE unit_id = ? ORDER BY recorded_at DESC LIMIT 1", unitId);
}

/** Build a road-following track (along the simulated grid) from the unit's last fix to the site access point. */
function buildTrack(ctx: Ctx, unitId: string, dest: { lat: number; lng: number; site_id?: string }) {
  const start = latestSample(ctx, unitId);
  const unit = ctx.db.get("SELECT * FROM apparatus WHERE id = ?", unitId)!;
  const from = start ? { lat: start.lat, lng: start.lng } : { lat: unit.station_lat, lng: unit.station_lng };
  const gate = dest.site_id ? ctx.db.get("SELECT lat, lng FROM site_features WHERE site_id = ? AND kind = 'access' LIMIT 1", dest.site_id) : null;
  const to = gate ?? dest;
  const corner = { lat: from.lat, lng: to.lng };
  const pts: Array<[number, number]> = [];
  const leg = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, n: number) => {
    for (let i = 1; i <= n; i++) pts.push([a.lat + ((b.lat - a.lat) * i) / n, a.lng + ((b.lng - a.lng) * i) / n]);
  };
  leg(from, corner, 4);
  leg(corner, to, 4);
  return pts.map(([lat, lng]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
}

export function startReplay(ctx: Ctx, unitId: string, incidentId: string, feature: Row) {
  if (DROPPED_FEEDS.has(unitId)) return;
  const track = buildTrack(ctx, unitId, { lat: feature.lat, lng: feature.lng, site_id: feature.site_id });
  ctx.db.run("UPDATE telemetry_replays SET state = 'done' WHERE unit_id = ? AND state != 'done'", unitId);
  ctx.db.run(
    "INSERT INTO telemetry_replays VALUES (?,?,?,?,0,?, 'playing', ?, ?)",
    newId("rpl"), unitId, incidentId, JSON.stringify(track), ctx.cfg.telemetryIntervalMs, new Date(Date.now() + ctx.cfg.telemetryIntervalMs).toISOString(), nowIso(),
  );
  ctx.kick();
}

function insertSample(ctx: Ctx, unitId: string, lat: number, lng: number, recordedAt: string, source: "replay" | "upload") {
  return ctx.db.run(
    "INSERT OR IGNORE INTO location_samples (unit_id, lat, lng, recorded_at, received_at, source) VALUES (?,?,?,?,?,?)",
    unitId, lat, lng, recordedAt, nowIso(), source,
  );
}

function stepReplay(ctx: Ctx, r: Row) {
  const track = parseJson<Array<[number, number]>>(r.track, []);
  const pt = track[r.next_index];
  if (!pt) {
    ctx.db.run("UPDATE telemetry_replays SET state = 'done' WHERE id = ?", r.id);
    return;
  }
  insertSample(ctx, r.unit_id, pt[0], pt[1], nowIso(), "replay");
  const next = r.next_index + 1;
  ctx.db.run(
    "UPDATE telemetry_replays SET next_index = ?, state = ?, next_at = ? WHERE id = ?",
    next, next >= track.length ? "done" : r.state, new Date(Date.now() + r.interval_ms).toISOString(), r.id,
  );
}

/** Worker tick: advance playing replays and emit station heartbeats for idle units. */
export function tickTelemetry(ctx: Ctx) {
  const due = ctx.db.all("SELECT * FROM telemetry_replays WHERE state = 'playing' AND next_at <= ?", nowIso());
  for (const r of due) stepReplay(ctx, r);
  const active = new Set(ctx.db.all("SELECT unit_id FROM telemetry_replays WHERE state != 'done'").map((r) => r.unit_id));
  for (const u of ctx.db.all("SELECT id FROM apparatus")) {
    if (DROPPED_FEEDS.has(u.id) || active.has(u.id)) continue;
    const last = latestSample(ctx, u.id);
    if (last && Date.now() - Date.parse(last.recorded_at) < HEARTBEAT_MS) continue;
    if (last) insertSample(ctx, u.id, last.lat, last.lng, nowIso(), "replay");
  }
}

export function controlReplay(ctx: Ctx, unitId: string, action: "pause" | "play" | "step") {
  const r = ctx.db.get("SELECT * FROM telemetry_replays WHERE unit_id = ? AND state != 'done' ORDER BY created_at DESC LIMIT 1", unitId);
  if (!r) throw new HttpError(409, "no_replay", "No active replay for this unit");
  if (action === "pause") ctx.db.run("UPDATE telemetry_replays SET state = 'paused' WHERE id = ?", r.id);
  if (action === "play") ctx.db.run("UPDATE telemetry_replays SET state = 'playing', next_at = ? WHERE id = ?", nowIso(), r.id);
  if (action === "step") stepReplay(ctx, { ...r, state: r.state });
  ctx.kick();
  return ctx.db.get("SELECT id, state, next_index FROM telemetry_replays WHERE id = ?", r.id);
}

export function uploadSamples(ctx: Ctx, unitId: string, samples: unknown) {
  const unit = ctx.db.get("SELECT id FROM apparatus WHERE id = ?", unitId);
  if (!unit) throw new HttpError(404, "unknown_unit", "Unknown unit");
  if (!Array.isArray(samples) || !samples.length || samples.length > 500) throw new HttpError(422, "invalid_samples", "Provide 1–500 samples");
  let inserted = 0;
  ctx.db.tx(() => {
    for (const s of samples as any[]) {
      const lat = Number(s?.lat);
      const lng = Number(s?.lng);
      const at = Date.parse(s?.recorded_at);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(at)) throw new HttpError(422, "invalid_sample", "Each sample needs lat, lng and recorded_at (ISO 8601)");
      if (at > Date.now() + 60000) throw new HttpError(422, "future_sample", "recorded_at cannot be in the future");
      inserted += Number(insertSample(ctx, unitId, lat, lng, new Date(at).toISOString(), "upload").changes);
    }
  });
  return { inserted, ignored_duplicates: (samples as unknown[]).length - inserted };
}

export function fleetView(ctx: Ctx) {
  const stale = ctx.cfg.telemetryStaleSeconds * 1000;
  return ctx.db.all("SELECT * FROM apparatus ORDER BY kind, id").map((u) => {
    const samples = ctx.db.all("SELECT lat, lng, recorded_at, received_at, source FROM location_samples WHERE unit_id = ? ORDER BY recorded_at DESC LIMIT 12", u.id);
    const latest = samples[0];
    const age = latest ? Date.now() - Date.parse(latest.recorded_at) : null;
    const replay = ctx.db.get("SELECT state, next_index, track FROM telemetry_replays WHERE unit_id = ? ORDER BY created_at DESC LIMIT 1", u.id);
    const inc = u.current_incident_id ? ctx.db.get("SELECT id, ref FROM incidents WHERE id = ?", u.current_incident_id) : null;
    return {
      id: u.id,
      name: u.name,
      kind: u.kind,
      status: u.status,
      status_note: u.status_note,
      bookable: !!u.bookable,
      dispatchable: !!u.dispatchable,
      station: u.station,
      incident: inc,
      latest: latest ?? null,
      age_seconds: age === null ? null : Math.round(age / 1000),
      stale: age === null || age > stale,
      trail: samples.slice().reverse(),
      replay: replay ? { state: replay.state, index: replay.next_index, total: parseJson<unknown[]>(replay.track, []).length } : null,
    };
  });
}
