import { Button } from "~/components/atoms/button";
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
import { ArrowRight, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  NavigationType,
  useNavigationType,
  useSearchParams,
} from "react-router";
import modules from "../content/reference/generated/index.json";
import "./api-index.css";

function matches(text: string, query: string) {
  return Text.includes(Text.toLowerCase(text), query);
}

function matchingModules(query: string) {
  if (!query) return modules;

  const [packages, remaining] = Arr.partition(
    modules,
    Filter.fromPredicate(
      ({ packageName }) =>
        Text.startsWith(packageName, query) ||
        Text.includes(packageName, "/" + query),
    ),
  );

  const results = Arr.flatMap(remaining, (entry) => {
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

  return [...packages, ...direct, ...related];
}

function resultSummary(count: number, term: string) {
  if (!term)
    return "Search by package, module, symbol, category or description.";

  if (!count) return "No results. Try a symbol or a shorter phrase.";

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
  const [params, setParams] = useSearchParams();
  const navigation = useNavigationType();
  const [query, setQuery] = useState("");
  const [ready, setReady] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const term = Text.toLowerCase(Text.trim(query));
  const results = matchingModules(term);

  // The prerendered catalog has no search term. Restore it after hydration and on Back.
  useEffect(() => {
    if (navigation === NavigationType.Pop) setQuery(params.get("q") ?? "");
    setReady(true);
  }, [navigation, params]);

  function search(value: string) {
    setQuery(value);
    const next = new URLSearchParams(params);

    if (value) next.set("q", value);
    else next.delete("q");

    setParams(next, { replace: true, preventScrollReset: true });
  }

  function replaceQuery(value: string) {
    search(value);
    input.current?.focus();
  }

  return (
    <div className="api-index">
      <noscript>
        <p className="mb-5">
          Use your browser’s Find command to search this index.
        </p>
      </noscript>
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
          disabled={!ready}
          aria-label="Search packages, modules, symbols, categories and descriptions"
          placeholder="Search the API"
          value={query}
          onChange={(event) => search(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") replaceQuery("");
          }}
        />
        {query && (
          <InputGroupButton
            aria-label="Clear search"
            onClick={() => replaceQuery("")}
          >
            <X size={18} aria-hidden="true" />
          </InputGroupButton>
        )}
      </InputGroup>
      <p role="status" className="api-results" data-filtered={!!term}>
        {resultSummary(results.length, term)}
      </p>
      {!results.length && (
        <div
          className="flex flex-wrap gap-4"
          role="group"
          aria-label="Example searches"
        >
          {Arr.map(["Repo.getRecord", "byte stream"], (example) => (
            <Button
              key={example}
              variant="neutral"
              className="max-w-full"
              onClick={() => replaceQuery(example)}
            >
              <Search size={16} aria-hidden="true" />
              <span>{example}</span>
            </Button>
          ))}
        </div>
      )}
      {Arr.map(
        results,
        ({ title, slug, packageName, description, symbols }) => (
          <section key={slug} className="api-module">
            <h2>
              <Link to={`/docs/${slug}`}>
                <span>{title}</span>
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <small>{packageName}</small>
            </h2>
            {descriptionMatch(description, term)}
            {Arr.map(
              Rec.toEntries(Arr.groupBy(symbols, (symbol) => symbol.category)),
              ([category, entries]) => (
                <div key={category} className="api-category">
                  {category && (
                    <h3>
                      {term && matches(category, term) ? (
                        <mark>{category}</mark>
                      ) : (
                        category
                      )}
                    </h3>
                  )}
                  <ul>
                    {Arr.map(entries, (symbol) => (
                      <li key={symbol.id}>
                        <Link to={`/docs/${slug}#${symbol.id}`}>
                          {!matches(title, term) &&
                          matches(`${title}.${symbol.title}`, term) ? (
                            <mark>{symbol.title}</mark>
                          ) : (
                            symbol.title
                          )}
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
        ),
      )}
    </div>
  );
}
