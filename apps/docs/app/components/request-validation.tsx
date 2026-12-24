import { Array as Arr } from "effect";
import {
  Check,
  CodeXml,
  Minus,
  RotateCcw,
  Server,
  SquareTerminal,
  X,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Tooltip } from "./atoms/tooltip";
import "./request-validation.css";

const clients = ["curl", "SDK"] as const;
const limits = ["0", "1", "2"] as const;
const cursors = ["None", "after-bob", "unknown"] as const;

type Query = {
  client: (typeof clients)[number];
  limit: (typeof limits)[number];
  cursor: (typeof cursors)[number];
};

const initial: Query = { client: "curl", limit: "1", cursor: "unknown" };

// Mirror the tutorial's listPosts descriptor and handler. The parameter
// schema accepts any string. Only the handler knows which cursor it issued.
function inspect({ client, limit, cursor }: Query) {
  if (limit === "0" && client === "SDK") {
    return {
      stop: "client",
      title: "XrpcRequestError · params",
      reason:
        "The SDK requires a limit of 1 or 2. It rejects 0 before sending the request.",
    };
  }

  if (limit === "0") {
    return {
      stop: "server",
      title: "HTTP 400 · InvalidRequest",
      reason:
        "curl sends the request. The server rejects the limit before the handler can check the cursor.",
    };
  }

  if (cursor === "unknown") {
    return {
      stop: "handler",
      title: "HTTP 400 · InvalidCursor",
      reason:
        client === "SDK"
          ? "The handler rejects “unknown”. The SDK reports the declared error as an XrpcRemoteError."
          : "The schema accepts any string. The handler rejects “unknown” because it only issued “after-bob”.",
    };
  }

  if (cursor === "after-bob") {
    return {
      stop: "none",
      title: "HTTP 200 · Alice",
      reason: "Only Alice’s post remains after Bob’s. The reply has no cursor.",
    };
  }

  return limit === "1"
    ? {
        stop: "none",
        title: "HTTP 200 · Bob",
        reason:
          "The handler returns Bob’s post. Select “after-bob” to request the next page.",
      }
    : {
        stop: "none",
        title: "HTTP 200 · Bob and Alice",
        reason: "Both posts fit on one page. The reply has no cursor.",
      };
}

function Options<T extends string>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: ReadonlyArray<T>;
  value: T;
  onSelect: (next: T) => void;
}) {
  const name = useId();

  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="ds-options">
        {Arr.map(options, (option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onSelect(option)}
            />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Stage({
  name,
  icon: Icon,
  status,
}: {
  name: string;
  icon: typeof Server;
  status: "Sent" | "Passed" | "Returned" | "Rejected" | "Skipped";
}) {
  const skipped = status === "Skipped";
  const rejected = status === "Rejected";
  const Outcome = rejected ? X : Check;
  const Mark = skipped ? Minus : Outcome;

  return (
    <div
      className="request-stage"
      data-skipped={skipped}
      data-rejected={rejected}
    >
      <strong>
        <Icon size={21} aria-hidden="true" />
        {name}
      </strong>
      <span>
        <Mark size={16} strokeWidth={3} aria-hidden="true" />
        {status}
      </span>
    </div>
  );
}

function Trace({ query }: { query: Query }) {
  const { client, limit, cursor } = query;
  const { stop, title, reason } = inspect(query);
  const sent = stop !== "client";
  const called = stop === "handler" || stop === "none";
  const serverStatus = stop === "server" ? "Rejected" : "Passed";
  const handlerStatus = stop === "handler" ? "Rejected" : "Returned";

  const params =
    "limit=" + limit + (cursor === "None" ? "" : "&cursor=" + cursor);

  return (
    <div role="status" aria-atomic="true">
      <div className="ds-experiment-board">
        <div className="request-path" key={client + params}>
          <Stage
            name={client}
            icon={SquareTerminal}
            status={sent ? "Sent" : "Rejected"}
          />
          <Stage
            name="Server"
            icon={Server}
            status={sent ? serverStatus : "Skipped"}
          />
          <Stage
            name="Handler"
            icon={CodeXml}
            status={called ? handlerStatus : "Skipped"}
          />
        </div>
        <div className="request-url">
          {sent ? (
            <>
              <b>GET</b>{" "}
              <samp>
                /xrpc/
                <wbr />
                com.example.demo.listPosts
                <wbr />?<em>{params}</em>
              </samp>
            </>
          ) : (
            <>
              <b>No HTTP request</b>{" "}
              <samp>
                <em>{params}</em>
              </samp>
            </>
          )}
        </div>
      </div>
      <div className="request-counts">
        <span>
          HTTP requests <b>{sent ? 1 : 0}</b>
        </span>
        <span>
          Handler calls <b>{called ? 1 : 0}</b>
        </span>
      </div>
      <div className="ds-experiment-result">
        <strong>{title}</strong>
        <p>{reason}</p>
      </div>
    </div>
  );
}

export function RequestValidation() {
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState(initial);
  useEffect(() => setReady(true), []);

  // The terminal exercise below works on its own without JavaScript.
  if (!ready) return null;

  return (
    <>
      <p>
        In this simulation, set <strong>Limit</strong> to <strong>0</strong>.
        Then switch from <strong>curl</strong> to <strong>SDK</strong>. Where
        does the request stop each time?
      </p>
      <Card
        render={<section />}
        aria-label="Request validation"
        className="ds-experiment gap-0 py-0 text-base"
      >
        <div className="ds-experiment-controls request-controls">
          <Options
            label="Client"
            options={clients}
            value={query.client}
            onSelect={(client) => setQuery({ ...query, client })}
          />
          <Options
            label="Limit"
            options={limits}
            value={query.limit}
            onSelect={(limit) => setQuery({ ...query, limit })}
          />
          <Options
            label="Cursor"
            options={cursors}
            value={query.cursor}
            onSelect={(cursor) => setQuery({ ...query, cursor })}
          />
          <Tooltip label="Reset request">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset request"
              onClick={() => setQuery(initial)}
            >
              <RotateCcw size={18} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <Trace query={query} />
      </Card>
    </>
  );
}
