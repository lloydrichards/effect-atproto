import { layerHttp } from "effect/ui/html/HtmlServerHttp";
import { document } from "virtual:effect/ui/document";
import { App, Routes } from "./app";

export const prerender = ["/"];

export default layerHttp(App, {
  routes: Routes,
  document,
  base: import.meta.env.BASE_URL,
});
