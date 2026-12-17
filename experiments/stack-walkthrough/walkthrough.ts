import { Array as Arr } from "effect";

const authors = {
  A: { name: "Ana", did: "did:web:ana.example" },
  B: { name: "Bo", did: "did:web:bo.example" },
} as const;
const hosts = ["A", "B"] as const;
type Host = (typeof hosts)[number];

type Post = {
  host: Host;
  seq: number;
  uri: string;
  text: string;
};

function newModel() {
  return {
    repositories: { A: Arr.empty<Post>(), B: Arr.empty<Post>() },
    upstream: { A: 0, B: 0 },
    aConnected: true,
    aReplaying: false,
    relay: Arr.empty<Post>(),
    indexed: new Map<string, Post>(),
    indexCursor: 0,
    timeline: Arr.empty<Post>(),
  };
}

function element<T extends HTMLElement>(id: string, kind: new () => T) {
  const found = document.getElementById(id);
  if (!(found instanceof kind))
    throw new Error(`Missing report element ${id}.`);
  return found;
}

let model = newModel();
const aConnection = element("connection-a", HTMLButtonElement);
const aState = element("state-a", HTMLElement);
const status = element("status", HTMLElement);
const checkpoints = {
  A: element("checkpoint-a", HTMLElement),
  B: element("checkpoint-b", HTMLElement),
};
const repoLists = {
  A: element("repo-a", HTMLUListElement),
  B: element("repo-b", HTMLUListElement),
};
const stream = element("relay-stream", HTMLOListElement);
const replay = element("replay-note", HTMLElement);
const indexState = element("index-state", HTMLElement);
const feed = element("feed", HTMLUListElement);

function list<T>(
  target: HTMLOListElement | HTMLUListElement,
  values: ReadonlyArray<T>,
  describe: (value: T) => string,
  empty: string,
) {
  const rows = Arr.map(values, (value) => {
    const row = document.createElement("li");
    row.textContent = describe(value);
    return row;
  });
  if (Arr.isReadonlyArrayEmpty(rows)) {
    const row = document.createElement("li");
    row.className = "empty";
    row.textContent = empty;
    target.replaceChildren(row);
  } else {
    target.replaceChildren(...rows);
  }
}

function render(message: string) {
  aConnection.textContent = model.aConnected
    ? "Disconnect PDS A"
    : "Reconnect PDS A";
  aState.textContent = model.aConnected
    ? "Relay connected"
    : "Relay disconnected";
  aState.toggleAttribute("data-disconnected", !model.aConnected);
  for (const host of hosts) {
    list(
      repoLists[host],
      model.repositories[host],
      (post) => `#${post.seq} · ${post.text}`,
      "No saved posts.",
    );
    const seen = model.upstream[host];
    const pending = model.repositories[host].length - seen;
    checkpoints[host].textContent = `Cursor ${seen} · ${pending} waiting`;
  }
  list(
    stream,
    model.relay,
    (post) => `PDS ${post.host} #${post.seq} · ${post.text}`,
    "No updates collected.",
  );
  indexState.textContent = `${model.indexed.size} indexed · Relay cursor ${model.indexCursor}`;
  list(
    feed,
    model.timeline,
    (post) => `${authors[post.host].name} · ${post.text}`,
    "No posts in this view yet.",
  );
  status.textContent = message;
}

function publish(host: Host) {
  const author = authors[host];
  const seq = model.repositories[host].length + 1;
  const text = `Post ${seq} from ${author.name}`;
  model.repositories[host].push({
    host,
    seq,
    uri: `at://${author.did}/app.bsky.feed.post/post-${seq}`,
    text,
  });
  render(
    `PDS ${host} saved “${text}.” The timeline updates after the Relay and AppView process it.`,
  );
}

function collectUpdates() {
  let replayed: number | undefined;
  const before = model.relay.length;
  for (const host of hosts) {
    if (host === "A" && !model.aConnected) continue;
    const previous = model.upstream[host];
    const resumeFromLast = host === "A" && model.aReplaying && previous > 0;
    const startAt = resumeFromLast ? previous - 1 : previous;
    for (const post of Arr.drop(model.repositories[host], startAt)) {
      if (post.seq === previous) {
        replayed = post.seq;
        continue;
      }
      model.relay.push(post);
      model.upstream[host] = post.seq;
    }
    if (host === "A") model.aReplaying = false;
  }
  const added = model.relay.length - before;
  const replayNote =
    replayed === undefined ? "" : `Ignored replay of PDS A #${replayed}.`;
  replay.textContent = replayNote;
  replay.hidden = replayed === undefined;
  const connectionNote = model.aConnected
    ? ""
    : " PDS A is still disconnected.";
  render(
    `Relay collected ${added} new updates. ${replayNote}${connectionNote}`,
  );
}

function indexUpdates() {
  const pending = Arr.drop(model.relay, model.indexCursor);
  for (const post of pending) model.indexed.set(post.uri, post);
  model.indexCursor = model.relay.length;
  render(
    `AppView processed ${pending.length} updates. Read the timeline to see its current index.`,
  );
}

function readTimeline() {
  model.timeline = Arr.reverse(Arr.fromIterable(model.indexed.values()));
  render(
    `The frontend received ${model.timeline.length} posts from the AppView.`,
  );
}

element("publish-a", HTMLButtonElement).addEventListener("click", () =>
  publish("A"),
);
element("publish-b", HTMLButtonElement).addEventListener("click", () =>
  publish("B"),
);
aConnection.addEventListener("click", () => {
  model.aConnected = !model.aConnected;
  model.aReplaying = model.aConnected;
  render(
    model.aConnected
      ? `PDS A reconnected. The next collection resumes at its saved cursor ${model.upstream.A}.`
      : "The Relay disconnected from PDS A. Both PDSes can still save posts.",
  );
});
element("collect", HTMLButtonElement).addEventListener("click", collectUpdates);
element("index", HTMLButtonElement).addEventListener("click", indexUpdates);
element("read", HTMLButtonElement).addEventListener("click", readTimeline);
element("reset", HTMLButtonElement).addEventListener("click", () => {
  model = newModel();
  replay.hidden = true;
  render(
    "Reset both PDSes, the Relay, and the AppView. Publish a post to begin.",
  );
});

render("Publish on either PDS. Watch which parts of the stack change.");
