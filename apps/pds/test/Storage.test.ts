import { verifyRepoCar } from "@atproto/repo";
import { BunServices } from "@effect/platform-bun";
import {
  Array as Arr,
  Effect,
  FileSystem,
  Option,
  Stream,
  String as Text,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { assert, expect, it } from "vitest";
import { PostCollection } from "../src/pds/Contract.js";
import type { PdsHost } from "../src/pds/Repository.js";
import { crashAccounts, crashKey } from "./support/crashAccounts.js";
import { history, hostAt, post } from "./support/host.js";

interface Snapshot {
  readonly did: string;
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly head: string;
  readonly count: number;
}

const snapshot = Effect.fnUntraced(function* (
  host: PdsHost["Service"],
  account: (typeof crashAccounts)[number],
  head: string,
  count: number,
) {
  const repo = yield* Effect.fromOption(host.resolve(account.did));
  const bytes = yield* Effect.fromOption(yield* repo.snapshot);

  return { did: account.did, key: account.key.did(), bytes, head, count };
});

// The independent reader only gets CAR bytes once the host has closed.
function verify({ bytes, did, key, head, count }: Snapshot) {
  return verifyRepoCar(bytes, did, key).then(({ commit, creates }) => {
    expect(commit.cid.toString()).toBe(head);
    expect(creates).toHaveLength(count);
  });
}

function verifyBoth([alice, bob]: readonly [Snapshot, Snapshot]) {
  return verify(alice).then(() => verify(bob));
}

// The Relay's 16 MiB recovery limit must not limit local restore or point reads.
it("restores a repository larger than the Relay recovery limit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const backup = directory + "/backup.sqlite";
      const [alice, bob] = crashAccounts;
      const content = Text.repeat("👨‍👩‍👧‍👦", 105);

      const batch = (number: number) =>
        Arr.makeBy(
          200,
          (index) =>
            ({
              $type: "com.atproto.repo.applyWrites#create",
              collection: PostCollection,
              value: post(content + String(number * 200 + index)),
            }) as const,
        );

      const peer = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* hostAt(
            directory + "/source.sqlite",
            crashAccounts,
          );

          const repo = yield* Effect.fromOption(host.resolve(alice.did));
          const second = yield* Effect.fromOption(host.resolve(bob.did));
          yield* Effect.forEach(
            Arr.range(1, 35),
            (number) => repo.applyWrites(batch(number)),
            { discard: true },
          );
          yield* repo.create(post("Alice"), crashKey);
          const receipt = yield* second.create(post("Bob"), crashKey);
          yield* host.backup(backup);

          return receipt;
        }),
      );

      const host = yield* hostAt(backup, crashAccounts);
      const repo = yield* Effect.fromOption(host.resolve(alice.did));
      expect(yield* repo.getRecord(crashKey)).toMatchObject(
        Option.some({ value: post("Alice") }),
      );
      const page = yield* repo.listRecords(2);
      assert.isDefined(page.cursor);
      const next = yield* repo.listRecords(2, page.cursor);
      expect(next.records).toHaveLength(2);
      expect(next.records[0]?.uri).not.toBe(page.records[1]?.uri);
      const removed = yield* repo.remove({ rkey: crashKey });
      assert.isDefined(removed.commit);
      const large = yield* snapshot(host, alice, removed.commit.cid, 7000);
      expect(large.bytes.length).toBeGreaterThan(16 * 1024 * 1024);

      return [large, yield* snapshot(host, bob, peer.commit.cid, 1)] as const;
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  ).then(verifyBoth));

const killWriter = Effect.fnUntraced(function* (
  filename: string,
  phase: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const writer = yield* spawner.spawn(
    ChildProcess.make("bun", ["test/support/CrashWriter.ts"], {
      env: { CRASH_DATABASE: filename, CRASH_PHASE: phase },
      extendEnv: true,
      forceKillAfter: "2 seconds",
      stderr: "inherit",
    }),
  );

  const ready = yield* writer.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
  );

  expect(ready).toEqual(Option.some(phase));
  yield* writer.kill({ killSignal: "SIGKILL" });
  expect(yield* writer.exitStatus).toMatchObject({
    _tag: "Signaled",
    signal: "SIGKILL",
  });
});

it.each(["before", "after"])(
  "recovers both heads and the event sequence after writer death %s commit",
  (phase) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        const filename =
          (yield* fs.makeTempDirectoryScoped()) + "/crash.sqlite";

        const [alice, bob] = crashAccounts;

        const initial = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* hostAt(filename, crashAccounts);
            const a = yield* Effect.fromOption(host.resolve(alice.did));
            const b = yield* Effect.fromOption(host.resolve(bob.did));
            yield* a.create(post("initial"), crashKey);
            yield* b.create(post("peer"), crashKey);

            return yield* history(host, 2);
          }),
        );

        yield* killWriter(filename, phase);
        const host = yield* hostAt(filename, crashAccounts);
        const a = yield* Effect.fromOption(host.resolve(alice.did));
        const b = yield* Effect.fromOption(host.resolve(bob.did));
        const expected = phase === "before" ? "initial" : "updated";

        expect(yield* a.getRecord(crashKey)).toMatchObject(
          Option.some({ value: post(expected) }),
        );
        expect(yield* b.getRecord(crashKey)).toMatchObject(
          Option.some({ value: post("peer") }),
        );

        const next = yield* b.create(post("next"));
        const count = phase === "before" ? 3 : 4;
        const replay = yield* history(host, count);

        expect(Arr.take(replay, 2)).toEqual(initial);
        expect(Arr.last(replay)).toEqual(
          Option.some({ seq: count, repo: bob.did, cid: next.commit.cid }),
        );

        const aliceHead = phase === "before" ? initial[0] : replay[2];
        assert.isDefined(aliceHead);
        expect(aliceHead.repo).toBe(alice.did);

        return [
          yield* snapshot(host, alice, aliceHead.cid, 1),
          yield* snapshot(host, bob, next.commit.cid, 2),
        ] as const;
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    ).then(verifyBoth),
);
