FROM docker.io/oven/bun:1.5.0 AS bun
FROM docker.io/library/node:26-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY apps/appview/package.json apps/appview/
COPY apps/client/package.json apps/client/
COPY apps/docs/package.json apps/docs/
COPY apps/pds/package.json apps/pds/
COPY apps/relay/package.json apps/relay/
COPY examples/ examples/
COPY packages/oauth/package.json packages/oauth/
COPY packages/bsky/package.json packages/bsky/
COPY packages/core/package.json packages/core/
COPY packages/effect-atproto/package.json packages/effect-atproto/
COPY packages/config-typescript/package.json packages/config-typescript/
COPY packages/design-system/package.json packages/design-system/
COPY packages/domain/package.json packages/domain/
COPY tools/api-docs/package.json tools/api-docs/
RUN bun install --frozen-lockfile --ignore-scripts
COPY packages/ packages/
COPY infra/ infra/
COPY apps/ apps/
RUN bun run --cwd packages/core build && \
    bun run --cwd packages/oauth build && \
    VITE_READ_ONLY=1 bun run --cwd apps/client build && \
    bun run --cwd apps/pds build && bun run --cwd apps/relay build && \
    bun run --cwd apps/appview build

RUN bun build infra/Presenter.ts --target=bun --outfile=/app/presenter.mjs
COPY tools/demo/setup.mjs tools/demo/
RUN bun build tools/demo/setup.mjs --target=bun --outfile=/app/setup.mjs
# SignedRepo resolves this optional peer by name at runtime.
RUN bun build node_modules/@atproto/repo/dist/index.js --target=bun --outfile=/app/repo.js

FROM bun AS runtime
WORKDIR /app
RUN mkdir /data /pin && chown bun:bun /data /pin
COPY --from=build /app/repo.js node_modules/@atproto/repo/index.js
COPY --from=build /app/apps/pds/dist/index.js pds.js
COPY --from=build /app/apps/relay/dist/index.js relay.js
COPY --from=build /app/apps/appview/dist/index.js appview.js
COPY --from=build /app/apps/client/dist/ public/
COPY --from=build /app/presenter.mjs presenter.mjs
COPY --from=build /app/setup.mjs ./
COPY tools/demo/viewer.mjs ./
USER bun
ENTRYPOINT ["bun", "--no-install"]
