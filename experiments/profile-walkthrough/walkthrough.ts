import {
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Option,
  Schema,
  String as Text,
} from "effect";
import { HttpClientError } from "effect/http";
import { runEffectProfile } from "./effect-profile.js";
import {
  type FetchRequest,
  ProfileShapeError,
  ProfileStatusError,
  profileUrl,
  readFetchProfile,
} from "./fetch-profile.js";

const defaultActor = "bsky.app";
const savedProfile = {
  did: "did:plc:z72i7hdynmk6r22z27h6tvur",
  handle: defaultActor,
  displayName: "Bluesky",
};

const lessons = {
  fetch: {
    filename: "fetch-profile.ts",
    title: "Fetch",
    steps: [
      [
        "Build the URL",
        "export function profileUrl",
        "return url;",
        "The host is Bluesky's public AppView. The XRPC path names the getProfile operation. URLSearchParams puts the account in the actor query parameter and handles escaping.",
      ],
      [
        "Send the GET",
        "const response = await request(",
        "});",
        "The default request function is the browser's fetch. Awaiting it gives you an HTTP response. The Accept header asks for JSON.",
      ],
      [
        "Check the status",
        "if (!response.ok)",
        "}",
        "Fetch can resolve with an HTTP 404. Check response.ok before reading the body, so an HTTP error stays distinct from a profile that fails validation.",
      ],
      [
        "Read and check the JSON",
        "const json: unknown",
        "  };",
        "response.json() parses the body into a value. Treat that value as unknown until you check its fields. Return the DID, handle, and optional display name.",
      ],
    ],
  },
  effect: {
    filename: "effect-profile.ts",
    title: "Effect",
    steps: [
      [
        "Describe the profile",
        "const Profile = Schema.Struct",
        "});",
        "The schema describes the same fields that the Fetch version checks by hand. Schema.String checks a value at runtime. optionalKey lets the server omit displayName.",
      ],
      [
        "Send the GET and check the status",
        "const client = (yield*",
        "});",
        "The program gets HttpClient from Effect. filterStatusOk puts a non-2xx response in the error channel. The same profileUrl function builds the request.",
      ],
      [
        "Read and decode the JSON",
        "const json = yield* response.json",
        "return yield* Schema",
        "Read the response body, then decode it with Profile. Unexpected fields can be left out of the result. An invalid field produces a SchemaError.",
      ],
      [
        "Supply the transport and run",
        "Effect.provide(FetchHttpClient.layer)",
        "Effect.runPromiseExit,",
        "FetchHttpClient.layer supplies an HttpClient backed by fetch. The report supplies either the browser transport or a local response. runPromiseExit runs the program and returns its success or failure.",
      ],
    ],
  },
} as const;

type Mode = keyof typeof lessons;
type Outcome = {
  readonly message: string;
  readonly details?: string;
  readonly error?: boolean;
};

function element<T extends HTMLElement>(selector: string, type: new () => T) {
  const found = document.querySelector(selector);
  if (!(found instanceof type))
    throw new Error(`Missing report element ${selector}.`);
  return found;
}

const [fetchSource, effectSource] = await Effect.runPromise(
  Schema.decodeEffect(
    Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
  )(element("#source-data", HTMLScriptElement).textContent),
);
const sources = { fetch: fetchSource, effect: effectSource };
const formatJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Json, { space: 2 }),
);
const form = element("#lesson", HTMLFormElement);
const scenario = element("#scenario", HTMLSelectElement);
const liveActor = element("#live-actor", HTMLElement);
const actorInput = element("#actor", HTMLInputElement);
const runButton = element("#run", HTMLButtonElement);
const requestUrl = element("#request-url", HTMLElement);
const sourceHint = element("#source-hint", HTMLElement);
const steps = element("#steps", HTMLElement);
const explanation = element("#explanation", HTMLElement);
const scroll = element("#code-scroll", HTMLElement);
const source = element("#source", HTMLElement);
const filename = element("#filename", HTMLElement);
const copy = element("#copy", HTMLButtonElement);
const status = element("#status", HTMLElement);
const result = element("#result", HTMLElement);

const hints: Record<string, string> = {
  saved:
    "Saved from Bluesky on 17 December 2026. Choose Live Bluesky API to try another account.",
  live: "Enter a handle or DID. The browser sends it to the public Bluesky API when you run the request.",
  missing:
    "A local response with HTTP 404. Compare where the two clients stop.",
  shape:
    "A local response with HTTP 200 and a number in the handle field. Compare what each client reports.",
};

