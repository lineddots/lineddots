# syntax=docker/dockerfile:1
#
# Lined — the image Railway builds and runs.
#
# The build is driven by our own toolchain, `tooling/lined` (the Rust Vite+ fork
# that ships the `lined` command: Vite, Rolldown, Oxc, the package manager).
# `lined` installs the dependencies, runs the production build, and provisions
# the exact Node.js the server runs on. The runtime stage carries only that
# Node.js, the production dependencies and the built client — no toolchain and
# no npm.
#
# `tooling/lined` is a source fork: Rolldown and Oxc are compiled from source,
# so the toolchain stage is the long part of this build. It sits in its own
# layer and is only rebuilt when `tooling/lined` changes — app edits reuse it.

# --- stage 1: build the toolchain -------------------------------------------
FROM node:24-bookworm AS toolchain
ENV CI=1 \
    LINED_HOME=/root/.lined \
    DEBIAN_FRONTEND=noninteractive \
    CARGO_TERM_COLOR=never
# git + network: `sync-remote` clones Rolldown, Vite and oxc-node at the commits
# pinned in packages/tools/.upstream-versions.json (those checkouts are
# gitignored, so they are fetched here rather than copied).
# build-essential + python3 + cmake: @napi-rs builds the native `lined` binding,
# and Rolldown's mimalloc crates compile through CMake.
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential python3 cmake git curl ca-certificates xz-utils \
    && rm -rf /var/lib/apt/lists/*
# rust-toolchain.toml pins nightly-2026-08-02 with rust-src and two bare-metal
# targets; rustup provisions exactly that on the first cargo invocation.
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
ENV PATH=/root/.cargo/bin:/root/.lined/bin:$PATH
# packageManager in tooling/lined/package.json.
RUN npm install -g pnpm@12.11.2
WORKDIR /toolchain
COPY tooling/lined/ ./
RUN node packages/tools/src/index.ts sync-remote
RUN pnpm install --frozen-lockfile
# The fork's own bootstrap: Rolldown's release binding, Vite (@lined/core), the
# CLI packages, the `lined` binary + trampoline, and the install into
# $LINED_HOME (so `lined` is on PATH).
RUN pnpm bootstrap-cli
# bootstrap-cli installs the CLI under $LINED_HOME; make sure `lined` resolves
# no matter which bin directory that layout used, and prove it runs.
RUN set -eux; \
    bin="$(command -v lined || find /root/.lined -maxdepth 4 -type f -name lined -perm -u+x | head -n 1)"; \
    ln -sf "$bin" /usr/local/bin/lined; \
    lined --version

# --- stage 2: build the app with the toolchain ------------------------------
# Same image as the toolchain stage so `lined` and its checkouts stay usable
# (an installed toolchain can reference its own files by absolute path).
FROM toolchain AS build
WORKDIR /app
# Dependencies first so this layer is cached across source-only changes.
COPY package.json package-lock.json ./
COPY tooling/vite ./tooling/vite
RUN lined install --frozen-lockfile
COPY . .
# The repo's `vite` is the dev fork in tooling/vite, but `lined` only builds a
# project whose `vite` is the core package at the toolchain's own core version
# ("Expected @lined/core@8.4.1000, but found vite@8.4.1"). The toolchain stage
# built exactly that core, and node_modules/vite is a symlink into this
# directory, so dropping the core in place makes the image build against the
# toolchain's Vite instead of the fork. Dev keeps the fork, which needs no
# toolchain build to run.
RUN rm -rf tooling/vite && cp -r /toolchain/packages/core tooling/vite \
    && rm -rf node_modules/vite && ln -s ../tooling/vite node_modules/vite
# Our Vite fork resolves `lined.config.ts`; Vite+ only looks for
# `vite.config.*`, so name the config explicitly for either.
RUN lined build --config lined.config.ts
# The Node.js the toolchain resolved for this project (engines.node) — the
# runtime stage runs the server on exactly that binary.
RUN cp "$(lined env which node | head -n 1)" /tmp/node

# --- still the build stage: production-only dependencies -------------------
# Its own directory and install: `--prod` over the full install in /app would
# keep the devDependencies (including the toolchain) in the tree.
WORKDIR /prod
COPY package.json package-lock.json ./
RUN lined install --frozen-lockfile --prod

# --- stage 3: runtime -------------------------------------------------------
FROM debian:bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787
# gosu: the entrypoint fixes ownership of the data volume as root, then drops
# to the unprivileged user for the server.
RUN apt-get update && apt-get install -y --no-install-recommends gosu ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin node
# Node.js provisioned by the toolchain, not a node:* base image.
COPY --from=build /tmp/node /usr/local/bin/node
COPY --from=build /prod/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
# The server and the shared (THREE-free) game modules it imports at runtime:
# src/game/{constants,arena-data,types}.ts.
COPY server ./server
COPY src/game ./src/game
COPY tsconfig*.json ./
RUN chown -R node:node /app
COPY scripts/docker-entrypoint.sh /usr/local/bin/lined-entrypoint
RUN chmod 755 /usr/local/bin/lined-entrypoint
ENTRYPOINT ["lined-entrypoint"]
EXPOSE 8787
# The SQLite stats DB lives at /app/data — mount a persistent volume there so it
# survives container churn. On Railway, attach a Railway Volume at /app/data
# (the platform rejects a Dockerfile `VOLUME`); for plain Docker, bind-mount it:
# `docker run -v "$PWD/data:/app/data" …`.
CMD ["node", "--import", "tsx", "server/index.ts"]
