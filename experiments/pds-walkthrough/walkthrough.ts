import {
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Schema,
  String as Text,
} from "effect";
import { runEffectPost } from "./effect-post.js";
import { readFetchPost } from "./fetch-post.js";
import { type FetchRequest, isHandle } from "./route.js";
import { savedHandle, savedPost, savedResponse } from "./saved.js";

const steps = [
  {
    name: "Resolve the handle",
    explanation:
      "A handle is the name people use. The public Bluesky endpoint looks it up and returns the DID, the account’s persistent identifier. This first answer gives us one direction of the link.",
    fetch: "const identity = await",
    effect: "const { did } = yield*",
  },
  {
    name: "Find the PDS",
    explanation:
      "Resolve a did:plc through the PLC directory, or a did:web through that hostname’s well-known URL. Check that the document has the DID you asked for and claims the same handle. The HTTPS address in #atproto_pds is the current host. The next two requests go there.",
    fetch: "const document = readDocument",
    effect: "const documentUrl = yield*",
  },
  {
    name: "Find a post key",
    explanation:
      "Ask the PDS for one record in its app.bsky.feed.post collection. The AT URI contains the account DID, the collection name, and the record key. Save the key for the next request. If you already have the AT URI, you can skip listing.",
    fetch: "const list = await",
    effect: "const { records } = yield*",
  },
  {
    name: "Read the post",
    explanation:
      "Send the account DID, collection name, and record key to the PDS. The response contains the record’s AT URI and value, and can include a CID that identifies the content version. The example displays the record type, text, and creation time.",
    fetch: "const record = await",
    effect: "const post = yield*",
  },
] as const;

type Mode = "fetch" | "effect";

function element<T extends HTMLElement>(selector: string, type: new () => T) {
  const found = document.querySelector(selector);
  if (!(found instanceof type))
    throw new Error(`Missing report element ${selector}.`);
  return found;
}

const [fetchCode, effectCode, routeCode] = await Effect.runPromise(
  Schema.decodeEffect(
    Schema.fromJsonString(
      Schema.Tuple([Schema.String, Schema.String, Schema.String]),
    ),
  )(element("#source-data", HTMLScriptElement).textContent),
);
const sources = { fetch: fetchCode, effect: effectCode };
const encodeJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Json, { space: 2 }),
);
const form = element("#lesson", HTMLFormElement);
const responseSource = element("#response-source", HTMLSelectElement);
const liveHandle = element("#live-handle", HTMLElement);
const handleInput = element("#handle", HTMLInputElement);
const runButton = element("#run", HTMLButtonElement);
const fetchButton = element("#fetch-mode", HTMLButtonElement);
const effectButton = element("#effect-mode", HTMLButtonElement);
const explanation = element("#explanation", HTMLElement);
const code = element("#excerpt", HTMLElement);
const runner = element("#runner", HTMLElement);
const fullCode = element("#full-code", HTMLElement);
const trace = element("#trace", HTMLOListElement);
const status = element("#status", HTMLElement);
const postText = element("#post-text", HTMLElement);
const resultDetails = element("#result-details", HTMLDetailsElement);
const result = element("#result", HTMLElement);
const sample = element("#print-sample", HTMLElement);
const stepButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-step]"),
);

let mode: Mode = "fetch";
let stepIndex = 0;
let running = false;

function render() {
  const live = responseSource.value === "live";
  liveHandle.hidden = !live;
  handleInput.disabled = !live || running;
  responseSource.disabled = running;
  fetchButton.disabled = running;
  effectButton.disabled = running;
  runButton.disabled = running;
  fetchButton.setAttribute("aria-pressed", String(mode === "fetch"));
  effectButton.setAttribute("aria-pressed", String(mode === "effect"));
  runButton.textContent = mode === "fetch" ? "Run Fetch" : "Run Effect";
  for (const [index, button] of stepButtons.entries()) {
    button.setAttribute("aria-pressed", String(index === stepIndex));
  }

  const step = steps[stepIndex];
  if (!step) throw new Error("Unknown walkthrough step.");
  explanation.textContent = step.explanation;
  const activeSource = sources[mode];
  const start = Text.indexOf(activeSource, step[mode]);
  if (start._tag === "None")
    throw new Error("Missing code for the selected step.");
  const after = Text.slice(activeSource, start.value);
  const end = Text.indexOf(after, "\n\n");
  code.textContent =
    "  " + (end._tag === "Some" ? Text.slice(after, 0, end.value) : after);
  runner.textContent =
    mode === "fetch"
      ? "getJson awaits fetch, checks response.ok, then parses JSON. The code checks the fields it needs before using them."
      : "getJson uses Effect’s HttpClient, checks status with filterStatusOk, then decodes JSON with Schema. FetchHttpClient.layer supplies the browser transport.";
  fullCode.textContent = activeSource;
}

