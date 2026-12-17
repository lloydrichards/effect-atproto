# client-react-client

React application built with Vite and Effect.

See the [project README](../../README.md) for installation and workspace commands. Run from this directory:

```sh
bun run dev
```

Open [the web app](http://localhost:3000). Port 3000 must be available.

The typed HTTP client calls the API at `http://localhost:9000` by default. Set `VITE_HTTP_API_URL` to use a different API address. Keep the API running when developing this app on its own.

## Edit the app

- `src/app.tsx` composes the page.
- `src/components/` holds UI components.
- `src/lib/` holds client utilities and Effect state.

Run `bun run build` to build the app or `bun run type-check` to check TypeScript.
