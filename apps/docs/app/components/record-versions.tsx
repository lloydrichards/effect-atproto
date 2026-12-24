import { String as Text } from "effect";
import {
  Database,
  Pencil,
  RefreshCw,
  RotateCcw,
  Rows3,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Tooltip } from "./atoms/tooltip";
import "./record-versions.css";

// CIDs for the full records in the guide’s compare-record.mts fixture.
const cids = {
  noon: "bafyreiaserklyfp4z3vdrwqajl5yxgj6aorgkqj5jqkabup2goprjijbjm",
  one: "bafyreicmm6j67ufxxegxrei3l45b2nqqxppwfnb3d7cxyd2h2kd6x5zfsm",
};

type Version = keyof typeof cids | "deleted";

function compare(pds: Version, feed: Version) {
  if (feed === "deleted") {
    return {
      title: "The AppView removed the post",
      reason:
        "The URI still names the address. The PDS has no record there, and the feed no longer shows the post.",
    };
  }

  if (pds === "deleted") {
    return {
      title: "The feed still shows the deleted post",
      reason:
        "The PDS returns RecordNotFound. Update the index to remove the post from the feed.",
    };
  }

  if (pds !== feed) {
    return {
      title: "Same URI, different CIDs",
      reason:
        pds === "noon"
          ? "Undoing the edit restored every field, so the original CID is back. The feed still says “one”."
          : "Bob changed the time to one. The PDS has the edit, but the AppView still shows noon.",
    };
  }

  return {
    title: "The CIDs match",
    reason: `Both copies say “See you at ${pds}”. Matching CIDs mean every field agrees.`,
  };
}

function Copy({
  source,
  version,
}: {
  source: "PDS" | "AppView";
  version: Version;
}) {
  const stored = source === "PDS";
  const Icon = stored ? Database : Rows3;

  return (
    <div className="record-copy" role="group" aria-label={source}>
      <strong>
        <Icon size={17} aria-hidden="true" />
        {stored ? "Bob’s PDS" : "AppView feed"}
      </strong>
      {version === "deleted" ? (
        <div key={version} className="record-empty">
          {stored ? (
            <samp>
              Record
              <wbr />
              NotFound
            </samp>
          ) : (
            "Post removed"
          )}
        </div>
      ) : (
        <div key={version} className="record-value" data-time={version}>
          <div>
            See you at <mark>{version}</mark>
          </div>
          <div className="record-cid">
            CID{" "}
            <samp title={cids[version]}>
              <span>{Text.slice(cids[version], 0, 9)}</span>…
              {Text.slice(cids[version], -5)}
            </samp>
          </div>
        </div>
      )}
    </div>
  );
}

function Records({ pds, feed }: { pds: Version; feed: Version }) {
  return (
    <div className="ds-experiment-board record-board">
      <div className="record-address">
        <strong>AT URI</strong>
        <samp>
          at://
          <wbr />
          did:web:bob.example.com/
          <wbr />
          app.bsky.feed.post/
          <wbr />
          3ki5l7q2tr22b
        </samp>
      </div>
      <div className="record-copies">
        <Copy source="PDS" version={pds} />
        <Copy source="AppView" version={feed} />
      </div>
    </div>
  );
}

export function RecordVersions() {
  const [ready, setReady] = useState(false);
  const [pds, setPds] = useState<Version>("noon");
  const [feed, setFeed] = useState<Version>("noon");
  useEffect(() => setReady(true), []);

  if (!ready) return null;

  const { title, reason } = compare(pds, feed);
  const edited = pds === "one";
  const Edit = edited ? Undo2 : Pencil;
  const pending = pds !== feed;

  return (
    <>
      <p>
        Edit Bob’s post in this simulation, then update the index. What happens
        to the CID if you undo the edit?
      </p>
      <Card
        render={<section />}
        aria-label="Record versions"
        className="ds-experiment gap-0 py-0 text-base"
      >
        <div className="ds-experiment-controls record-controls">
          <Button
            variant={pending || pds === "deleted" ? "neutral" : "default"}
            disabled={pds === "deleted"}
            onClick={() => setPds(edited ? "noon" : "one")}
          >
            <Edit size={17} aria-hidden="true" />
            {edited ? "Undo edit" : "Edit post"}
          </Button>
          <Button
            variant={pending ? "default" : "neutral"}
            disabled={!pending}
            focusableWhenDisabled
            onClick={() => setFeed(pds)}
          >
            <RefreshCw size={17} aria-hidden="true" /> Update index
          </Button>
          <Button
            variant="outline"
            disabled={pds === "deleted"}
            focusableWhenDisabled
            onClick={() => setPds("deleted")}
          >
            <Trash2 size={17} aria-hidden="true" /> Delete post
          </Button>
          <Tooltip label="Reset post">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset post"
              onClick={() => {
                setPds("noon");
                setFeed("noon");
              }}
            >
              <RotateCcw size={18} aria-hidden="true" />
              <span>Reset</span>
            </Button>
          </Tooltip>
        </div>
        <Records pds={pds} feed={feed} />
        <div className="ds-experiment-result" role="status" aria-atomic="true">
          <strong>{title}</strong>
          <p>{reason}</p>
        </div>
      </Card>
    </>
  );
}