function resetOutput() {
  trace.replaceChildren();
  result.textContent = "";
  resultDetails.hidden = true;
  resultDetails.open = false;
  postText.hidden = true;
  postText.textContent = "";
  status.removeAttribute("data-error");
  status.textContent =
    "Run a client to see each request and the post it returns.";
}

// oxlint-disable-next-line effecttsgo/async-function -- This is the browser Fetch transport for both teaching examples.
async function traceRequest(
  live: boolean,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  const row = document.createElement("li");
  const summary = document.createElement("strong");
  const target = document.createElement("code");
  target.textContent = url.href;
  summary.textContent = "Requesting…";
  row.append(summary, target);
  trace.append(row);
  try {
    const deadline = AbortSignal.timeout(12_000);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, deadline])
      : deadline;
    const reply = live
      ? // oxlint-disable-next-line effecttsgo/global-fetch -- Both clients use the same anonymous browser transport.
        await fetch(input, {
          ...init,
          signal,
          credentials: "omit",
          redirect: "error",
        })
      : savedResponse(url);
    summary.textContent = `HTTP ${reply.status}`;
    row.toggleAttribute("data-error", !reply.ok);
    return reply;
  } catch (error) {
    summary.textContent = "No response available";
    row.setAttribute("data-error", "");
    row.setAttribute("data-transport-error", "");
    throw error;
  }
}

// oxlint-disable-next-line effecttsgo/async-function -- The report compares native Fetch and Effect at a browser event boundary.
async function run() {
  if (running) return;
  const live = responseSource.value === "live";
  const handle = live
    ? Text.toLowerCase(Text.trim(handleInput.value))
    : savedHandle;
  if (!isHandle(handle)) {
    handleInput.setCustomValidity("Enter a handle such as bsky.app.");
    handleInput.reportValidity();
    return;
  }

  resetOutput();
  running = true;
  render();
  status.textContent = "Reading the post…";
  const request: FetchRequest = (input, init) =>
    traceRequest(live, input, init);
  try {
    const outcome =
      mode === "fetch"
        ? Exit.succeed(await readFetchPost(handle, request))
        : await runEffectPost(handle, request);
    if (Exit.isFailure(outcome)) throw Cause.squash(outcome.cause);
    const output = outcome.value;
    result.textContent = await Effect.runPromise(encodeJson(output));
    resultDetails.hidden = false;
    postText.textContent =
      output.post.value.text || "This record has no post text.";
    postText.hidden = false;
    status.textContent = "Post record read.";
  } catch (error) {
    status.setAttribute("data-error", "");
    if (trace.lastElementChild?.hasAttribute("data-transport-error")) {
      status.textContent =
        "The browser could not read this endpoint. Check the connection, redirects, or cross-origin (CORS) permissions, or try the saved example.";
    } else {
      status.textContent =
        error instanceof Error ? error.message : String(error);
    }
  } finally {
    running = false;
    render();
  }
}

for (const [index, button] of stepButtons.entries()) {
  button.addEventListener("click", () => {
    stepIndex = index;
    render();
  });
}
for (const [button, selected] of [
  [fetchButton, "fetch"],
  [effectButton, "effect"],
] as const) {
  button.addEventListener("click", () => {
    if (mode !== selected) resetOutput();
    mode = selected;
    render();
  });
}
responseSource.addEventListener("change", () => {
  handleInput.setCustomValidity("");
  resetOutput();
  render();
});
handleInput.addEventListener("input", () => {
  handleInput.setCustomValidity("");
  resetOutput();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run();
});

element("#route-code", HTMLElement).textContent = routeCode;
for (const current of ["fetch", "effect"] as const) {
  const printCode = element(`#print-${current}`, HTMLElement);
  const lines = Arr.filter(Text.split(sources[current], "\n"), (line) =>
    Arr.some(steps, (step) => Text.includes(line, step[current])),
  );
  printCode.textContent = Arr.join(lines, "\n");
}
sample.textContent = await Effect.runPromise(encodeJson(savedPost));
render();