let mode: Mode = "fetch";
let running = false;
const outcomes = new Map<Mode, Outcome>();

function actor() {
  return scenario.value === "live" ? Text.trim(actorInput.value) : defaultActor;
}

function renderSettings() {
  const live = scenario.value === "live";
  liveActor.hidden = !live;
  actorInput.disabled = running || !live;
  scenario.disabled = running;
  runButton.disabled = running;
  requestUrl.textContent = profileUrl(actor()).toString();
  sourceHint.textContent = hints[scenario.value] ?? "";
}

function renderOutcome() {
  const outcome = outcomes.get(mode);
  const method = mode === "fetch" ? "fetch" : "Effect";
  status.textContent =
    outcome?.message ?? `Run ${method} to see the profile fields.`;
  status.toggleAttribute("data-error", outcome?.error === true);
  result.hidden = outcome?.details === undefined;
  result.textContent = outcome?.details ?? "";
  runButton.textContent = running ? "Running…" : `Run ${method}`;
}

function codeLine(line: string, index: number) {
  const row = document.createElement("span");
  row.className = "line";
  row.dataset["line"] = String(index + 1);
  const tokens =
    /("(?:[^"\\]|\\.)*"|\/\/.*$|\b(?:async|await|const|default|export|function|if|import|in|new|return|throw|type|typeof|undefined|yield)\b)/g;
  for (const [partIndex, segment] of Text.split(line, tokens).entries()) {
    if (partIndex % 2 === 0) {
      row.append(segment);
    } else {
      const token = document.createElement("span");
      token.className = "syntax-keyword";
      if (Text.startsWith(segment, '"')) token.className = "syntax-string";
      if (Text.startsWith(segment, "//")) token.className = "syntax-comment";
      token.textContent = segment;
      row.append(token);
    }
  }
  row.append("\n");
  return row;
}

function renderLesson() {
  const lesson = lessons[mode];
  const lines = Text.split(Text.trimEnd(sources[mode]), "\n");
  const rows = Arr.map(lines, codeLine);
  filename.textContent = lesson.filename;
  copy.textContent = "Copy code";
  source.replaceChildren(...rows);
  steps.replaceChildren();
  scroll.scrollTop = 0;

  const buttons = Arr.map(
    lesson.steps,
    ([label, start, end, detail], index) => {
      const missingStep = () =>
        new Error(`Missing code for the step ${label}.`);
      const first = Option.getOrThrowWith(
        Arr.findFirstIndex(lines, (line) => Text.includes(line, start)),
        missingStep,
      );
      const last = Option.getOrThrowWith(
        Arr.findFirstIndex(
          lines,
          (line, lineIndex) => lineIndex >= first && Text.includes(line, end),
        ),
        missingStep,
      );

      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      const number = document.createElement("span");
      number.className = "step-number";
      number.textContent = String(index + 1);
      button.append(number, label);
      button.addEventListener("click", () => selectStep(index, true));
      steps.append(button);
      return { button, first, last, detail };
    },
  );

  function selectStep(index: number, reveal: boolean) {
    const step = buttons[index];
    if (!step) return;
    explanation.textContent = step.detail;
    for (const [i, { button }] of buttons.entries()) {
      button.setAttribute("aria-pressed", String(i === index));
    }
    for (const [i, row] of rows.entries()) {
      row.toggleAttribute("data-active", i >= step.first && i <= step.last);
    }
    const row = rows[step.first];
    if (reveal && row) {
      const offset =
        row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      scroll.scrollTop += offset - 12;
    }
  }

  selectStep(0, false);
  renderOutcome();
}

function localResponse(kind: string) {
  if (kind === "missing")
    return Response.json({ error: "ProfileNotFound" }, { status: 404 });
  if (kind === "shape") return Response.json({ ...savedProfile, handle: 42 });
  return Response.json(savedProfile);
}

const requestFailure: Outcome = {
  message: "The request failed. Try again or choose Saved public profile.",
  error: true,
};

