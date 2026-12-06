# syntax=docker/dockerfile:1
#
# Lined — the image Railway builds and runs.
#
# The build is driven by our own toolchain, `tooling/lined` (the Rust Lined fork
# that ships the `lined` command: Vite, Rolldown, Oxc, the package manager).
# `lined` installs the dependencies, runs the production build, and provisions
# the exact Node.js the server runs on. The runtime stage carries only that
# Node.js, the production dependencies and the built client — no toolchain and
# no npm.
#
# `tooling/lined` is a source fork: Rolldown and Oxc are compiled from source,
# which takes ~20 minutes. That is the job of toolchain.Dockerfile, which
# publishes the installed toolchain as its own image; this Dockerfile starts
# from that image, so a normal app build never compiles Rust. A push that only
# touches the app reuses every layer here and finishes in a few minutes.

# --- stage 1: the published toolchain ---------------------------------------
# Built by toolchain.Dockerfile — on changes under tooling/lined/, and by the
# image workflow if the tag is missing. Override TOOLCHAIN_IMAGE to pin a tag.
ARG TOOLCHAIN_IMAGE=ghcr.io/lineddots/lined-toolchain:latest
FROM ${TOOLCHAIN_IMAGE} AS toolchain

# --- stage 2: build the app with the toolchain ------------------------------
FROM toolchain AS build
ENV CI=1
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
# Our Vite fork resolves `lined.config.ts`; Lined only looks for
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
# libatomic1 + libstdc++6: the Node.js the toolchain provisions is built on the
# full node image and links libatomic; bookworm-slim does not ship it, so node
# failed to start with "libatomic.so.1: cannot open shared object file".
RUN apt-get update && apt-get install -y --no-install-recommends \
      gosu ca-certificates libatomic1 libstdc++6 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin node
# Node.js provisioned by the toolchain, not a node:* base image. Run it here so
# a missing shared library fails the image build instead of the deploy.
COPY --from=build /tmp/node /usr/local/bin/node
RUN node --version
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
