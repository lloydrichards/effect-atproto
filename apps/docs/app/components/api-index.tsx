import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/atoms/input-group";
import { Array as Arr, String as Text } from "effect";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import modules from "../content/reference/generated/index.json";
import "./api-index.css";

function matchingModules(query: string) {
  if (!query) return modules;

  return Arr.flatMap(modules, (entry) => {
    if (Text.includes(Text.toLowerCase(entry.title), query)) return [entry];

    const symbols = Arr.filter(entry.symbols, (symbol) =>
      Text.includes(Text.toLowerCase(`${entry.title}.${symbol.title}`), query),
    );

    return symbols.length > 0 ? [{ ...entry, symbols }] : [];
  });
}

export function ApiIndex() {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const matches = matchingModules(Text.toLowerCase(Text.trim(query)));

  function clear() {
    setQuery("");
    input.current?.focus();
  }

  return (
    <div className="api-index">
      <InputGroup
        role="search"
        aria-label="API reference"
        className="api-filter"
      >
        <InputGroupAddon>
          <Search size={19} aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          type="search"
          aria-label="Search modules and symbols"
          placeholder="Search modules and symbols"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") clear();
          }}
        />
        {query && (
          <InputGroupButton aria-label="Clear search" onClick={clear}>
            <X size={18} aria-hidden="true" />
          </InputGroupButton>
        )}
      </InputGroup>
      <p role="status" className="api-results">
        {matches.length === 0
          ? "No results. Try a module or symbol such as Repo.getRecord."
          : `${matches.length} ${matches.length === 1 ? "module" : "modules"}`}
      </p>
      {Arr.map(matches, ({ title, slug, symbols }) => (
        <section key={slug} className="api-module">
          <h2>
            <Link to={`/docs/${slug}`}>{title}</Link>
          </h2>
          <ul>
            {Arr.map(symbols, (symbol) => (
              <li key={symbol.id}>
                <Link to={`/docs/${slug}#${symbol.id}`}>{symbol.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
