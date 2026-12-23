import { Card } from "~/components/atoms/card";
import { ArrowRight, Terminal, Network } from "lucide-react";
import { Link } from "react-router";
import { CopyButton } from "../components/code-block";
import "./home.css";

const install = "npm i effect-atproto@0.1.1 effect@4.2.0";

export default function Home() {
  return (
    <main className="wrap home" tabIndex={-1} id="main">
      <title>Effect × AT Protocol | Documentation</title>
      <meta
        name="description"
        content="Build typed AT Protocol clients and servers with Effect. Read a public Bluesky profile or publish from two local servers."
      />
      <section className="intro">
        <div>
          <h1 className="ds-heading">
            Effect <span className="ds-mark">×</span>
            <br />
            AT Protocol
          </h1>
          <p>
            Build AT Protocol clients and servers with Effect and TypeScript.
          </p>
          <div className="install">
            <code>
              <span aria-hidden="true">$ </span>
              {install}
            </code>
            <CopyButton text={() => install} />
          </div>
        </div>
        <img src="/network.svg" alt="" width="500" height="350" />
      </section>
      <section className="starts">
        <h2>Start with a tutorial</h2>
        <div>
          <Card render={<Link to="/docs/tutorials/profile" />}>
            <Terminal />
            <div>
              <h3>Use the SDK</h3>
              <p>Read a public Bluesky profile without signing in.</p>
            </div>
            <ArrowRight />
          </Card>
          <Card render={<Link to="/docs/tutorials/stack" />}>
            <Network />
            <div>
              <h3>Run the stack</h3>
              <p>Publish from two local servers to one timeline.</p>
            </div>
            <ArrowRight />
          </Card>
        </div>
      </section>
      <nav aria-label="Explore the documentation" className="more">
        <Link className="ds-link" to="/docs/tutorials/feed">
          Try the Bluesky feed <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/how-to/resolve-handle">
          How-to guides <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/explanation/timeline">
          How the timeline works <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/reference">
          API reference <ArrowRight size={16} />
        </Link>
      </nav>
    </main>
  );
}
