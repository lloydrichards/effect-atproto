import tailwindcss from "@tailwindcss/vite";
import { plugin } from "effect/ui/html/HtmlServerVite";
import { defineConfig, loadEnv } from "vite";
import { previewGateway } from "./previewGateway.ts";

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd());

  return {
    plugins: [
      command === "serve" && env["VITE_PREVIEW_CALLBACK"]
        ? previewGateway(env)
        : false,
      plugin({ entry: "/src/server.ts" }),
      tailwindcss(),
    ],
    resolve: { dedupe: ["effect"] },
    server: { host: "127.0.0.1", port: 3000, strictPort: true },
    preview: { host: "127.0.0.1", port: 3000, strictPort: true },
  };
});
