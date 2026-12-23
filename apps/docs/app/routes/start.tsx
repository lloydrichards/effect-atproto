import { Array as Arr } from "effect";
import { Link } from "react-router";
import { docsPages } from "../docs-pages";

export default function Start() {
  return (
    <article className="docs-prose">
      <h1>Documentation</h1>
      <p>
        Choose a tutorial to start a project or browse the SDK documentation.
      </p>
      <ul>
        {Arr.map(docsPages, ({ slug, title }) => (
          <li key={slug}>
            <Link to={`/docs/${slug}`}>{title}</Link>
          </li>
        ))}
      </ul>
    </article>
  );
}
