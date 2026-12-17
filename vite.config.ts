import lint from "./oxlint.config";
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint,
  run: {
    cache: {
      scripts: true,
      tasks: true,
    },
  },
});
