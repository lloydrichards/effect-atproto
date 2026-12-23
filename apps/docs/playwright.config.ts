import { defineConfig } from "playwright/test";

const baseURL = "http://127.0.0.1:4176";

export default defineConfig({
  testDir: "./test",
  workers: 1,
  use: { baseURL, serviceWorkers: "block" },
  webServer: {
    command:
      "serve dist/client --listen tcp://127.0.0.1:4176 --no-clipboard --no-port-switching",
    url: baseURL,
  },
});
