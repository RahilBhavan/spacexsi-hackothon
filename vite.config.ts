import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.PORT ?? "8787";

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist/client", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
      "/auth": `http://127.0.0.1:${apiPort}`,
      "/cad-sim/api": `http://127.0.0.1:${apiPort}`,
      "/fixture-bot": `http://127.0.0.1:${apiPort}`,
    },
  },
});
