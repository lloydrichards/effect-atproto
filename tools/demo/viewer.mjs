// Only the built client and a single read endpoint cross the public boundary.
const timeline = "/xrpc/com.example.appview.getTimeline";

const headers = {
  // Allow only the visually hidden aria-live announcement style from Effect UI.
  "Content-Security-Policy":
    "default-src 'self'; style-src-attr 'unsafe-hashes' 'sha256-gzr7iuo+1OKHKARuhRbRXVsm9Vo1sd5L4gOzCBRZhNU='; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const viewer = Bun.serve({
  hostname: "0.0.0.0",
  port: 8080,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);

    if (request.method !== "GET" || request.headers.has("upgrade"))
      return new Response(null, { status: 405, headers });

    if (pathname === "/health") return new Response("ok", { headers });

    if (pathname === timeline) {
      const target = new URL(timeline, "http://appview:9004");

      for (const [key, value] of searchParams) {
        if (
          !["limit", "cursor"].includes(key) ||
          target.searchParams.has(key) ||
          value.length > 1024
        )
          return new Response(null, { status: 400, headers });
        target.searchParams.set(key, value);
      }

      const response = await fetch(target, {
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });

      return new Response(response.body, {
        status: response.status,
        headers: { ...headers, "Content-Type": "application/json" },
      });
    }

    if (pathname === "/" || pathname === "/index.html")
      return new Response(Bun.file("public/index.html"), { headers });

    if (/^\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(pathname)) {
      const file = Bun.file("public" + pathname);

      if (await file.exists()) return new Response(file, { headers });
    }

    return new Response(null, { status: 404, headers });
  },
  error: () => new Response(null, { status: 502, headers }),
});

process.once("SIGTERM", () => {
  void viewer.stop(true);
});
