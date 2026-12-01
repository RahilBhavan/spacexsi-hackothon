// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import type { Notify } from "./OpsApp";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAction } from "../hooks";
import { Ago, BotTag, IncidentPill, Pill, RequestPill, RunPill, RunRail, Sim, UnitPill, fmtClock, fmtWindow } from "../components/ui";

type IncidentDispatchState = {
  unit: { name: string } | null;
  current_revision: number;
  ack_pending: boolean;
  cad: { state: "pending" | "failed" | "synced"; synced_revision: number | null } | null;
};

export function DispatchSummary({ incident }: { incident: IncidentDispatchState }) {
  const { unit, current_revision: revision, ack_pending: ackPending, cad } = incident;

  return (
    <dl className="kv">
      <dt>Assigned unit</dt>
      <dd><b>{unit?.name ?? "Unassigned"}</b></dd>
      <dt>Current brief</dt>
      <dd>{revision > 0 ? <b className="mono">Revision {revision}</b> : "Not published"}</dd>
      <dt>Crew</dt>
      <dd>
        {revision === 0 ? "Awaiting brief" : (
          <Pill tone={ackPending ? "ember" : "ok"}>
            {ackPending ? "Acknowledgment pending" : "Acknowledged"}
          </Pill>
        )}
      </dd>
      <dt>CAD</dt>
      <dd>
        {cad ? (
          <Pill tone={cad.state === "synced" ? "ok" : cad.state === "failed" ? "fail" : "pending"}>
            {cad.state === "synced" ? `Revision ${cad.synced_revision} synced` : cad.state === "failed" ? "Sync failed" : "Sync pending"}
          </Pill>
        ) : "No record yet"}
      </dd>
    </dl>
  );
}

