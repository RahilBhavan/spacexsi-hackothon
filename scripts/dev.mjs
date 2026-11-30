// Runs the API server (watch mode) and the Vite dev server together.
import { spawn } from "node:child_process";
const procs = [
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--watch-path=server", "server/index.ts"], { stdio: "inherit" }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], { stdio: "inherit" }),
];
const stop = () => procs.forEach((p) => p.kill("SIGTERM"));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
procs.forEach((p) => p.on("exit", (code) => { if (code) { stop(); process.exit(code); } }));
