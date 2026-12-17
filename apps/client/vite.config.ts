import tailwindcss from "@tailwindcss/vite";
import { plugin } from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [plugin({ entry: "/src/server.ts" }), tailwindcss()],
  resolve: { dedupe: ["effect"] },
  server: { host: "127.0.0.1", port: 3000, strictPort: true },
  preview: { host: "127.0.0.1", port: 3000, strictPort: true },
});
