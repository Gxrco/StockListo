import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

// Inside Docker the API is another container; natively it is on the host.
// infra/docker-compose.yml sets VITE_API_PROXY_TARGET=http://api:8000.
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? "http://localhost:8000";

// Docker Desktop's bind mounts do not deliver fsevents reliably, so HMR needs
// polling there. Left off natively, where it would just burn CPU.
const usePolling = process.env.VITE_USE_POLLING === "1";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
    extensions: [".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
  },
  server: {
    host: true,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: true },
    },
    watch: usePolling ? { usePolling: true, interval: 300 } : undefined,
  },
});
