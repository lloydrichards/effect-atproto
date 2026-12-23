import { Array as Arr } from "effect";
import { Link } from "react-router";
import { docsPages } from "../docs-pages";

const sections = [
  [
    "Tutorials",
    "Build your first client or publish a post on your own servers.",
  ],
  [
    "How-to guides",
    "Solve a specific problem with the SDK or the local stack.",
  ],
  [
    "Explanation",
    "Follow a post through the network and see how the code fits together.",
  ],
  ["Reference", "Look up public imports, signatures and service requirements."],
] as const;

export default function Start() {
  return (
    <article className="docs-prose">
      <h1>Documentation</h1>
      {Arr.map(sections, ([section, description]) => (
        <section key={section} className="start-section">
          <h2>{section}</h2>
          <p>{description}</p>
          <ul>
            {Arr.map(
              Arr.filter(docsPages, (page) => page.section === section),
              ({ slug, title }) => (
                <li key={slug}>
                  <Link to={`/docs/${slug}`}>{title}</Link>
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
    </article>
  );
}
