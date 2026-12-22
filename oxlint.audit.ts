// Keep the actual presets, source checks and ratchet. Drop only the file exceptions.
import { Array as Arr } from "effect";
import main from "./oxlint.config.ts";
import local, { checks } from "./tools/oxlint.rules.ts";

const strictLocal = { ...local, overrides: checks };

export default {
  ...main,
  extends: Arr.map(main.extends, (preset) =>
    preset === local ? strictLocal : preset,
  ),
};
