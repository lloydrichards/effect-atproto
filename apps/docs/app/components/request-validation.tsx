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

const limits = ["0", "1", "2"] as const;
const cursors = ["None", "after-bob", "unknown"] as const;

type Query = {
  limit: (typeof limits)[number];
  cursor: (typeof cursors)[number];
};

type Outcome = {
  stop: "client" | "server" | "handler" | "none";
  value: string;
};

type Comparison = {
  title: string;
  reason: string;
  curl: Outcome;
  sdk: Outcome;
};

const initial: Query = { limit: "0", cursor: "unknown" };

// Mirror the tutorial's listPosts descriptor and handler. The parameter
// schema accepts any string. Only the handler knows which cursor it issued.
function inspect({ limit, cursor }: Query): Comparison {
  if (limit === "0") {
    return {
      title: "Only curl sends a request",
      reason:
        "The limit must be 1 or 2. The SDK rejects 0 locally. The server rejects curl’s request before calling the handler.",
      curl: { stop: "server", value: "InvalidRequest" },
      sdk: { stop: "client", value: "XrpcRequestError" },
    };
  }

  if (cursor === "unknown") {
    return {
      title: "Both reach the handler",
      reason:
        "“unknown” passes the string check. The handler returns InvalidCursor. The SDK reports it as an XrpcRemoteError.",
      curl: { stop: "handler", value: "InvalidCursor" },
      sdk: { stop: "handler", value: "XrpcRemoteError" },
    };
  }

  if (cursor === "after-bob") {
    return {
      title: "The last page has one post",
      reason: "Only Alice’s post remains after Bob’s. The reply has no cursor.",
      curl: { stop: "none", value: "Alice" },
      sdk: { stop: "none", value: "Alice" },
    };
  }

  const firstPage = limit === "1";
  const authors = firstPage ? "Bob" : "Bob and Alice";

  return {
    title: firstPage
      ? "The first page has one post"
      : "One page holds both posts",
    reason: firstPage
      ? "The handler returns Bob’s post. Select “after-bob” to request the next page."
      : "With a limit of 2, the handler returns Bob’s and Alice’s posts together and omits the cursor.",
    curl: { stop: "none", value: authors },
    sdk: { stop: "none", value: authors },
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

function Path({ client, result }: { client: "curl" | "SDK"; result: Outcome }) {
  const sent = result.stop !== "client";
  const called = sent && result.stop !== "server";
  const server = called ? "Passed" : "Rejected";
  const handler = result.stop === "handler" ? "Rejected" : "Returned";
  const response = result.stop === "none" ? "HTTP 200" : "HTTP 400";

  return (
    <div className="request-path" role="group" aria-label={client}>
      <Stage
        name={client}
        icon={client === "curl" ? SquareTerminal : CodeXml}
        status={sent ? "Sent" : "Rejected"}
      />
      <Stage name="Server" icon={Server} status={sent ? server : "Skipped"} />
      <Stage
        name="Handler"
        icon={CodeXml}
        status={called ? handler : "Skipped"}
      />
      <div className="request-outcome">
        <strong>{sent ? response : "No HTTP request"}</strong>
        <samp>{result.value}</samp>
      </div>
    </div>
  );
}

function Trace({ query }: { query: Query }) {
  const { limit, cursor } = query;
  const result = inspect(query);

  const params =
    "limit=" + limit + (cursor === "None" ? "" : "&cursor=" + cursor);

  return (
    <div role="status" aria-atomic="true">
      <div className="ds-experiment-board request-board">
        <div className="request-url">
          <span className="sr-only">
            {limit === "0" ? "curl sends" : "Both clients send"}{" "}
          </span>
          <samp>
            GET /xrpc/
            <wbr />
            com.example.demo.listPosts
            <wbr />?<em>{params}</em>
          </samp>
        </div>
        <div className="request-paths" key={params}>
          <Path client="curl" result={result.curl} />
          <Path client="SDK" result={result.sdk} />
        </div>
      </div>
      <div className="ds-experiment-result">
        <strong>{result.title}</strong>
        <p>{result.reason}</p>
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
        This simulation gives curl and the SDK the same inputs. Change{" "}
        <strong>Limit</strong> from <strong>0</strong> to <strong>1</strong>.
        Which requests reach the handler?
      </p>
      <Card
        render={<section />}
        aria-label="Request validation"
        className="ds-experiment gap-0 py-0 text-base"
      >
        <div className="ds-experiment-controls request-controls">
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
