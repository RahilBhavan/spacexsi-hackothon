// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { useMemo, useRef, useState } from "react";
import { api, clientKey } from "../api";
import { useAction, usePoll } from "../hooks";
import {
  BotTag, CUSTOMER_BOOKING_RAIL, CUSTOMER_RESPONSE_RAIL, IncidentPill, RequestPill, RunRail, SignedOut, Sim, StatusSteps, Toast, TopBar, fmtClock, fmtWindow, useFlash,
} from "../components/ui";
import "./customer.css";

type CoverageSummary = { ref: string; status: string; starts_at: string; ends_at: string; site: { name: string } };
type IncidentSummary = {
  ref: string;
  status: string;
  status_label: string;
  location: string | null;
  unit: string | null;
  automation: { status: string; overdue: boolean } | null;
  automation_pending: boolean;
};

function responseSummary(incident: IncidentSummary) {
  if (incident.unit) return incident.unit;
  if (incident.status === "needs_review") return "A dispatcher is reviewing this report";
  if (incident.status === "cleared") return "Report closed";
  if (incident.automation?.status === "failed" || incident.automation?.overdue) {
    return "Dispatch automation needs a retry";
  }
  return incident.automation_pending ? "Awaiting engine assignment" : "No engine assigned";
}

const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function CustomerApp() {
  const me = usePoll<any>("/api/customer/me", 60000);
  const ov = usePoll<any>("/api/customer/overview", 1500);
  const flash = useFlash();
  const coverageStatus = useRef<HTMLHeadingElement>(null);
  const responseStatus = useRef<HTMLHeadingElement>(null);
  const showStatus = async (heading: HTMLHeadingElement | null) => {
    await ov.refresh();
    heading?.focus();
  };
  if (me.error) return <SignedOut error={me.error} />;
  if (!me.data || !ov.data) return <div className="page muted">Loading your sites…</div>;
  const site = me.data.sites[0];
  const confirmed = ov.data.requests.filter((r: any) => r.status === "confirmed" && Date.parse(r.ends_at) > Date.now());
  const latestCoverage: CoverageSummary | undefined = ov.data.requests[0];
  const latestIncident: IncidentSummary | undefined =
    ov.data.incidents.find((incident: IncidentSummary) => incident.status !== "cleared") ?? ov.data.incidents[0];
  return (
    <>
      <TopBar area="Site portal" user={me.data.user} />
      <main className="page customer-page">
        <div className="page-head">
          <div>
            <h1>{site.name}</h1>
            <p>
              {me.data.customer.name} · {site.address}
            </p>
          </div>
          <div className="row small muted">
            Automation: <BotTag bot={me.data.bot_mode} />
          </div>
        </div>
        <div className="panel customer-status">
          <section aria-labelledby="coverage-status-h">
            <h2 id="coverage-status-h" ref={coverageStatus} tabIndex={-1}>Latest coverage request</h2>
            <div role="status">
              {latestCoverage ? (
                <>
                  <RequestPill status={latestCoverage.status} />
                  <p className="small muted">{latestCoverage.site.name} · {fmtWindow(latestCoverage.starts_at, latestCoverage.ends_at)}</p>
                </>
              ) : <p className="small muted">No coverage requested yet.</p>}
            </div>
            {latestCoverage && <a href={`#booking-${latestCoverage.ref}`}>View booking <span className="mono">{latestCoverage.ref}</span></a>}
          </section>
          <section aria-labelledby="response-status-h">
            <h2 id="response-status-h" ref={responseStatus} tabIndex={-1}>Smoke response</h2>
            <div role="status">
              {latestIncident ? (
                <>
                  <div className="row customer-response">
                    <strong>{responseSummary(latestIncident)}</strong>
                    {latestIncident.unit && <Sim />}
                    <IncidentPill status={latestIncident.status} label={latestIncident.status_label} />
                  </div>
                  <p className="small muted">{latestIncident.location ?? "Location pending"}</p>
                </>
              ) : <p className="small muted">No smoke reported yet.</p>}
            </div>
            {latestIncident && <a href={`#incident-${latestIncident.ref}`}>View report <span className="mono">{latestIncident.ref}</span></a>}
          </section>
        </div>
        <div className="two">
          <div className="stack">
            <BookingForm me={me.data} coverageConfirmed={confirmed.length > 0} onDone={() => showStatus(coverageStatus.current)} onError={flash.setMsg} />
            <ReportForm site={site} bookings={confirmed} coveragePending={latestCoverage?.status === "pending"} onDone={() => showStatus(responseStatus.current)} onError={flash.setMsg} />
          </div>
          <div className="stack">
            <IncidentList incidents={ov.data.incidents} site={site} onChange={ov.refresh} onError={flash.setMsg} />
            <BookingList requests={ov.data.requests} me={me.data} onChange={ov.refresh} onError={flash.setMsg} />
          </div>
        </div>
      </main>
      <Toast message={flash.msg} onClose={flash.clear} />
    </>
  );
}

