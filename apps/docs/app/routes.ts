import { Array as Arr } from "effect";
import { index, route, type RouteConfig } from "@react-router/dev/routes";
import { docsPages } from "./docs-pages";

export default [
  index("routes/home.tsx"),
  route("docs", "routes/docs.tsx", [
    index("routes/start.tsx"),
    ...Arr.map(docsPages, ({ slug, file }) =>
      route(slug, file ?? `content/${slug}.mdx`),
    ),
  ]),
] satisfies RouteConfig;