function errorOutcome(error: Error): Outcome {
  if (error instanceof ProfileStatusError)
    return { message: error.message, error: true };
  if (
    error instanceof ProfileShapeError ||
    error instanceof Schema.SchemaError
  ) {
    return {
      message: "Invalid profile. The JSON did not match the expected fields.",
      details: error.message,
      error: true,
    };
  }
  if (HttpClientError.isHttpClientError(error)) {
    if (error.reason._tag === "StatusCodeError") {
      return {
        message: `Bluesky returned HTTP ${error.reason.response.status}.`,
        error: true,
      };
    }
    if (error.reason._tag === "DecodeError") {
      return {
        message: "The response body could not be read as JSON.",
        error: true,
      };
    }
  }
  if (error instanceof SyntaxError) {
    return {
      message: "The response body could not be read as JSON.",
      error: true,
    };
  }
  return requestFailure;
}

// oxlint-disable-next-line effecttsgo/async-function -- Browser event handler runs either teaching example.
async function run() {
  if (running) return;
  if (!actor()) {
    actorInput.setCustomValidity("Enter a handle or DID.");
    actorInput.reportValidity();
    return;
  }

  const current = mode;
  const kind = scenario.value;
  const account = actor();
  let responseStatus: number | undefined;
  // oxlint-disable-next-line effecttsgo/async-function -- Records the Web response at the shared transport boundary.
  const request: FetchRequest = async (input, init) => {
    const deadline = AbortSignal.timeout(12_000);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, deadline])
      : deadline;
    const response =
      kind === "live"
        ? // oxlint-disable-next-line effecttsgo/global-fetch -- Both examples share the browser's live Fetch transport.
          await fetch(input, { ...init, signal, credentials: "omit" })
        : localResponse(kind);
    responseStatus = response.status;
    return response;
  };

  running = true;
  outcomes.set(current, { message: "Reading the profile…" });
  renderSettings();
  renderOutcome();
  try {
    const profile =
      current === "fetch"
        ? await readFetchProfile(account, request)
        : await runEffectProfile(
            account,
            Object.assign(request, { preconnect: () => {} }),
          ).then((exit) => {
            if (Exit.isSuccess(exit)) return exit.value;
            throw Option.getOrElse(Cause.findErrorOption(exit.cause), () =>
              Cause.squash(exit.cause),
            );
          });
    outcomes.set(current, {
      message: `HTTP ${responseStatus} · Profile read`,
      details: await Effect.runPromise(formatJson(profile)),
    });
  } catch (error) {
    const outcome =
      error instanceof Error ? errorOutcome(error) : requestFailure;
    const message =
      responseStatus === 200
        ? `HTTP 200 · ${outcome.message}`
        : outcome.message;
    outcomes.set(current, { ...outcome, message });
  } finally {
    running = false;
    renderSettings();
    renderOutcome();
  }
}

function renderPrintLessons() {
  const print = element("#print-lessons", HTMLElement);
  for (const current of ["fetch", "effect"] as const) {
    const lesson = lessons[current];
    const article = document.createElement("article");
    const heading = document.createElement("h2");
    heading.textContent = lesson.title;
    const code = document.createElement("pre");
    code.textContent = Text.trimEnd(sources[current]);
    const list = document.createElement("ol");
    for (const [label, , , detail] of lesson.steps) {
      const item = document.createElement("li");
      item.textContent = `${label}. ${detail}`;
      list.append(item);
    }
    article.append(heading, code, list);
    print.append(article);
  }
}

const modeButtons = {
  fetch: element('button[data-mode="fetch"]', HTMLButtonElement),
  effect: element('button[data-mode="effect"]', HTMLButtonElement),
};
for (const current of ["fetch", "effect"] as const) {
  modeButtons[current].addEventListener("click", () => {
    mode = current;
    modeButtons.fetch.setAttribute("aria-pressed", String(mode === "fetch"));
    modeButtons.effect.setAttribute("aria-pressed", String(mode === "effect"));
    renderLesson();
  });
}

function resetResults() {
  actorInput.setCustomValidity("");
  outcomes.clear();
  renderSettings();
  renderOutcome();
}
scenario.addEventListener("change", resetResults);
actorInput.addEventListener("input", resetResults);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run();
});
copy.addEventListener("click", () => {
  const code = sources[mode];
  void Promise.resolve()
    .then(() => navigator.clipboard.writeText(code))
    .then(
      () => {
        copy.textContent = "Copied";
      },
      () => {
        copy.textContent = "Select code to copy";
      },
    );
});

renderSettings();
renderLesson();
renderPrintLessons();
