import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: ".",
  build: {
    outDir: "dist/client",
    emptyOutDir: true
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/graphql": "http://127.0.0.1:4173",
      "/healthz": "http://127.0.0.1:4173",
      "/api": "http://127.0.0.1:4173"
    }
  }
});
