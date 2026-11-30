// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { usePoll } from "./hooks";
import { BotTag, BrandMark, Sim } from "./components/ui";

const ROLE_COPY: Record<string, { k: string; body: string }> = {
  site_manager: { k: "Customer app", body: "Book overnight coverage, report smoke at a covered building and send corrections." },
  dispatcher: { k: "Employee app · dispatch", body: "Operations board, fleet map, incident timeline, CAD sync and simulation controls." },
  crew: { k: "Employee app · crew", body: "Phone-width responder brief. Acknowledge each revision, mark en route and on scene." },
};

export function Landing() {
  const links = usePoll<any>("/api/demo/links", 60000);
  const session = usePoll<any>("/api/session", 60000);
  return (
    <div className="landing">
      <div className="row" style={{ marginBottom: 28 }}>
        <BrandMark />
        <b>Firebreak</b>
        <span className="muted">· private fire protection · prototype</span>
      </div>
      <h1>Scheduled fire watch and apparatus standby, booked and dispatched by two bot routines.</h1>
      <p className="lede">
        A site manager books coverage and reports incidents. Dispatchers and crews share one operations board. Every site, crew, engine, GPS fix and CAD record here is synthetic. <Sim />
      </p>
      {session.data?.user && (
        <p style={{ marginTop: 16 }}>
          Signed in as <b>{session.data.user.name}</b>.{" "}
          <a className="btn small dark" href={session.data.user.home}>
            Continue
          </a>
        </p>
      )}
      <h2 style={{ marginTop: 36 }}>Demo sign-in</h2>
      <p className="muted small" style={{ marginTop: 4 }}>
        Signed links create a role-scoped session. Open the customer and employee views in separate windows to watch updates cross over. Automation: {links.data ? <BotTag bot={links.data.bot_mode} /> : "…"}
      </p>
      {links.error && <div className="callout fail" style={{ marginTop: 12 }}><div className="grow">Demo links are disabled on this deployment.</div></div>}
      <div className="role-grid">
        {links.data?.links.map((l: any) => (
          <a key={l.id} className="panel role-card" href={l.href} data-testid={`login-${l.id}`}>
            <span className="k">{ROLE_COPY[l.role].k}</span>
            <b>{l.name}</b>
            <span className="small muted">{l.title}</span>
            <span className="small" style={{ marginTop: 4 }}>{ROLE_COPY[l.role].body}</span>
          </a>
        ))}
      </div>
      <p className="tiny faint" style={{ marginTop: 28 }}>
        Not connected to 911, real apparatus, real CAD or patient data. Clinical notes are fictional and go to explicit clinician review.
      </p>
    </div>
  );
}
