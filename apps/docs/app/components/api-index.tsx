import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/atoms/input-group";
import {
  Array as Arr,
  Filter,
  Option,
  Record as Rec,
  String as Text,
} from "effect";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import modules from "../content/reference/generated/index.json";
import "./api-index.css";

function matches(text: string, query: string) {
  return Text.includes(Text.toLowerCase(text), query);
}

function matchingModules(query: string) {
  if (!query) return modules;

  const results = Arr.flatMap(modules, (entry) => {
    if (matches(entry.title, query)) return [{ ...entry, direct: true }];

    const [named, others] = Arr.partition(
      entry.symbols,
      Filter.fromPredicate((symbol) =>
        matches(`${entry.title}.${symbol.title}`, query),
      ),
    );

    const related = Arr.filter(
      others,
      (symbol) =>
        matches(symbol.category, query) || matches(symbol.description, query),
    );

    if (!named.length && !related.length && !matches(entry.description, query))
      return [];

    return [
      { ...entry, symbols: [...named, ...related], direct: named.length > 0 },
    ];
  });

  // Show name matches before incidental mentions in another module's prose.
  const [direct, related] = Arr.partition(
    results,
    Filter.fromPredicate((entry) => entry.direct),
  );

  return [...direct, ...related];
}

function resultSummary(count: number, term: string) {
  if (!term) return "Search by module, symbol, category or description.";

  if (!count)
    return "No results. Try Repo.getRecord or a phrase like “byte stream”.";

  return `${count} matching ${count === 1 ? "module" : "modules"}`;
}

function descriptionMatch(text: string, query: string) {
  if (!query) return null;

  const start = Option.getOrUndefined(
    Text.indexOf(Text.toLowerCase(text), query),
  );

  if (start === undefined) return null;

  const end = start + query.length;

  return (
    <p>
      {Text.slice(text, 0, start)}
      <mark>{Text.slice(text, start, end)}</mark>
      {Text.slice(text, end)}
    </p>
  );
}

export function ApiIndex() {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const term = Text.toLowerCase(Text.trim(query));
  const results = matchingModules(term);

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
          aria-label="Search modules, symbols, categories and descriptions"
          placeholder="Search the API"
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
        {resultSummary(results.length, term)}
      </p>
      {Arr.map(results, ({ title, slug, description, symbols }) => (
        <section key={slug} className="api-module">
          <h2>
            <Link to={`/docs/${slug}`}>{title}</Link>
          </h2>
          {descriptionMatch(description, term)}
          {Arr.map(
            Rec.toEntries(Arr.groupBy(symbols, (symbol) => symbol.category)),
            ([category, entries]) => (
              <div key={category} className="api-category">
                {category && <h3>{category}</h3>}
                <ul>
                  {Arr.map(entries, (symbol) => (
                    <li key={symbol.id}>
                      <Link to={`/docs/${slug}#${symbol.id}`}>
                        {symbol.title}
                      </Link>
                      {!matches(title, term) &&
                        descriptionMatch(symbol.description, term)}
                    </li>
                  ))}
                </ul>
              </div>
            ),
          )}
        </section>
      ))}
    </div>
  );
}
