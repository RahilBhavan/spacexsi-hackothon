// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import type { Notify } from "./OpsApp";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAction, usePoll } from "../hooks";
import { SiteMap } from "../components/SiteMap";
import { Ago, Sim, UnitPill, fmtClock } from "../components/ui";

export function FleetView({ onError }: { onError: Notify }) {
  const fleet = usePoll<any>("/api/ops/fleet", 1500);
  const [selected, setSelected] = useState<string | null>(null);
  const [upload, setUpload] = useState("");
  const act = useAction(onError);
  if (!fleet.data) return <div className="page muted">Loading fleet…</div>;
  const units = fleet.data.units;
  const sel = units.find((u: any) => u.id === (selected ?? units.find((x: any) => x.incident)?.id ?? "eng_2"));
  const stale = fleet.data.stale_seconds;
  const sampleTemplate = () => {
    const now = Date.now();
    const base = sel?.latest ?? { lat: 40.02, lng: -75.01 };
    return JSON.stringify(
      [0, 1, 2].map((i) => ({ lat: Number((base.lat - 0.0008 * (i + 1)).toFixed(5)), lng: base.lng, recorded_at: new Date(now - (2 - i) * 4000).toISOString() })),
      null,
      2,
    );
  };
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>
            Fleet map <Sim />
          </h1>
          <p>Simulated positions from timestamped replay and uploaded samples. Status updates and GPS samples are independent events. Fixes older than {stale}s are marked stale.</p>
        </div>
      </div>
      <div className="fleet">
        <div className="stack">
          <SiteMap geo={fleet.data.geo} units={units} features={fleet.data.site.features} selected={sel?.id} onSelect={setSelected} />
          <section className="panel">
            <div className="panel-head">
              <h2>Site plan · {fleet.data.site.name}</h2>
              <span className="small muted">Fictional</span>
            </div>
            <div className="panel-body">
              <SiteMap geo={fleet.data.geo} units={units} features={fleet.data.site.features} selected={sel?.id} onSelect={setSelected} mode="site" label="Northgate site plan with Building 2, Building 3 and Gate A" />
            </div>
          </section>
        </div>
        <div className="stack">
          <section className="panel" aria-labelledby="units-h">
            <div className="panel-head">
              <h2 id="units-h">Units</h2>
            </div>
            <ul className="list">
              {units.map((u: any) => (
                <li key={u.id} className="fleet-unit" data-testid={`fleet-${u.id}`}>
                  <button type="button" className="fleet-unit-button" aria-pressed={u.id === sel?.id} onClick={() => setSelected(u.id)}>
                    <span className="row wrap between">
                      <b>{u.name}</b>
                      <UnitPill status={u.status} />
                    </span>
                    <span className="row wrap between small">
                      <span className="muted">{u.incident ? u.incident.ref : u.station}</span>
                      <Ago iso={u.latest?.recorded_at} staleAfter={stale} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {sel && (
            <section className="panel" aria-labelledby="sel-h" data-testid="selected-unit">
              <div className="panel-head">
                <h2 id="sel-h">{sel.name}</h2>
                <UnitPill status={sel.status} />
              </div>
              <div className="panel-body stack">
                <dl className="kv">
                  <dt>Assignment</dt>
                  <dd>{sel.incident ? <Link to={`/ops/incidents/${sel.incident.id}`}>{sel.incident.ref}</Link> : sel.status_note ?? "None"}</dd>
                  <dt>Last fix</dt>
                  <dd>
                    {sel.latest ? (
                      <>
                        <span className="mono">{fmtClock(sel.latest.recorded_at)}</span> · <Ago iso={sel.latest.recorded_at} staleAfter={stale} />
                      </>
                    ) : (
                      "No samples"
                    )}
                  </dd>
                  <dt>Coordinates</dt>
                  <dd className="mono">{sel.latest ? `${sel.latest.lat.toFixed(5)}, ${sel.latest.lng.toFixed(5)}` : "—"}</dd>
                  <dt>Source</dt>
                  <dd>{sel.latest ? `${sel.latest.source} (simulated feed)` : "—"}</dd>
                  <dt>Samples</dt>
                  <dd>{sel.trail.length} recent</dd>
                  <dt>Replay</dt>
                  <dd>{sel.replay ? `${sel.replay.state} · ${sel.replay.index}/${sel.replay.total}` : "none"}</dd>
                </dl>
                {sel.replay && sel.replay.state !== "done" && (
                  <div className="row wrap">
                    {sel.replay.state === "playing" ? (
                      <button className="btn small" disabled={!!act.busy} onClick={() => act.run("pause", () => api.post(`/api/ops/telemetry/${sel.id}/pause`)).then(fleet.refresh)}>
                        Pause replay
                      </button>
                    ) : (
                      <button className="btn small" disabled={!!act.busy} onClick={() => act.run("play", () => api.post(`/api/ops/telemetry/${sel.id}/play`)).then(fleet.refresh)}>
                        Resume replay
                      </button>
                    )}
                    <button className="btn small" disabled={!!act.busy} onClick={() => act.run("step", () => api.post(`/api/ops/telemetry/${sel.id}/step`)).then(fleet.refresh)}>
                      Step one sample
                    </button>
                  </div>
                )}
                {sel.stale && <div className="callout fail small"><div className="grow"><b>Telemetry stale</b>No fix in the last {stale}s. Position shown is the last known fix, not live.</div></div>}
                <ol className="list small" style={{ maxHeight: 180, overflow: "auto", border: "1px solid var(--line)", borderRadius: 6 }}>
                  {sel.trail.slice().reverse().map((t: any, i: number) => (
                    <li key={i} className="row between" style={{ padding: "5px 10px" }}>
                      <span className="mono">{fmtClock(t.recorded_at)}</span>
                      <span className="mono muted">
                        {t.lat.toFixed(4)}, {t.lng.toFixed(4)}
                      </span>
                      <span className="tag">{t.source}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          )}
          {sel && (
            <section className="panel" aria-labelledby="up-h">
              <div className="panel-head">
                <h2 id="up-h">Upload samples · {sel.name}</h2>
              </div>
              <form
                className="panel-body stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  let samples: unknown;
                  try {
                    samples = JSON.parse(upload);
                  } catch {
                    onError("Samples must be a JSON array of {lat, lng, recorded_at}");
                    return;
                  }
                  const r: any = await act.run("upload", () => api.post("/api/ops/telemetry/upload", { unit_id: sel.id, samples }));
                  if (r) {
                    onError(`Uploaded ${r.inserted} sample(s); ${r.ignored_duplicates} duplicate(s) ignored`, "info");
                    setUpload("");
                    fleet.refresh();
                  }
                }}
              >
                <textarea className="input mono small" rows={5} placeholder='[{"lat":40.02,"lng":-75.01,"recorded_at":"2026-11-30T22:00:00Z"}]' value={upload} onChange={(e) => setUpload(e.target.value)} aria-label="Samples JSON" />
                <div className="row wrap">
                  <button type="button" className="btn small ghost" onClick={() => setUpload(sampleTemplate())}>
                    Fill example samples
                  </button>
                  <button type="submit" className="btn small dark" disabled={!upload.trim() || !!act.busy}>
                    Upload samples
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
