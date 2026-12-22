import {
  Array as Arr,
  Option,
  Order,
  Result,
  Schema,
  String as Text,
} from "effect";

// Compare working files on either side of a shell call. Ignore existing edits,
// Git history changes and outputs under ignored directories such as .cache.
function fingerprint() {
  const listed = Bun.spawnSync(
    ["git", "ls-files", "-co", "--exclude-standard", "-z"],
    { stderr: "inherit" },
  );

  if (listed.exitCode !== 0) process.exit(1);

  const hash = new Bun.CryptoHasher("sha256");

  // Git lists untracked paths first, so staging a file changes their order.
  const paths = new Set(Text.split(listed.stdout.toString(), "\0"));

  for (const path of Arr.sort(paths, Order.String)) {
    if (!path) continue;
    const file = Bun.file(path);
    hash.update(`${path}\0${file.size}:${file.lastModified}\0`);
  }

  return hash.digest("hex");
}

const event = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      hook_event_name: Schema.Literals(["PreToolUse", "PostToolUse"]),
      tool_name: Schema.String,
      tool_use_id: Schema.String,
    }),
  ),
)(await Bun.stdin.text());

if (Option.isNone(event)) {
  process.stderr.write("Missing Codex tool event.\n");
  process.exit(1);
}

if (event.value.tool_name === "Bash") {
  const snapshot = Bun.file(
    `.cache/codex-check/${Bun.hash(event.value.tool_use_id)}`,
  );

  const current = fingerprint();

  if (event.value.hook_event_name === "PreToolUse") {
    await Bun.write(snapshot, current);
    process.exit(0);
  }

  if (await snapshot.exists()) {
    const before = await snapshot.text();
    await snapshot.delete();

    if (before === current) process.exit(0);
  }
}

const check = Bun.spawnSync(["bun", "run", "check"]);

if (check.exitCode !== 0) {
  // A blocking PostToolUse response hides the original command's output.
  const encode = Schema.encodeResult(Schema.fromJsonString(Schema.Json));

  const feedback = encode({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: Arr.join(
        [
          "The edit is on disk. bun run check failed.",
          check.stdout.toString(),
          check.stderr.toString(),
        ],
        "\n",
      ),
    },
  });

  if (Result.isFailure(feedback)) {
    process.stderr.write(feedback.failure.message);
    process.exit(1);
  }

  process.stdout.write(feedback.success);
}
