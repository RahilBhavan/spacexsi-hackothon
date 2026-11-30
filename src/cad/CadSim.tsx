// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAction, usePoll } from "../hooks";
import { SignedOut, Toast, fmtClock, useFlash } from "../components/ui";

/** Simulated external CAD operator console. Deliberately styled as a separate system. */
export function CadSim() {
  const s = usePoll<any>("/cad-sim/api/console/state", 1500);
  const [dropLocal, setDropLocal] = useState<boolean | null>(null);
  const serverDrop = s.data?.flags.drop_next_upsert;
  useEffect(() => setDropLocal(null), [serverDrop]);
  const flash = useFlash();
  const act = useAction(flash.setMsg);
  if (s.error) return <SignedOut error={s.error} />;
  if (!s.data) return <div className="cad" style={{ padding: 20 }}>Connecting to CAD simulator…</div>;
  const send = (cadId: string, status: string) =>
    act.run(`${cadId}-${status}`, () => api.post(`/cad-sim/api/console/incidents/${cadId}/status`, { status })).then((r: any) => {
      s.refresh();
      if (r && !r.delivered) flash.setMsg("Status event was not accepted by the app");
    });
  return (
    <div className="cad">
      <div className="cad-top">
        <b>CAD SIMULATOR</b>
        <span className="warn">SIMULATED EXTERNAL SYSTEM · NOT A VENDOR CAD</span>
        <span style={{ marginLeft: "auto" }}>
          <Link to="/ops">← back to Firebreak ops</Link>
        </span>
      </div>
      <main>
        <section className="box">
          <h2>Incidents (CAD records)</h2>
          {!s.data.incidents.length ? (
            <p style={{ padding: 12, color: "#8b9198" }}>No CAD records. The app creates one when a unit is assigned.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>CAD ID</th>
                  <th>App ref</th>
                  <th>Rev</th>
                  <th>Location</th>
                  <th>Unit</th>
                  <th>Status</th>
                  <th>Send to app</th>
                </tr>
              </thead>
              <tbody>
                {s.data.incidents.map((i: any) => (
                  <tr key={i.cad_id} data-testid={`cad-row-${i.app_ref}`}>
                    <td>{i.cad_id}</td>
                    <td>{i.app_ref}</td>
                    <td data-testid="cad-rev">{i.revision}</td>
                    <td>{i.location}</td>
                    <td>{i.unit ?? "—"}</td>
                    <td>
                      <span className={`st ${i.status}`}>{i.status}</span>
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button disabled={!!act.busy || ["en_route", "on_scene"].includes(i.status)} onClick={() => send(i.cad_id, "en_route")}>
                          Unit en route
                        </button>
                        <button disabled={!!act.busy || i.status === "on_scene"} onClick={() => send(i.cad_id, "on_scene")}>
                          Unit on scene
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div style={{ padding: 12, borderTop: "1px solid #2a2e33" }}>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={dropLocal ?? s.data.flags.drop_next_upsert}
                onChange={() => {
                  const next = !(dropLocal ?? s.data.flags.drop_next_upsert);
                  setDropLocal(next);
                  act.run("flag", () => api.post("/cad-sim/api/console/flags", { drop_next_upsert: next })).then(s.refresh);
                }}
              />
              Simulate outage: reject the next upsert from the app (HTTP 503)
            </label>
          </div>
        </section>
        <section className="box">
          <h2>Interface log</h2>
          {s.data.events.map((e: any) => (
            <div key={e.id} className={`ev${e.delivered ? "" : " undelivered"}`}>
              {fmtClock(e.created_at)} {e.direction === "inbound" ? "← app" : "→ app"} {e.type} {e.cad_id ?? ""}
              {e.detail?.revision !== undefined ? ` rev ${e.detail.revision}` : ""}
              {e.detail?.status ? ` ${e.detail.status}` : ""}
              {e.detail?.reason ? ` · ${e.detail.reason}` : ""}
            </div>
          ))}
          {!s.data.events.length && <p style={{ padding: 12, color: "#8b9198" }}>No interface traffic yet.</p>}
        </section>
      </main>
      <Toast message={flash.msg} onClose={flash.clear} />
    </div>
  );
}
