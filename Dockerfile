# syntax=docker/dockerfile:1

FROM oven/bun:1.3.13 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN bun build src/index.ts --compile --outfile /out/libre-computer-use-mcp

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home cua
COPY --from=build /out/libre-computer-use-mcp /usr/local/bin/libre-computer-use-mcp
USER cua
ENTRYPOINT ["/usr/local/bin/libre-computer-use-mcp"]
