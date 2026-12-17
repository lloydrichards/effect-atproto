import { Console, Effect } from "effect";
import { greet } from "@repo/atproto";

await Effect.runPromise(Console.log(greet("Effect")));
