import { useAtomValue } from "@effect/atom-react/Hooks";
import { Effect, Layer, Result } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";
import { Identity } from "effect-atproto";
import {
  ArrowDownUp,
  ArrowRight,
  Check,
  FileText,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Tooltip } from "./atoms/tooltip";
import { ExperimentOptions } from "./experiment-options";
import "./handle-resolution.css";

const names = ["Alice", "Bob"] as const;

type Name = (typeof names)[number];

const handles = { Alice: "alice.example.com", Bob: "bob.example.com" };
const did = "did:web:id.example.com";
const website = "https://alice.example.com";

function other(name: Name) {
  return name === "Alice" ? "Bob" : "Alice";
}

function aliases(first: Name) {
  return [
    website,
    `at://${handles[first]}`,
    `at://${handles[other(first)]}`,
  ] as const;
}

// Both handles point to one DID. Serve the displayed document in memory
// instead of contacting the example domain.
const resolverFor = Atom.family((first: Name) => {
  const document = { id: did, alsoKnownAs: aliases(first) };

  const client = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(request, Response.json(document)),
    ),
  );

  const resolver = Identity.Resolver.layer({
    lookupHandle: () => Effect.succeedSome(did),
  }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)));

  const runtime = Atom.runtime(resolver);

  return Atom.family((lookup: Name) =>
    runtime.atom(
      Identity.Resolver.use((service) =>
        service.resolveHandle(handles[lookup]),
      ).pipe(Effect.result),
    ),
  );
});

function Verdict({ lookup, first }: { lookup: Name; first: Name }) {
  const result = useAtomValue(resolverFor(first)(lookup));

  if (AsyncResult.isFailure(result))
    return <strong>Couldn’t run the local resolver</strong>;

  if (!AsyncResult.isSuccess(result))
    return <strong>Checking the DID document…</strong>;

  const answer = result.value;

  if (Result.isFailure(answer)) {
    if (answer.failure.reason !== "handle-mismatch") {
      return <strong>{answer.failure.reason}</strong>;
    }

    return (
      <>
        <strong>
          <X size={20} aria-hidden="true" />
          {answer.failure.reason}
        </strong>
        <p>
          The resolver uses {handles[first]}, the first valid handle. It ignores{" "}
          {handles[lookup]} further down the list.
        </p>
      </>
    );
  }

  return (
    <>
      <strong>
        <Check size={20} aria-hidden="true" />
        Verified {answer.success.handle}
      </strong>
      <p>
        The resolver skips the website. The first valid handle in the document
        matches the one you looked up.
      </p>
    </>
  );
}

function Aliases({ first }: { first: Name }) {
  const [site, claim, ignored] = aliases(first);

  return (
    <div className="claim-document">
      <div className="claim-heading">
        <FileText size={17} aria-hidden="true" /> DID document
        <samp>alsoKnownAs</samp>
      </div>
      <ol aria-label="Aliases in document order">
        <li>
          <samp>{site}</samp>
          <span>Skip website</span>
        </li>
        <li key={claim} data-name={first}>
          <samp>{claim}</samp>
          <span>First handle</span>
        </li>
        <li key={ignored}>
          <samp>{ignored}</samp>
          <span>Not checked</span>
        </li>
      </ol>
    </div>
  );
}

export function HandleResolution() {
  const [ready, setReady] = useState(false);
  const [lookup, setLookup] = useState<Name>("Alice");
  const [first, setFirst] = useState<Name>("Alice");
  useEffect(() => setReady(true), []);

  if (!ready) return null;

  return (
    <>
      <p>
        Here the provider returns the same DID for Alice and Bob. The SDK checks
        a local copy of the DID document. Swap the handles, then look up Bob.
        Which lookup succeeds?
      </p>
      <Card
        render={<section />}
        aria-label="Handle verification"
        className="ds-experiment gap-0 py-0 text-base"
      >
        <div className="ds-experiment-controls claim-controls">
          <Button
            aria-label="Swap handles"
            onClick={() => setFirst(other(first))}
          >
            <ArrowDownUp size={18} aria-hidden="true" />{" "}
            <span>
              Swap<span className="ds-optional"> handles</span>
            </span>
          </Button>
          <ExperimentOptions
            label="Look up"
            options={names}
            value={lookup}
            onSelect={setLookup}
          />
          <Tooltip label="Reset lookup">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset lookup"
              onClick={() => {
                setLookup("Alice");
                setFirst("Alice");
              }}
            >
              <RotateCcw size={18} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <div className="ds-experiment-board claim-board">
          <div className="claim-lookup">
            <div>
              <strong>Handle</strong>
              <samp data-name={lookup}>{handles[lookup]}</samp>
            </div>
            <ArrowRight size={22} aria-hidden="true" />
            <div>
              <strong>Provider returns</strong>
              <samp>{did}</samp>
            </div>
          </div>
          <Aliases first={first} />
        </div>
        <div
          className="ds-experiment-result claim-result"
          role="status"
          aria-atomic="true"
        >
          <Verdict lookup={lookup} first={first} />
        </div>
      </Card>
    </>
  );
}
