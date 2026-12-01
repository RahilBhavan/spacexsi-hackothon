import { useState } from "react";
import { usePoll } from "./hooks";
import { BotTag, BrandMark, Sim } from "./components/ui";
import { NorthgateModel } from "./components/NorthgateModel";
import "./landing.css";

const GROUPS = [
  { role: "site_manager", title: "Site managers", task: "Start as Dana Ortiz. Book coverage, then report smoke at Building 2." },
  { role: "dispatcher", title: "Dispatch", task: "Open the incident as Sam Rivera and check which engine was assigned." },
  { role: "crew", title: "Crews", task: "Join as Lt. Priya Shah to read the Engine 2 brief and acknowledge its revision." },
];

interface DemoLinks {
  links: { id: string; name: string; title: string; role: string; href: string }[];
  bot_mode: string;
}

export function Landing() {
  const links = usePoll<DemoLinks>("/api/demo/links", 60000);
  const session = usePoll<{ user: { name: string; home: string } | null }>("/api/session", 60000);
  const user = session.data?.user;
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const demoUrl = new URL("/#demo-roles", window.location.origin).href;

  async function copyDemoUrl() {
    try {
      await navigator.clipboard.writeText(demoUrl);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return (
    <main className="landing home">
      <header className="home-header">
        <div className="brand">
          <BrandMark />
          Firebreak
        </div>
        <div className="row">
          <span className="home-environment">Private fire protection prototype</span>
          <Sim />
        </div>
      </header>

      <section className="home-hero" aria-labelledby="home-title">
        <div className="hero-intro">
          <h1 id="home-title">Fire watch.<br />Ready to respond.</h1>
          <p>Book fire watch or apparatus standby, then follow a smoke report from the site manager to the responding crew.</p>
          {user ? (
            <a className="btn hero-link" href={user.home}>Continue as {user.name}<span aria-hidden="true">↗</span></a>
          ) : (
            <a className="btn hero-link" href="#demo-roles">Choose a demo role <span aria-hidden="true">↓</span></a>
          )}
        </div>
        <NorthgateModel />
      </section>

      <section className="demo-roles" id="demo-roles" aria-labelledby="role-title">
        <div className="role-heading">
          <div>
            <h2 id="role-title">Demo sign-in</h2>
            <p className="muted">Share one link, choose a role on separate devices, and follow the same incident.</p>
          </div>
          {links.data && (
            <div className="demo-share">
              <div className="row wrap small muted">Automation <BotTag bot={links.data.bot_mode} /></div>
              <button type="button" className="btn" onClick={copyDemoUrl}>
                Copy demo link
              </button>
              <span className="sr-only" role="status">{copyState === "copied" ? "Demo link copied." : ""}</span>
              {copyState === "copied" && <span className="demo-copy-feedback small" aria-hidden="true">Copied</span>}
            </div>
          )}
        </div>
        {copyState === "manual" && (
          <label className="field demo-url">
            <span className="label">Demo link ready to copy</span>
            <input className="input" value={demoUrl} readOnly onFocus={(event) => event.currentTarget.select()} />
          </label>
        )}
        {links.error ? (
          <div className="callout fail" role="alert">
            <div className="grow">{links.error.status === 404 ? "Demo links are disabled on this deployment." : "Couldn’t load demo sign-in links."}</div>
            {links.error.status !== 404 && <button type="button" className="btn small" onClick={links.refresh}>Retry</button>}
          </div>
        ) : (
          <div className="role-grid" aria-busy={links.loading}>
            {GROUPS.map((group) => (
              <section className="role-group" key={group.role}>
                <h3>{group.title}</h3>
                <p className="small muted">{group.task}</p>
                {links.data ? (
                  <ul className="role-links">
                    {links.data.links.filter((link) => link.role === group.role).map((link) => (
                      <li key={link.id}>
                        <a className="role-card" href={link.href} data-testid={`login-${link.id}`}>
                          <span><b>{link.name}</b><span className="small muted">{link.title}</span></span>
                          <span className="role-arrow" aria-hidden="true">↗</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : <p className="role-loading small muted">Loading sign-in links…</p>}
              </section>
            ))}
          </div>
        )}
      </section>
      <footer className="home-footer small muted">
        <Sim />
        <p>Sites, crews, apparatus, telemetry and CAD records are fictional. For a real emergency, call 911.</p>
      </footer>
    </main>
  );
}
