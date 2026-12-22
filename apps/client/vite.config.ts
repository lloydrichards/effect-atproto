import { Effect } from "effect";
import tailwindcss from "@tailwindcss/vite";
import { plugin } from "effect/ui/html/HtmlServerVite";
import { defineConfig, loadEnv } from "vite";
import { previewGateway } from "./previewGateway.ts";
import { telemetryGateway } from "./telemetryGateway.ts";

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, ".", ["VITE_", "POST_TRACE_"]);
  const telemetry = command === "serve" && env["POST_TRACE_ENABLED"] === "1";

  return {
    plugins: [
      telemetry ? Effect.runPromise(telemetryGateway(env)) : false,
      command === "serve" && env["VITE_PREVIEW_CALLBACK"]
        ? Effect.runPromise(previewGateway(env))
        : false,
      plugin({ entry: "/src/server.ts" }),
      tailwindcss(),
    ],
    define: { "import.meta.env.VITE_POST_TRACE": telemetry ? "true" : "false" },
    resolve: { dedupe: ["effect"] },
    server: { host: "127.0.0.1", port: 3000, strictPort: true },
    preview: { host: "127.0.0.1", port: 3000, strictPort: true },
  };
});