function BookingForm({ me, coverageConfirmed, onDone, onError }: { me: any; coverageConfirmed: boolean; onDone: () => void; onError: (m: string) => void }) {
  const [siteId, setSiteId] = useState(me.sites[0].id);
  const [service, setService] = useState("svc_fire_watch");
  const [start, setStart] = useState(toLocalInput(me.default_window.startsAt));
  const [end, setEnd] = useState(toLocalInput(me.default_window.endsAt));
  const [notes, setNotes] = useState("Enter via Gate A. Knox box on the gate post. Night guard: ext. 220.");
  const [key, setKey] = useState(clientKey());
  const act = useAction(onError);
  const svc = me.services.find((s: any) => s.id === service);
  const hours = (Date.parse(end) - Date.parse(start)) / 3600000;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await act.run("book", () =>
      api.post("/api/customer/coverage-requests", { site_id: siteId, service_id: service, starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), access_notes: notes, client_key: key }),
    );
    if (r) {
      setKey(clientKey());
      onDone();
    }
  };
  return (
    <section className="panel" aria-labelledby="book-h">
      <div className="panel-head">
        <h2 id="book-h">Request coverage</h2>
      </div>
      <form className="panel-body stack" onSubmit={submit}>
        {me.sites.length > 1 && (
          <div className="field">
            <label htmlFor="site">Site</label>
            <select id="site" className="input" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {me.sites.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <span className="label" id="svc-l">Service</span>
          <div className="segmented" role="radiogroup" aria-labelledby="svc-l">
            {me.services.map((s: any) => (
              <label key={s.id}>
                <input type="radio" name="service" value={s.id} checked={service === s.id} onChange={() => setService(s.id)} />
                {s.name}
              </label>
            ))}
          </div>
          <span className="hint">{svc?.description} {svc ? `${svc.min_hours}–${svc.max_hours} h.` : ""}</span>
        </div>
        <div className="grid2">
          <div className="field">
            <label htmlFor="start">Starts</label>
            <input id="start" className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="end">Ends</label>
            <input id="end" className="input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required />
          </div>
        </div>
        <div className="small muted">{Number.isFinite(hours) && hours > 0 ? `${hours.toFixed(1)} hour window` : "End must be after start"}</div>
        <div className="field">
          <label htmlFor="notes">Access notes</label>
          <textarea id="notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <button className={`btn ${coverageConfirmed ? "dark" : "primary"}`} type="submit" disabled={act.busy === "book"}>
          {act.busy === "book" ? "Sending request…" : "Request coverage"}
        </button>
      </form>
    </section>
  );
}

function ReportForm({ site, bookings, coveragePending, onDone, onError }: { site: any; bookings: any[]; coveragePending: boolean; onDone: () => void; onError: (m: string) => void }) {
  const [booking, setBooking] = useState<string>("");
  const [feature, setFeature] = useState("feat_b2");
  const [desc, setDesc] = useState("Smoke coming from the roof vents. No visible flame from the yard.");
  const [key, setKey] = useState(clientKey());
  const act = useAction(onError);
  const chosen = booking || bookings[0]?.id || "";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await act.run("report", () => api.post("/api/customer/incidents", { coverage_request_id: chosen, location_feature_id: feature, description: desc, client_key: key }));
    if (r) {
      setKey(clientKey());
      onDone();
    }
  };
  return (
    <section className={`panel${bookings.length ? " report-ready" : ""}`} aria-labelledby="rep-h">
      <div className="panel-head">
        <h2 id="rep-h">Report an incident</h2>
      </div>
      {!bookings.length ? (
        <div className="empty">
          You can report an incident once a coverage booking is confirmed. {coveragePending ? "Your request is pending." : "Book coverage first."}
        </div>
      ) : (
        <form className="panel-body stack" onSubmit={submit}>
          <div className="callout ember small">
            <div className="grow">
              <b>Simulated demo.</b> Call 911 for a real emergency. This sends a synthetic report to the contractor's simulated dispatch.
            </div>
          </div>
          {bookings.length > 1 && (
            <div className="field">
              <label htmlFor="cov">Coverage</label>
              <select id="cov" className="input" value={chosen} onChange={(e) => setBooking(e.target.value)}>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.ref} · {fmtWindow(b.starts_at, b.ends_at)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <span className="label" id="loc-l">Where is the smoke?</span>
            <div className="segmented" role="radiogroup" aria-labelledby="loc-l">
              {site.features.map((f: any) => (
                <label key={f.id}>
                  <input type="radio" name="loc" value={f.id} checked={feature === f.id} onChange={() => setFeature(f.id)} />
                  {f.label}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="desc">What do you see?</label>
            <textarea id="desc" className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <button className="btn primary" type="submit" disabled={act.busy === "report"}>
            {act.busy === "report" ? "Reporting…" : "Report smoke"}
          </button>
        </form>
      )}
    </section>
  );
}

function BookingList({ requests, me, onChange, onError }: { requests: any[]; me: any; onChange: () => void; onError: (m: string) => void }) {
  const act = useAction(onError);
  const retry = (id: string) => act.run(`retry-${id}`, () => api.post(`/api/customer/coverage-requests/${id}/retry`)).then(onChange);
  const takeAlt = (r: any) =>
    act
      .run(`alt-${r.id}`, () =>
        api.post("/api/customer/coverage-requests", { site_id: r.site.id, service_id: r.alternative.service_id, starts_at: r.alternative.starts_at, ends_at: r.alternative.ends_at, access_notes: r.access_notes, client_key: `alt-${r.id}` }),
      )
      .then(onChange);
  return (
    <section className="panel" aria-labelledby="cov-h">
      <div className="panel-head">
        <h2 id="cov-h">Coverage bookings</h2>
        <span className="count">{requests.length}</span>
      </div>
      {!requests.length ? (
        <div className="empty">No bookings yet. Your requests and their automation progress appear here.</div>
      ) : (
        <ul className="list">
          {requests.map((r) => (
            <li key={r.id} id={`booking-${r.ref}`} tabIndex={-1} data-testid={`booking-${r.ref}`}>
              <div className="row between top">
                <div>
                  <div className="row">
                    <span className="mono">{r.ref}</span>
                    <b>{r.service.name}</b>
                  </div>
                  <div className="small muted">{fmtWindow(r.starts_at, r.ends_at)}</div>
                </div>
                <RequestPill status={r.status} />
              </div>
              <RunRail run={r.run} labels={CUSTOMER_BOOKING_RAIL} />
              {r.status === "confirmed" && r.reservation && (
                <div className="callout ok" style={{ marginTop: 10 }}>
                  <div className="grow">
                    <b>Staffed: {r.reservation.crew} with {r.reservation.apparatus}</b>
                    Coverage window {fmtWindow(r.reservation.starts_at, r.reservation.ends_at)}. Lead: {r.reservation.crew_lead}.
                    {r.rationale && <div className="small" style={{ marginTop: 4 }}>Why: {r.rationale}</div>}
                  </div>
                </div>
              )}
              {r.status === "pending" && r.run?.overdue && (
                <div className="callout fail" style={{ marginTop: 10 }}>
                  <div className="grow">
                    <b>No answer from automation yet</b>
                    The bot accepted the request but hasn't replied. Retry, or the dispatcher will review it.
                  </div>
                  <button className="btn small" onClick={() => retry(r.id)} disabled={!!act.busy}>
                    Retry automation
                  </button>
                </div>
              )}
              {r.status === "pending" && !r.run?.overdue && <p className="small muted" style={{ marginTop: 8 }}>Checking crews and apparatus for your window. This usually takes a few seconds.</p>}
              {r.status === "failed" && (
                <div className="callout fail" style={{ marginTop: 10 }}>
                  <div className="grow">
                    <b>Automation didn't start</b>
                    {r.run?.last_error ?? "The booking webhook failed."} Your request is saved.
                  </div>
                  <button className="btn small" onClick={() => retry(r.id)} disabled={!!act.busy}>
                    {act.busy === `retry-${r.id}` ? "Retrying…" : "Retry automation"}
                  </button>
                </div>
              )}
              {r.status === "needs_review" && (
                <div className="callout review" style={{ marginTop: 10 }}>
                  <div className="grow">
                    <b>Needs review: we couldn't staff this exact window</b>
                    {r.exception_reason}
                    {r.alternative && (
                      <div style={{ marginTop: 6 }}>
                        Available instead: <b>{r.alternative.service_name}</b>, {fmtWindow(r.alternative.starts_at, r.alternative.ends_at)}.
                      </div>
                    )}
                    {!r.alternative && <div style={{ marginTop: 6 }}>A dispatcher will contact you with options.</div>}
                  </div>
                  {r.alternative && (
                    <button className="btn small" onClick={() => takeAlt(r)} disabled={!!act.busy}>
                      Request this alternative
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="panel-body tiny faint" style={{ borderTop: "1px solid var(--line)" }}>
        {me.bot_mode === "grok" ? "Bookings are coordinated by a Grok Bot routine." : "Local fixture bot (simulation) is coordinating bookings. Configure Grok webhooks to use the real routine."}
      </div>
    </section>
  );
}

function IncidentList({ incidents, site, onChange, onError }: { incidents: any[]; site: any; onChange: () => void; onError: (m: string) => void }) {
  if (!incidents.length) return null;
  return (
    <section className="panel" aria-labelledby="inc-h">
      <div className="panel-head">
        <h2 id="inc-h">Incidents</h2>
        <span className="count">{incidents.length}</span>
      </div>
      <ul className="list">
        {incidents.map((i) => (
          <IncidentCard key={i.id} inc={i} site={site} onChange={onChange} onError={onError} />
        ))}
      </ul>
    </section>
  );
}

function IncidentCard({ inc, site, onChange, onError }: { inc: any; site: any; onChange: () => void; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [feature, setFeature] = useState("feat_b3");
  const [desc, setDesc] = useState("Correction: the smoke is at Building 3, not Building 2.");
  const [key, setKey] = useState(clientKey());
  const act = useAction(onError);
  const lastStatus = useMemo(() => inc.status_events[inc.status_events.length - 1], [inc.status_events]);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await act.run("corr", () => api.post(`/api/customer/incidents/${inc.id}/corrections`, { location_feature_id: feature, description: desc, client_key: key }));
    if (r) {
      setKey(clientKey());
      setOpen(false);
      onChange();
    }
  };
  const run = inc.automation;
  return (
    <li id={`incident-${inc.ref}`} tabIndex={-1} data-testid={`incident-${inc.ref}`}>
      <div className="row between top">
        <div>
          <div className="row">
            <span className="mono">{inc.ref}</span>
            <b>Smoke · {inc.location}</b>
          </div>
          <div className="small muted">
            Reported {fmtClock(inc.created_at)}
            {inc.unit ? ` · ${inc.unit} responding` : ""}
            {inc.revision > 0 ? ` · brief rev ${inc.revision}` : ""}
          </div>
        </div>
        <IncidentPill status={inc.status} label={inc.status_label} />
      </div>
      <StatusSteps status={inc.status} />
      {lastStatus && (
        <p className="small" style={{ marginTop: 8 }} data-testid="customer-unit-status">
          <b>{inc.unit}</b> {lastStatus.status.replace("_", " ")} as of {fmtClock(lastStatus.created_at)}
          {lastStatus.source === "cad" ? " (CAD)" : ""}.
        </p>
      )}
      {run && (inc.automation_pending || run.status === "failed" || run.overdue) && (
        <div style={{ marginTop: 8 }}>
          <div className="small muted">{inc.reports.length > 1 ? "Updating the responder brief" : "Dispatch automation"}</div>
          <RunRail run={run} labels={CUSTOMER_RESPONSE_RAIL} />
        </div>
      )}
      {run && (run.status === "failed" || run.overdue) && (
        <div className="callout fail" style={{ marginTop: 10 }}>
          <div className="grow">
            <b>{run.overdue ? "Dispatch automation hasn't replied" : "Dispatch automation didn't start"}</b>
            {run.last_error ?? "No callback yet."} The dispatcher can see this report.
          </div>
          <button className="btn small" disabled={!!act.busy} onClick={() => act.run("retry", () => api.post(`/api/customer/incidents/${inc.id}/retry`)).then(onChange)}>
            Retry automation
          </button>
        </div>
      )}
      {inc.status === "needs_review" && <div className="callout review" style={{ marginTop: 10 }}><div className="grow"><b>A dispatcher is reviewing this report</b>{inc.review_reason}</div></div>}
      {inc.status !== "cleared" && (
        <div style={{ marginTop: 10 }}>
          {!open ? (
            <button className="btn small" onClick={() => setOpen(true)}>
              Correct this report
            </button>
          ) : (
            <form className="stack" onSubmit={send} style={{ background: "var(--panel-2)", padding: 12, borderRadius: 8, border: "1px solid var(--line)" }}>
              <div className="field">
                <span className="label" id={`c-${inc.id}`}>Correct location</span>
                <div className="segmented" role="radiogroup" aria-labelledby={`c-${inc.id}`}>
                  {site.features.map((f: any) => (
                    <label key={f.id}>
                      <input type="radio" name={`c-${inc.id}`} value={f.id} checked={feature === f.id} onChange={() => setFeature(f.id)} />
                      {f.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="field">
                <label htmlFor={`cd-${inc.id}`}>Details</label>
                <textarea id={`cd-${inc.id}`} className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
              </div>
              <div className="row">
                <button className="btn primary" type="submit" disabled={act.busy === "corr"}>
                  {act.busy === "corr" ? "Sending…" : "Send correction"}
                </button>
                <button className="btn ghost" type="button" onClick={() => setOpen(false)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </li>
  );
}
