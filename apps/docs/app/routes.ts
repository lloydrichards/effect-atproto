import { Array as Arr } from "effect";
import { index, route, type RouteConfig } from "@react-router/dev/routes";
import { docsPages } from "./docs-pages";

export default [
  index("routes/home.tsx"),
  route(
    "docs",
    "routes/docs.tsx",
    Arr.map(docsPages, ({ slug, file }) => {
      const source = file ?? `content/${slug}.mdx`;

      return slug ? route(slug, source) : index(source);
    }),
  ),
] satisfies RouteConfig;
