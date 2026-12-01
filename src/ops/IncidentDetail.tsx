// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import type { Notify } from "./OpsApp";
import { DispatchSummary } from "./OpsBoard";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAction, usePoll } from "../hooks";
import { SiteMap } from "../components/SiteMap";
import { BotTag, FactList, IncidentPill, Pill, RevisionTrack, RunPill, RunRail, Sim, StatusSteps, Timeline, UnitPill, fmtClock } from "../components/ui";

export function IncidentDetail({ onError }: { onError: Notify }) {
  const { id } = useParams();
  const d = usePoll<any>(`/api/ops/incidents/${id}`, 1500);
  const fleet = usePoll<any>("/api/ops/fleet", 3000);
  const act = useAction(onError);
  const [shownRev, setShownRev] = useState<number | null>(null);
  const [reviewer, setReviewer] = useState("");
  if (d.error) return <div className="page"><div className="callout fail"><div className="grow"><b>Incident not available</b>{d.error.message}</div></div></div>;
  if (!d.data) return <div className="page muted">Loading incident…</div>;
  const inc = d.data;
  const revNum = shownRev ?? inc.current_revision;
  const rev = inc.revisions.find((r: any) => r.revision === revNum);
  const assignRun = inc.runs.find((r: any) => r.outcome?.unit);
  const post = (key: string, path: string, body: unknown = {}) => act.run(key, () => api.post(path, body)).then((r) => (d.refresh(), r));
  return (
    <main className="page">
      <p className="small" style={{ marginBottom: 8 }}>
        <Link to="/ops">← Operations board</Link>
      </p>
      <div className="page-head">
        <div>
          <div className="row wrap incident-meta">
            <span className="mono">{inc.ref}</span>
            <IncidentPill status={inc.status} label={inc.status_label} />
          </div>
          <h1>{inc.nature} · {inc.location}</h1>
          <p>{inc.site.name} · {inc.customer}</p>
        </div>
        <div className="incident-progress">
          <StatusSteps status={inc.status} />
        </div>
      </div>
      {inc.review_reason && (
        <div className="callout review" style={{ marginBottom: 14 }}>
          <div className="grow">
            <b>Dispatch review</b>
            {inc.review_reason}
          </div>
          <button className="btn small" disabled={!!act.busy} onClick={() => post("resolve", `/api/ops/incidents/${inc.id}/review/resolve`)}>
            {inc.status === "needs_review" && !inc.unit ? "Re-run dispatch automation" : "Mark reviewed"}
          </button>
        </div>
      )}
      <div className="detail">
        <div className="stack">
          <section className="panel" aria-labelledby="as-h">
            <div className="panel-head">
              <h2 id="as-h">Assignment</h2>
              {inc.unit && <UnitPill status={inc.unit.status} />}
            </div>
            <div className="panel-body stack">
              <DispatchSummary incident={inc} />
              {assignRun ? (
                <>
                  <div className="small muted row">
                    Why this unit · <BotTag bot={assignRun.bot} />
                  </div>
                  <p data-testid="assignment-rationale">“{assignRun.outcome.rationale}”</p>
                </>
              ) : (
                <p className="muted">Waiting for the dispatch routine to choose a unit.</p>
              )}
              <div className="row wrap between">
                <span className="small muted">Revisions · acknowledgements</span>
                <RevisionTrack revisions={inc.revisions} current={inc.current_revision} acked={inc.acked_revision} />
              </div>
            </div>
          </section>

          <section className="panel" aria-labelledby="br-h">
            <div className="panel-head">
              <h2 id="br-h">Responder brief</h2>
              <div className="row wrap">
                {inc.revisions.map((r: any) => (
                  <button key={r.revision} className={`btn small${r.revision === revNum ? " dark" : ""}`} onClick={() => setShownRev(r.revision)} aria-pressed={r.revision === revNum}>
                    rev {r.revision}
                  </button>
                ))}
              </div>
            </div>
            {!rev ? (
              <div className="empty">No published brief yet.</div>
            ) : (
              <div className="panel-body stack">
                <div className="row between">
                  <b>{rev.summary}</b>
                  <span className="mono small muted">{fmtClock(rev.created_at)}</span>
                </div>
                {rev.changed_fields.length > 0 && (
                  <div className="callout ember">
                    <div className="grow">
                      <b>Changed in revision {rev.revision}</b>
                      <div className="diff">
                        {rev.changed_fields.map((c: any) => (
                          <div key={c.field} style={{ display: "contents" }}>
                            <span className="lbl small">{c.field}</span>
                            <span>
                              <span className="from">{c.from ?? "—"}</span> → <span className="to">{c.to}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                <FactList facts={rev.facts} changed={rev.changed_fields.map((c: any) => c.field)} />
                <div className="small muted">Bot rationale: “{rev.rationale}”</div>
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="sp-h">
            <div className="panel-head">
              <h2 id="sp-h">Site plan</h2>
              <Sim />
            </div>
            <div className="panel-body">
              {fleet.data ? (
                <SiteMap geo={fleet.data.geo} units={fleet.data.units.filter((u: any) => u.id === inc.unit?.id)} features={inc.site_features} selected={inc.unit?.id} highlightFeature={inc.location_feature_id} mode="site" />
              ) : (
                <div className="muted">Loading map…</div>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="ems-h">
            <div className="panel-head">
              <h2 id="ems-h">EMS handoff (optional)</h2>
              <Pill tone={inc.ems.review_state === "reviewed" ? "ok" : inc.ems.review_state === "awaiting_review" ? "pending" : "neutral"}>
                {inc.ems.review_state === "reviewed" ? "Clinician reviewed" : inc.ems.review_state === "awaiting_review" ? "Awaiting clinician review" : "No observations"}
              </Pill>
            </div>
            <div className="panel-body stack">
              <p className="tiny muted">Fictional data. This is a sourced handoff for clinician review, not clinical guidance.</p>
              <div className="grid2">
                <div>
                  <div className="small muted" style={{ fontWeight: 650 }}>Reported (caller)</div>
                  <ul className="small" style={{ paddingLeft: 18, margin: "4px 0" }}>
                    {inc.ems.reported.map((r: any) => (
                      <li key={r.source}>
                        {r.text} <span className="src report">{r.source}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="small muted" style={{ fontWeight: 650 }}>Observed (crew)</div>
                  {inc.ems.observed.length ? (
                    <ul className="small" style={{ paddingLeft: 18, margin: "4px 0" }}>
                      {inc.ems.observed.map((o: any, i: number) => (
                        <li key={i}>
                          {o.text} <span className="faint">· {o.by}, {fmtClock(o.at)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="small muted">None yet.</p>
                  )}
                </div>
              </div>
              {inc.ems.review_state === "reviewed" ? (
                <p className="small">Reviewed by {inc.ems.reviewer} at {fmtClock(inc.ems.reviewed_at)}.</p>
              ) : inc.ems.review_state === "awaiting_review" ? (
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    post("ems", `/api/ops/incidents/${inc.id}/ems/review`, { reviewer });
                  }}
                >
                  <input className="input grow" placeholder="Reviewing clinician (fictional)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} aria-label="Reviewing clinician" />
                  <button className="btn small dark" disabled={!reviewer.trim() || !!act.busy}>
                    Record clinician review
                  </button>
                </form>
              ) : null}
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="panel" aria-labelledby="cad-h">
            <div className="panel-head">
              <h2 id="cad-h">
                CAD sync <Sim />
              </h2>
              {inc.cad && <Pill tone={inc.cad.state === "synced" ? "ok" : inc.cad.state === "failed" ? "fail" : "pending"}>{inc.cad.state === "synced" ? "Synced" : inc.cad.state === "failed" ? "Sync failed" : "Sync pending"}</Pill>}
            </div>
            <div className="panel-body stack">
              {!inc.cad ? (
                <p className="muted small">A CAD record is created when a unit is assigned.</p>
              ) : (
                <>
                  <dl className="kv">
                    <dt>External ID</dt>
                    <dd className="mono" data-testid="cad-external-id">{inc.cad.external_id ?? "not linked yet"}</dd>
                    <dt>Revision</dt>
                    <dd className="mono">
                      app rev {inc.cad.desired_revision} · CAD rev {inc.cad.synced_revision ?? "—"}
                    </dd>
                    <dt>Status</dt>
                    <dd className="mono">
                      app {inc.cad.desired_status} · CAD {inc.cad.synced_status ?? "—"}
                    </dd>
                    <dt>Attempts</dt>
                    <dd>{inc.cad.attempts}</dd>
                  </dl>
                  {inc.cad.state === "failed" && (
                    <div className="callout fail">
                      <div className="grow">
                        <b>CAD didn't accept the update</b>
                        {inc.cad.last_error}. The responder brief is published and unaffected.
                      </div>
                      <button className="btn small" disabled={!!act.busy} onClick={() => post("cad", `/api/ops/incidents/${inc.id}/cad/retry`)}>
                        Retry CAD sync
                      </button>
                    </div>
                  )}
                  <Link className="small" to="/cad-sim">
                    Open CAD simulator →
                  </Link>
                </>
              )}
            </div>
          </section>

          <section className="panel" aria-labelledby="runs-h">
            <div className="panel-head">
              <h2 id="runs-h">Automation runs</h2>
              <span className="count">{inc.runs.length}</span>
            </div>
            <ul className="list">
              {inc.runs.map((r: any) => (
                <li key={r.id}>
                  <div className="row between">
                    <span className="mono small">{r.id}</span>
                    <RunPill run={r} />
                  </div>
                  <RunRail run={r} />
                  {r.outcome?.reason && <div className="small muted" style={{ marginTop: 6 }}>{r.outcome.reason}</div>}
                  {r.outcome?.message && <div className="small muted" style={{ marginTop: 6 }}>{r.outcome.message}</div>}
                  {r.last_error && <div className="small" style={{ color: "var(--fail)", marginTop: 6 }}>{r.last_error}</div>}
                  {(r.status === "failed" || r.overdue) && (
                    <button className="btn small" style={{ marginTop: 6 }} disabled={!!act.busy} onClick={() => post(`retry-${r.id}`, `/api/ops/runs/${r.id}/retry`)}>
                      Retry run
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="panel-body row wrap" style={{ borderTop: "1px solid var(--line)" }}>
              <button
                className="btn small ghost"
                disabled={!!act.busy || !inc.runs.some((r: any) => r.status === "succeeded")}
                title="Simulation: deliver the first run's decision late with a new idempotency key"
                onClick={() =>
                  post("delayed", `/api/ops/incidents/${inc.id}/simulate-delayed-callback`).then((x: any) => x && onError(`Delayed callback → HTTP ${x.http_status}: ${x.result.message ?? x.result.error}`, "info"))
                }
              >
                Send delayed callback <Sim />
              </button>
            </div>
          </section>

          <section className="panel" aria-labelledby="tl-h">
            <div className="panel-head">
              <h2 id="tl-h">Timeline</h2>
            </div>
            <div className="panel-body">
              <Timeline items={inc.timeline} />
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
