import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The local drawDB backend (local-api/server.js) serves the /api/v1 surface used
// by drawdb-mcp. Proxying it keeps the MCP base URL on this dev server.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: process.env.DRAWDB_API_TARGET || "http://127.0.0.1:5000",
        changeOrigin: true,
      },
    },
  },
});
