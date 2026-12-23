import { Card } from "~/components/atoms/card";
import { ArrowRight, Terminal, Network } from "lucide-react";
import { Link } from "react-router";
import "./home.css";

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
            Use effect-atproto with TypeScript to read Bluesky posts or build a
            timeline that combines posts from different servers.
          </p>
          <Link to="/docs" className="ds-button ds-button-primary">
            How AT Protocol works <ArrowRight size={17} />
          </Link>
        </div>
        <img src="/network.svg" alt="" width="500" height="350" />
      </section>
      <section className="starts">
        <h2>Start with a tutorial</h2>
        <div>
          <Card render={<Link to="/docs/tutorials/profile" />}>
            <Terminal />
            <div>
              <h3>Read public Bluesky data</h3>
              <p>
                Read a profile with Node.js and npm, then fetch recent posts. No
                sign-in required.
              </p>
            </div>
            <ArrowRight />
          </Card>
          <Card render={<Link to="/docs/tutorials/stack" />}>
            <Network />
            <div>
              <h3>Build a local network</h3>
              <p>
                Use Node.js to combine updates from two servers and choose which
                posts appear on your timeline.
              </p>
            </div>
            <ArrowRight />
          </Card>
        </div>
      </section>
      <nav aria-label="Explore the documentation" className="more">
        <Link className="ds-link" to="/docs/tutorials/feed">
          Fetch recent posts <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/how-to/resolve-handle">
          Resolve a handle <ArrowRight size={16} />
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
