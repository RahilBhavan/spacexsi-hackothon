// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { useState } from "react";
import { api } from "../api";
import { useAction, usePoll } from "../hooks";
import { SiteMap } from "../components/SiteMap";
import { FactList, Pill, RevisionTrack, SignedOut, Sim, Toast, TopBar, fmtClock, useFlash } from "../components/ui";

export function CrewView() {
  const a = usePoll<any>("/api/ops/crew/assignment", 1500);
  const fleet = usePoll<any>("/api/ops/fleet", 3000);
  const flash = useFlash();
  const act = useAction(flash.setMsg);
  const [obs, setObs] = useState("");
  if (a.error) return <SignedOut error={a.error} />;
  if (!a.data) return <div className="crew muted">Loading assignment…</div>;
  const { unit, incident: inc } = a.data;
  const post = (key: string, path: string, body: unknown) => act.run(key, () => api.post(path, body)).then((r) => (a.refresh(), r));
  const latest = inc?.revisions[inc.revisions.length - 1];
  const pending = inc && inc.ack_pending;
  return (
    <>
      <TopBar area={`Crew · ${unit?.name ?? ""}`} user={a.data.user} />
      <main className="crew stack">
        <div className="row between">
          <div>
            <h1 className="crew-unit-title">{unit?.name}</h1>
            <div className="small muted">
              {unit?.station} · <Sim />
            </div>
          </div>
          <Pill tone={unit?.status === "available" ? "ok" : "ember"}>{unit?.status.replace("_", " ")}</Pill>
        </div>

        {!inc ? (
          <div className="panel panel-body">
            <h2>No active assignment</h2>
            <p className="muted" style={{ marginTop: 4 }}>New assignments appear here automatically. Keep this screen open.</p>
          </div>
        ) : (
          <>
            <section className={`crew-banner stack${pending ? "" : " ok"}`} aria-label="Current incident revision">
              <div data-testid="crew-banner" role="status">
                <div className="row between">
                  <span className="mono">{inc.ref}</span>
                  <span className="mono">rev {inc.current_revision}</span>
                </div>
                <h2>{inc.location}</h2>
                <p>{inc.nature} · {inc.site.name}</p>
                <p style={{ marginTop: 8, fontWeight: 650 }}>
                  {pending ? (inc.acked_revision ? `Revision ${inc.current_revision} published — you acknowledged revision ${inc.acked_revision} only` : `Revision ${inc.current_revision} needs your acknowledgment`) : `Revision ${inc.current_revision} acknowledged`}
                </p>
              </div>

              {latest?.changed_fields.length > 0 && (
                <div
                  key={`${inc.id}:${latest.revision}`}
                  className="revision-change stack tight"
                  data-testid="crew-changes"
                  style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--space-3)", overflowWrap: "anywhere" }}
                >
                  <b>What changed in revision {latest.revision}</b>
                  {latest.changed_fields.map((c: any) => (
                    <div key={c.field} className="small">
                      <span style={{ textTransform: "capitalize", fontWeight: 650 }}>{c.field}:</span> <span className="from" style={{ textDecoration: "line-through", opacity: 0.7 }}>{c.from ?? "—"}</span> → <b>{c.to}</b>
                    </div>
                  ))}
                </div>
              )}

              {pending ? (
                <button className="btn big primary acknowledge" disabled={!!act.busy} onClick={() => post("ack", `/api/ops/crew/incidents/${inc.id}/ack`, { revision: inc.current_revision })}>
                  {act.busy === "ack" ? "Acknowledging…" : `Acknowledge revision ${inc.current_revision}`}
                </button>
              ) : null}
            </section>

            <div className="statusbar">
              <button className="btn big dark" disabled={!!act.busy || inc.status !== "assigned"} onClick={() => post("enroute", `/api/ops/crew/incidents/${inc.id}/status`, { status: "en_route" })}>
                {inc.status === "assigned" ? "Mark en route" : "En route ✓"}
              </button>
              <button className="btn big dark" disabled={!!act.busy || !["assigned", "en_route"].includes(inc.status)} onClick={() => post("onscene", `/api/ops/crew/incidents/${inc.id}/status`, { status: "on_scene" })}>
                {inc.status === "on_scene" ? "On scene ✓" : "Mark on scene"}
              </button>
            </div>

            <section className="panel">
              <div className="panel-head">
                <h2>Brief · rev {latest?.revision}</h2>
                <RevisionTrack revisions={inc.revisions} current={inc.current_revision} acked={inc.acked_revision} />
              </div>
              <div className="panel-body">
                <p style={{ fontWeight: 650, marginBottom: 6 }}>{latest?.summary}</p>
                {latest && <FactList facts={latest.facts} changed={latest.changed_fields.map((c: any) => c.field)} />}
                <p className="tiny muted" style={{ marginTop: 8 }}>Published {fmtClock(latest?.created_at)} · every fact shows its source.</p>
              </div>
            </section>

            {fleet.data && (
              <section className="panel">
                <div className="panel-head">
                  <h2>Site plan</h2>
                  <Sim />
                </div>
                <div className="panel-body">
                  <SiteMap geo={fleet.data.geo} units={fleet.data.units.filter((u: any) => u.id === unit.id)} features={inc.site_features} selected={unit.id} highlightFeature={inc.location_feature_id} mode="site" />
                </div>
              </section>
            )}

            <section className="panel">
              <div className="panel-head">
                <h2>EMS observation</h2>
                <span className="tiny muted">for clinician review</span>
              </div>
              <form
                className="panel-body stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await post("ems", `/api/ops/crew/incidents/${inc.id}/ems`, { text: obs });
                  if (r) setObs("");
                }}
              >
                <textarea className="input" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="What the crew observed (fictional data only)" aria-label="Crew observation" />
                <button className="btn" disabled={!obs.trim() || !!act.busy}>
                  Add observation
                </button>
                {inc.ems.observed.length > 0 && <p className="tiny muted">{inc.ems.observed.length} observation(s) sent · {inc.ems.review_state === "reviewed" ? "clinician reviewed" : "awaiting clinician review"}</p>}
              </form>
            </section>
          </>
        )}
      </main>
      <Toast message={flash.msg} onClose={flash.clear} />
    </>
  );
}
