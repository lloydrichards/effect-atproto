import { assert } from "vitest";
import { Deferred, Effect, Schema } from "effect";
import type { Socket } from "effect/socket";
import { LexCbor } from "../../src/index.js";

import { fixtureValue } from "./properties.js";

const encode = Schema.encodeResult(LexCbor.from(Schema.Unknown));

export function frame(
  header: { op: number; t?: string },
  payload: Parameters<typeof encode>[0],
) {
  const first = fixtureValue(encode(header));
  const second = fixtureValue(encode(payload));
  const bytes = new Uint8Array(first.length + second.length);
  bytes.set(first);
  bytes.set(second, first.length);

  return bytes;
}

class TestWebSocket extends EventTarget implements Socket.WebSocketLike {
  readyState = 0;
  readonly closed = Deferred.makeUnsafe<number>();
  readonly clientCloses: Array<number> = [];

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  message(data: Uint8Array | string) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  peerClose(code: number, reason = "") {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }

  close(code = 1000) {
    this.clientCloses.push(code);

    if (this.readyState !== 3) this.peerClose(code);
    Deferred.doneUnsafe(this.closed, Effect.succeed(code));
  }

  send() {
    assert.fail("XRPC subscriptions should never send client messages.");
  }
}

export function scriptedSocket(
  script: (socket: TestWebSocket, url: URL) => void,
) {
  const connections: Array<{ socket: TestWebSocket; url: URL }> = [];
  const opened = Deferred.makeUnsafe<TestWebSocket>();

  const construct = (url: string) => {
    const socket = new TestWebSocket();
    const target = new URL(url);
    connections.push({ socket, url: target });
    queueMicrotask(() => {
      Deferred.doneUnsafe(opened, Effect.succeed(socket));
      script(socket, target);
    });

    return socket;
  };

  return { construct, connections, opened };
}
