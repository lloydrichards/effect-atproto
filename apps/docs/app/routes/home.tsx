import { buttonVariants } from "~/components/atoms/button";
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
        content="Build typed AT Protocol clients and servers with Effect. Query Bluesky, follow repository changes, or serve a typed query."
      />
      <section className="intro">
        <div>
          <h1 className="ds-heading">
            Effect <span className="ds-mark">×</span>
            <br />
            AT Protocol
          </h1>
          <p>
            Build AT Protocol clients and servers in TypeScript with
            effect-atproto.
          </p>
          <Link to="/docs" className={buttonVariants()}>
            How AT Protocol works <ArrowRight size={17} />
          </Link>
        </div>
        <img src="/network.svg" alt="" width="500" height="350" />
      </section>
      <section className="starts">
        <h2>Start with a tutorial</h2>
        <div>
          <Card
            className="flex-row"
            render={<Link to="/docs/tutorials/profile" />}
          >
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
          <Card
            className="flex-row"
            render={<Link to="/docs/tutorials/serve-query" />}
          >
            <Network />
            <div>
              <h3>Serve a typed query</h3>
              <p>
                Write a server handler in Node.js and call it from a TypeScript
                client.
              </p>
            </div>
            <ArrowRight />
          </Card>
        </div>
      </section>
      <nav aria-label="Explore the documentation" className="more">
        <Link className="ds-link" to="/docs/tutorials/subscribe">
          Follow repository changes <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/how-to/resolve-handle">
          Resolve a handle <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/how-to/find-operation">
          Find and call an operation <ArrowRight size={16} />
        </Link>
        <Link className="ds-link" to="/docs/reference">
          API reference <ArrowRight size={16} />
        </Link>
      </nav>
    </main>
  );
}
