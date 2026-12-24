import { PageMetadata } from "../components/page-metadata";
import { buttonVariants } from "~/components/atoms/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
} from "~/components/atoms/card";
import {
  ArrowRight,
  SquareTerminal,
  Server,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import "./home.css";

function TutorialCard({
  to,
  icon: Icon,
  title,
  children,
}: {
  to: string;
  icon: LucideIcon;
  title: string;
  children: string;
}) {
  return (
    <Card
      render={<Link to={to} />}
      className="flex-row items-center gap-0 py-0"
    >
      <div className="tutorial-symbol" aria-hidden="true">
        <Icon strokeWidth={2.25} />
      </div>
      <CardHeader className="min-w-0 flex-1">
        <h3>{title}</h3>
        <CardDescription className="text-base">{children}</CardDescription>
        <CardAction className="self-center">
          <ArrowRight aria-hidden="true" />
        </CardAction>
      </CardHeader>
    </Card>
  );
}

export default function Home() {
  return (
    <main className="wrap home" tabIndex={-1} id="main">
      <PageMetadata
        path="/"
        title="effect-atproto | AT Protocol SDK for TypeScript and Effect"
        description="Build typed AT Protocol clients and servers with Effect. Query Bluesky, follow repository changes, or serve a typed query."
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
          <TutorialCard
            to="/docs/tutorials/profile"
            icon={SquareTerminal}
            title="Read public Bluesky data"
          >
            Read a profile with Node.js and npm, then fetch recent posts. No
            sign-in required.
          </TutorialCard>
          <TutorialCard
            to="/docs/tutorials/serve-query"
            icon={Server}
            title="Serve a typed query"
          >
            Write a server handler in Node.js and call it from a TypeScript
            client.
          </TutorialCard>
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
