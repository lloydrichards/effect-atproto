import {
  Link,
  Links,
  useLocation,
  Outlet,
  Scripts,
  ScrollRestoration,
  isRouteErrorResponse,
  useRouteError,
} from "react-router";
import { ArrowUpRight } from "lucide-react";
import { TooltipProvider } from "./components/atoms/tooltip";
import { Wordmark } from "./components/atoms/wordmark";
import { ThemeToggle } from "./components/theme-toggle";
import interLatin from "virtual:inter-latin?url";
import "@fontsource-variable/inter/index.css";
import "./app.css";

const umamiWebsiteId = import.meta.env.VITE_UMAMI_WEBSITE_ID;

const themeScript = {
  __html: `
  try {
    const theme = localStorage.getItem("docs-theme");
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  } catch {}
`,
};

export const Layout = ({ children }: { children: React.ReactNode }) => (
  <html lang="en" suppressHydrationWarning>
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <link
        rel="preload"
        href={interLatin}
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      <script dangerouslySetInnerHTML={themeScript} />
      {umamiWebsiteId ? (
        <script
          defer
          src="https://umami.lloydrichards.dev/script.js"
          data-website-id={umamiWebsiteId}
        />
      ) : null}
      <link rel="icon" href="/mark.svg" type="image/svg+xml" sizes="any" />
      <Links />
    </head>
    <body className="ds-focus">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TooltipProvider delay={450}>
        <HomeHeader />
        {children}
      </TooltipProvider>
      <ScrollRestoration />
      <Scripts />
    </body>
  </html>
);

function HomeHeader() {
  const { pathname } = useLocation();

  if (pathname !== "/") return null;

  return (
    <header className="mast">
      <div className="wrap flex items-center justify-between">
        <Wordmark size={34} />
        <nav aria-label="Main">
          <Link to="/docs">Docs</Link>
          <Link to="/docs/reference">API reference</Link>
          <Link to="/docs/tutorials/feed">Recent posts</Link>
          <a href="https://github.com/lloydrichards/effect-atproto">
            GitHub <ArrowUpRight />
          </a>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}

export default Outlet;

export function ErrorBoundary() {
  const error = useRouteError();

  return (
    <main id="main" className="wrap py-16">
      <h1 className="text-3xl font-bold">
        {isRouteErrorResponse(error) && error.status === 404
          ? "Page not found"
          : "Could not open this page"}
      </h1>
      <Link className="ds-link mt-6" to="/">
        Return to the documentation home
      </Link>
    </main>
  );
}
