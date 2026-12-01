// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useNow } from "../hooks";

export type Tone = "ok" | "pending" | "review" | "fail" | "ember" | "neutral";

export function Pill({ tone, children, plain }: { tone: Tone; children: ReactNode; plain?: boolean }) {
  return <span className={`pill ${tone}${plain ? " plain" : ""}`}>{children}</span>;
}

export function Sim({ label = "SIM" }: { label?: string }) {
  return (
    <span className="sim" title="Simulated: synthetic apparatus, telemetry, CAD or bot fixture">
      {label}
    </span>
  );
}

export const fmtTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
export const fmtClock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "—");
export const fmtDay = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
};
export const fmtWindow = (a: string, b: string) => `${fmtDay(a)} ${fmtTime(a)} → ${fmtDay(b) === fmtDay(a) ? "" : fmtDay(b) + " "}${fmtTime(b)}`;

export function Ago({ iso, staleAfter }: { iso?: string | null; staleAfter?: number }) {
  const now = useNow();
  if (!iso) return <span className="fresh stale">no fix</span>;
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const txt = s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s ago` : `${Math.floor(s / 3600)}h ago`;
  const stale = staleAfter !== undefined && s > staleAfter;
  return (
    <span className={`fresh${stale ? " stale" : ""}`} title={new Date(iso).toLocaleString()}>
      {stale ? `STALE · ${txt}` : txt}
    </span>
  );
}

const REQUEST_TONE: Record<string, Tone> = { pending: "pending", confirmed: "ok", needs_review: "review", failed: "fail" };
const REQUEST_LABEL: Record<string, string> = { pending: "Pending automation", confirmed: "Confirmed", needs_review: "Needs review", failed: "Automation failed" };
export const RequestPill = ({ status }: { status: string }) => <Pill tone={REQUEST_TONE[status] ?? "neutral"}>{REQUEST_LABEL[status] ?? status}</Pill>;

const RUN_TONE: Record<string, Tone> = { queued: "pending", accepted: "pending", succeeded: "ok", needs_review: "review", failed: "fail" };
const RUN_LABEL: Record<string, string> = { queued: "Queued", accepted: "Accepted · awaiting callback", succeeded: "Succeeded", needs_review: "Needs review", failed: "Failed" };
export function RunPill({ run }: { run: any }) {
  if (run.overdue) return <Pill tone="fail">Overdue · no callback</Pill>;
  return <Pill tone={RUN_TONE[run.status] ?? "neutral"}>{RUN_LABEL[run.status] ?? run.status}</Pill>;
}

const INC_TONE: Record<string, Tone> = { reported: "pending", needs_review: "review", assigned: "ember", en_route: "ember", on_scene: "ok", cleared: "neutral" };
export const IncidentPill = ({ status, label }: { status: string; label?: string }) => <Pill tone={INC_TONE[status] ?? "neutral"}>{label ?? status.replace("_", " ")}</Pill>;

const UNIT_TONE: Record<string, Tone> = { available: "ok", assigned: "ember", en_route: "ember", on_scene: "ember", busy: "fail", out_of_service: "neutral" };
export const UnitPill = ({ status }: { status: string }) => <Pill tone={UNIT_TONE[status] ?? "neutral"}>{status.replace(/_/g, " ")}</Pill>;

export const OPS_RAIL = ["Received", "Accepted", "Context read", "Decision", "Committed"];
export const CUSTOMER_BOOKING_RAIL = ["Request received", "Bot notified", "Checking crews", "Decision", "Booked"];
export const CUSTOMER_RESPONSE_RAIL = ["Report received", "Bot notified", "Checking units", "Decision", "Dispatched"];

/** The run rail: five segments that fill as run events arrive. */
export function RunRail({ run, labels = OPS_RAIL }: { run: any; labels?: string[] }) {
  if (!run) return null;
  const events: Array<{ type: string; at: string }> = run.events ?? [];
  const lastRetry = events.map((e) => e.type).lastIndexOf("retry_requested");
  const ev = lastRetry >= 0 ? events.slice(lastRetry) : events;
  const at = (t: string) => ev.find((e) => e.type === t)?.at ?? (t === "created" ? events[0]?.at : undefined);
  const closing = ev.find((e) => ["succeeded", "needs_review"].includes(e.type));
  const marks = [at("created"), at("accepted"), at("context_read"), at("decision_received"), closing?.at];
  const done = marks.map(Boolean);
  const firstOpen = done.indexOf(false);
  return (
    <div className="rail" role="list" aria-label="Automation progress">
      {labels.map((label, i) => {
        let cls = "";
        if (done[i]) cls = "done";
        if (i === 4 && run.status === "succeeded") cls = "done ok";
        if (i === 4 && run.status === "needs_review") cls = "review";
        if (!done[i] && i === firstOpen) {
          if (run.status === "failed" || run.overdue) cls = "failed";
          else if (run.status === "needs_review") cls = "review";
          else cls = "current";
        }
        return (
          <div key={label} className={`rail-step ${cls}`} role="listitem" aria-current={cls === "current" ? "step" : undefined}>
            <div className="rail-bar" />
            <span className="rail-label">{label}</span>
            <span className="rail-time">{marks[i] ? fmtClock(marks[i]) : cls === "failed" ? "failed" : " "}</span>
            {!marks[i] && cls !== "failed" && <span className="sr-only">{cls === "review" ? "Needs review" : cls === "current" ? "In progress" : "Waiting"}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function BotTag({ bot }: { bot: string }) {
  return bot === "grok" ? <span className="tag">Grok Bot</span> : <span className="row" style={{ gap: 4 }}><span className="tag">Fixture bot</span><Sim /></span>;
}

const STEPS = [
  ["reported", "Reported"],
  ["assigned", "Assigned"],
  ["en_route", "En route"],
  ["on_scene", "On scene"],
];
export function StatusSteps({ status }: { status: string }) {
  const order = ["reported", "needs_review", "assigned", "en_route", "on_scene", "cleared"];
  const idx = (s: string) => (s === "needs_review" ? 0 : order.indexOf(s) - 1);
  const cur = idx(status);
  return (
    <div className="steps" aria-label={`Status: ${status.replace("_", " ")}`}>
      {STEPS.map(([k, label], i) => (
        <div key={k} className={`s${i < cur ? " done" : ""}${i === cur ? " now" : ""}`}>
          {label}
        </div>
      ))}
    </div>
  );
}

export function RevisionTrack({ revisions, current, acked }: { revisions: Array<{ revision: number }>; current: number; acked: number }) {
  if (!revisions.length) return <span className="muted small">No brief yet</span>;
  return (
    <div className="revs">
      {revisions.map((r) => {
        const isAcked = r.revision <= acked;
        const pending = r.revision === current && !isAcked;
        return (
          <span key={r.revision} className={`rev-chip${r.revision === current ? " current" : ""}${pending ? " pending" : ""}`}>
            rev {r.revision}
            {r.revision <= acked ? <span className="tick" aria-label="acknowledged">✓</span> : pending ? <span>pending ack</span> : null}
          </span>
        );
      })}
    </div>
  );
}

export function SourceChip({ id }: { id: string }) {
  const kind = id.startsWith("SR-") ? "report" : id.startsWith("feat_") || id.startsWith("site_") ? "site" : "";
  const label = id.startsWith("SR-") ? `Caller report ${id}` : id.startsWith("feat_") ? `Site record · ${id.replace("feat_", "")}` : id.startsWith("site_") ? "Site record · hazards" : id;
  return <span className={`src ${kind}`}>{label}</span>;
}

export function FactList({ facts, changed = [] }: { facts: any[]; changed?: string[] }) {
  return (
    <div>
      {facts.map((f) => (
        <div key={f.field} className={`fact${changed.includes(f.field) ? " changed" : ""}`}>
          <div className="row between">
            <span className="lbl">{f.label ?? f.field}</span>
            {changed.includes(f.field) && <Pill tone="ember" plain>Changed</Pill>}
          </div>
          <div>{f.value}</div>
          <div className="sources">
            {f.source_ids.map((s: string) => (
              <SourceChip key={s} id={s} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Timeline({ items }: { items: any[] }) {
  if (!items.length) return <div className="empty">Nothing recorded yet.</div>;
  return (
    <ol className="timeline">
      {items.map((e, i) => (
        <li key={i} className={`tl-${e.kind}`}>
          <div>{e.title}</div>
          <div className="t-meta">
            {fmtClock(e.created_at)} · {e.actor}
            {e.detail?.rationale ? "" : ""}
          </div>
          {e.detail?.rationale && <div className="small muted" style={{ marginTop: 3 }}>“{e.detail.rationale}”</div>}
          {e.detail?.reason && <div className="small muted" style={{ marginTop: 3 }}>{e.detail.reason}</div>}
        </li>
      ))}
    </ol>
  );
}

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#2a2d33" />
      <path d="M16 5c1.5 4.5 6.5 7 6.5 13a6.5 6.5 0 0 1-13 0c0-3 1.5-5 3-6.5.3 2 1.2 3.3 2.6 3.8C14.2 11.5 15 8 16 5z" fill="#c2410c" />
      <path d="M16 17c.8 1.8 2.7 2.7 2.7 4.8a2.7 2.7 0 0 1-5.4 0c0-1.4.9-2.4 1.6-3 .2.8.6 1.2 1.1 1.4-.2-1.2-.2-2.2 0-3.2z" fill="#f4f2ed" />
    </svg>
  );
}

export function TopBar({ area, nav, user }: { area: string; nav?: Array<[string, string]>; user?: { name: string; title?: string } | null }) {
  const navigate = useNavigate();
  const logout = async () => {
    await api.post("/auth/logout");
    navigate("/");
  };
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <BrandMark />
        <span>
          Firebreak <small>· {area}</small>
        </span>
      </Link>
      {nav && (
        <nav className="topnav" aria-label="Sections">
          {nav.map(([to, label]) => (
            <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? "active" : "")}>
              {label}
            </NavLink>
          ))}
        </nav>
      )}
      {user && (
        <div className="who">
          <span>
            {user.name}
            {user.title ? <span className="sr-only"> · {user.title}</span> : null}
          </span>
          <button type="button" onClick={logout}>
            Sign out
          </button>
        </div>
      )}
    </header>
  );
}

export function Toast({ message, tone = "error", onClose }: { message: string | null; tone?: "error" | "info"; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div className={`toast ${tone}`} role="alert" onClick={onClose}>
      {message}
    </div>
  );
}

export function SignedOut({ error }: { error: { status: number; message: string } }) {
  return (
    <div className="landing">
      <h1>{error.status === 403 ? "This area belongs to another role" : "Sign in to continue"}</h1>
      <p className="lede">{error.message}. Use a demo sign-in link from the start page.</p>
      <p style={{ marginTop: 16 }}>
        <Link className="btn dark" to="/">
          Open demo sign-in
        </Link>
      </p>
    </div>
  );
}

export function useFlash() {
  const [msg, setMsg] = useState<string | null>(null);
  return { msg, setMsg, clear: () => setMsg(null) };
}
