// Copied into the clean npm consumer by packages/effect-atproto/scripts/check-package.sh.
import { Record as Rec } from "effect";
import examples from "../test/fixtures/lexicons/examples.json" with { type: "json" };
import query from "../test/fixtures/lexicons/thread/api/getThread.json" with { type: "json" };
import models from "../test/fixtures/lexicons/thread/models/defs.json" with { type: "json" };

export const fixtures = Rec.toEntries({ ...examples, Thread: [query, models] });
