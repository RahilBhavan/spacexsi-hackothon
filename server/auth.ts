import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Ctx } from "./context.ts";
import type { Row } from "./db.ts";
import { HttpError, hmac, safeEqual } from "./util.ts";

const COOKIE = "pfp_session";
const SESSION_MS = 12 * 60 * 60 * 1000;
const LINK_MS = 7 * 24 * 60 * 60 * 1000;

export type Role = "site_manager" | "dispatcher" | "crew";
export type Env = { Variables: { user: Row; requestId: string } };

function sign(ctx: Ctx, payload: string) {
  return hmac(ctx.cfg.sessionSecret, payload);
}

export function demoLink(ctx: Ctx, userId: string) {
  const exp = Date.now() + LINK_MS;
  const payload = `link:${userId}:${exp}`;
  return `/auth/demo?u=${encodeURIComponent(userId)}&exp=${exp}&sig=${sign(ctx, payload)}`;
}

export function verifyDemoLink(ctx: Ctx, u: string, exp: string, sig: string) {
  if (!u || !exp || !sig || Number(exp) < Date.now()) return null;
  if (!safeEqual(sig, sign(ctx, `link:${u}:${exp}`))) return null;
  return ctx.db.get("SELECT * FROM users WHERE id = ?", u) ?? null;
}

export function startSession(ctx: Ctx, c: Context, user: Row) {
  const exp = Date.now() + SESSION_MS;
  const payload = `${user.id}.${user.role}.${exp}`;
  setCookie(c, COOKIE, `${payload}.${sign(ctx, `session:${payload}`)}`, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: ctx.cfg.publicBaseUrl.startsWith("https://"),
    maxAge: SESSION_MS / 1000,
  });
}

export function endSession(c: Context) {
  deleteCookie(c, COOKIE, { path: "/" });
}

export function sessionUser(ctx: Ctx, c: Context): Row | null {
  const raw = getCookie(c, COOKIE);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const [uid, role, exp, sig] = parts;
  if (Number(exp) < Date.now() || !safeEqual(sig, sign(ctx, `session:${uid}.${role}.${exp}`))) return null;
  const user = ctx.db.get("SELECT * FROM users WHERE id = ?", uid);
  return user && user.role === role ? user : null;
}

/** Server-side role check for a route group. */
export function requireRole(ctx: Ctx, ...roles: Role[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const user = sessionUser(ctx, c);
    if (!user) throw new HttpError(401, "signed_out", "Sign in with a demo link");
    if (!roles.includes(user.role)) throw new HttpError(403, "forbidden", "Your role cannot use this area");
    c.set("user", user);
    await next();
  };
}
