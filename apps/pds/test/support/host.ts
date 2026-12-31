import { SqliteClient } from "@effect/sql-sqlite-bun";
import type { TextPost } from "@repo/domain/Post";
import { Context, Effect, Layer, Stream } from "effect";
import { PostCollection } from "../../src/pds/Contract.js";
import { PdsHost } from "../../src/pds/Repository.js";

export function post(text: string): TextPost {
  return { $type: PostCollection, text, createdAt: "2026-12-17T00:00:00.000Z" };
}

export const hostAt = (
  filename: string,
  accounts: Parameters<typeof PdsHost.layer>[0],
) =>
  Layer.build(
    PdsHost.layer(accounts).pipe(
      Layer.provide(SqliteClient.layer({ filename })),
    ),
  ).pipe(Effect.map((context) => Context.get(context, PdsHost)));

export const history = (host: PdsHost["Service"], count: number) =>
  host.events(0).pipe(
    Stream.take(count),
    Stream.map(({ seq, repo, commit }) => ({ seq, repo, cid: String(commit) })),
    Stream.runCollect,
  );