export function OpsBoard({ board, refresh, onError }: { board: any; refresh: () => void; onError: Notify }) {
  const act = useAction(onError);
  const run = (key: string, fn: () => Promise<unknown>) =>
    act.run(key, fn).then((r) => {
      refresh();
      return r;
    });
  return (
    <main className="page operations-page">
      <div className="page-head">
        <div>
          <h1>Operations board</h1>
          <p>Incidents, apparatus, coverage and automation.</p>
        </div>
        <div className="row small muted">
          Bot: <BotTag bot={board.bot_mode} />
        </div>
      </div>

      {board.review.length > 0 && (
        <section className="panel" style={{ marginBottom: 14, borderColor: "#b9cbe3" }} aria-labelledby="rq-h">
          <div className="panel-head" style={{ background: "var(--review-tint)" }}>
            <h2 id="rq-h">Review queue</h2>
            <span className="count">{board.review.length}</span>
          </div>
          <ul className="list">
            {board.review.map((r: any, i: number) => (
              <li key={i} className="row between">
                <div className="grow">
                  <div className="row">
                    <span className="mono">{r.ref}</span>
                    <Pill tone="review">{r.kind === "booking" ? "Booking exception" : "Dispatch review"}</Pill>
                  </div>
                  <div className="small" style={{ marginTop: 3 }}>{r.reason}</div>
                  {r.alternative && <div className="small muted">Alternative offered: {r.alternative.service_name}, {fmtWindow(r.alternative.starts_at, r.alternative.ends_at)}</div>}
                </div>
                {r.kind === "incident" && (
                  <Link className="btn small" to={`/ops/incidents/${r.id}`}>
                    Open incident
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="board">
        <div className="col">
          <section className="panel incident-lane" aria-labelledby="in-h">
            <div className="panel-head">
              <h2 id="in-h">Incidents</h2>
              <span className="count">{board.incidents.length}</span>
            </div>
            {!board.incidents.length ? (
              <div className="empty">No incidents. Reports from covered sites appear here.</div>
            ) : (
              <ul className="list">
                {board.incidents.map((i: any) => (
                  <li key={i.id} data-testid={`ops-incident-${i.ref}`} className={i.ack_pending ? "incident-awaiting" : undefined}>
                    <div className="row wrap between">
                      <Link to={`/ops/incidents/${i.id}`} className="row wrap" style={{ textDecoration: "none" }}>
                        <span className="mono">{i.ref}</span>
                        <b>{i.location}</b>
                      </Link>
                      <IncidentPill status={i.status} label={i.status_label} />
                    </div>
                    <div className="small muted">{i.nature} · {i.customer}</div>
                    <div style={{ marginBlock: "var(--space-3)" }}>
                      <DispatchSummary incident={i} />
                    </div>
                    <div style={{ marginTop: 8 }}>
                      <Link className="btn small" to={`/ops/incidents/${i.id}`}>
                        Open incident
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel" aria-labelledby="rqs-h">
            <div className="panel-head">
              <h2 id="rqs-h">Booking requests</h2>
              <span className="count">{board.requests.length} open</span>
            </div>
            {!board.requests.length ? (
              <div className="empty">No open or exception requests.</div>
            ) : (
              <ul className="list">
                {board.requests.map((r: any) => (
                  <li key={r.id}>
                    <div className="row between">
                      <span>
                        <span className="mono">{r.ref}</span> {r.service}
                      </span>
                      <RequestPill status={r.status} />
                    </div>
                    <div className="small muted">{r.site} · {fmtWindow(r.starts_at, r.ends_at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="col">
          <section className="panel" aria-labelledby="sh-h">
            <div className="panel-head">
              <h2 id="sh-h">Upcoming shifts</h2>
              <span className="count">{board.shifts.length}</span>
            </div>
            {!board.shifts.length ? (
              <div className="empty">No staffed shifts yet. Confirmed bookings appear here.</div>
            ) : (
              <ul className="list">
                {board.shifts.map((s: any) => (
                  <li key={s.id} data-testid={`shift-${s.ref}`}>
                    <div className="row between">
                      <b>{s.site}</b>
                      <span className="mono small">{s.ref}</span>
                    </div>
                    <div className="small">{fmtWindow(s.starts_at, s.ends_at)} · {s.service}</div>
                    <div className="small muted">
                      {s.crew} ({s.crew_lead}) · {s.apparatus} <Sim />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="panel" aria-labelledby="ap-h">
            <div className="panel-head">
              <h2 id="ap-h">
                Apparatus <Sim />
              </h2>
              <Link className="btn small ghost" to="/ops/fleet">
                Open fleet map
              </Link>
            </div>
            <ul className="list">
              {board.units.map((u: any) => (
                <li key={u.id} className="unit-row" data-testid={`unit-${u.id}`}>
                  <div>
                    <b>{u.name}</b> <span className="small muted">· {u.dispatchable ? "response" : "booking only"}</span>
                    <div className="small muted">{u.incident ? <Link to={`/ops/incidents/${u.incident.id}`}>{u.incident.ref}</Link> : u.status_note ?? u.station}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <UnitPill status={u.status} />
                    <div>
                      <Ago iso={u.latest?.recorded_at} staleAfter={45} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="col">
          <section className="panel" aria-labelledby="run-h">
            <div className="panel-head">
              <h2 id="run-h">Workflow runs</h2>
              <span className="count">overdue after {board.overdue_seconds}s</span>
            </div>
            {!board.runs.length ? (
              <div className="empty">No automation runs yet. Each booking and incident report starts one.</div>
            ) : (
              <ul className="list">
                {board.runs.map((r: any) => (
                  <li key={r.id} data-testid={`run-${r.id}`}>
                    <div className="row wrap between">
                      <span className="row wrap">
                        <b>{r.kind === "booking" ? "Book coverage" : "Dispatch / revise"}</b>
                        <span className="mono small">{r.subject_ref}</span>
                      </span>
                      <RunPill run={r} />
                    </div>
                    <div className="tiny muted mono">
                      {r.id} · {fmtClock(r.created_at)} · {r.bot === "grok" ? "Grok Bot" : "fixture bot"} · attempt {Math.max(1, r.attempts)}
                    </div>
                    <RunRail run={r} />
                    {r.last_error && <div className="small" style={{ color: "var(--fail)", marginTop: 6 }}>{r.last_error}</div>}
                    {r.outcome?.reason && <div className="small muted" style={{ marginTop: 6 }}>{r.outcome.reason}</div>}
                    {r.outcome?.rationale && <div className="small muted" style={{ marginTop: 6 }}>“{r.outcome.rationale}”</div>}
                    <div className="row wrap" style={{ marginTop: 8 }}>
                      {(r.status === "failed" || r.overdue) && (
                        <button className="btn small" disabled={!!act.busy} onClick={() => run(`retry-${r.id}`, () => api.post(`/api/ops/runs/${r.id}/retry`))}>
                          Retry run
                        </button>
                      )}
                      {["succeeded", "needs_review"].includes(r.status) && (
                        <button
                          className="btn small ghost"
                          title="Simulation: re-send the same callback with the same idempotency key"
                          disabled={!!act.busy}
                          onClick={() => run(`dup-${r.id}`, () => api.post(`/api/ops/runs/${r.id}/replay-callback`)).then((x: any) => x && onError(`Duplicate callback → HTTP ${x.http_status}: ${x.result.replayed ? "ignored (already applied)" : x.result.error}`, "info"))}
                        >
                          Replay callback <Sim />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <SimControls flags={board.flags} botMode={board.bot_mode} run={run} busy={act.busy} />
        </div>
      </div>
    </main>
  );
}

function SimControls({ flags, botMode, run, busy }: { flags: Record<string, boolean>; botMode: string; run: (k: string, fn: () => Promise<unknown>) => Promise<unknown>; busy: string | null }) {
  // Optimistic: reflect the click immediately; server state wins on the next poll.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const flagKey = JSON.stringify(flags);
  useEffect(() => setLocal({}), [flagKey]);
  const view = { ...flags, ...local };
  const toggle = (key: string) => {
    const value = !view[key];
    setLocal((l) => ({ ...l, [key]: value }));
    return run(key, () => api.post("/api/ops/sim/flags", { key, value }));
  };
  return (
    <section className="panel" aria-labelledby="sim-h">
      <div className="panel-head">
        <h2 id="sim-h">
          Simulation controls <Sim />
        </h2>
      </div>
      <div className="panel-body stack tight small">
        <label className="row">
          <input type="checkbox" checked={!!view.fail_webhook_booking} onChange={() => toggle("fail_webhook_booking")} disabled={!!busy} />
          Fail the next booking webhook (HTTP 503)
        </label>
        <label className="row">
          <input type="checkbox" checked={!!view.fail_webhook_response} onChange={() => toggle("fail_webhook_response")} disabled={!!busy} />
          Fail the next response webhook (HTTP 503)
        </label>
        {botMode === "fixture" && (
          <label className="row">
            <input type="checkbox" checked={!!view.fixture_paused} onChange={() => toggle("fixture_paused")} disabled={!!busy} />
            Pause fixture bot after accepting (runs go overdue)
          </label>
        )}
        <p className="muted tiny">CAD outage and status events live in the <Link to="/cad-sim">CAD simulator</Link>. Delayed-callback replay is on each incident.</p>
        <div className="row" style={{ marginTop: 4 }}>
          <button
            className="btn small danger"
            disabled={!!busy}
            onClick={() => {
              if (confirm("Reset all demo data (bookings, incidents, CAD records) to the seeded fixture?")) run("reset", () => api.post("/api/ops/sim/reset"));
            }}
          >
            Reset demo data
          </button>
        </div>
      </div>
    </section>
  );
}
