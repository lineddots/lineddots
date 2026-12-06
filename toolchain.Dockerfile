# syntax=docker/dockerfile:1
#
# Lined — the `lined` toolchain image.
#
# `tooling/lined` is a source fork (the rebranded Vite+: Rolldown, Oxc, Vite and
# the package manager), so building it means compiling Rust from source for
# around twenty minutes. That work does not change when the game does, so it is
# built once here and published to GHCR; the app image starts FROM this image
# and only runs `lined install` + `lined build`.
#
# The published stage is deliberately slim: the Node.js base plus the installed
# CLI in /root/.lined and the bundled core the app builds against. The Rust
# toolchain, the upstream checkouts and target/ stay in the builder stage.

# --- builder: compile the toolchain -----------------------------------------
FROM node:24-bookworm AS build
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
RUN npm install -g pnpm@12.11.2
WORKDIR /toolchain
COPY tooling/lined/ ./
RUN node packages/tools/src/index.ts sync-remote
RUN pnpm install --frozen-lockfile
# Rolldown's release binding, Vite (@lined/core), the CLI packages, the `lined`
# binary + trampoline, and the install into $LINED_HOME (so `lined` is on PATH).
RUN pnpm bootstrap-cli

# --- published toolchain ----------------------------------------------------
FROM node:24-bookworm AS toolchain
ENV LINED_HOME=/root/.lined \
    PATH=/root/.lined/bin:/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
# git, curl, xz and ca-certificates: `lined` provisions tools and Node.js
# releases at install time.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl ca-certificates xz-utils \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /root/.lined /root/.lined
# `pnpm bootstrap-cli` installs a local-dev CLI: $LINED_HOME/local-dev-*/
# node_modules/lined links to packages/cli and its dependencies link into the
# workspace's node_modules. Both have to travel with the image or `lined` cannot
# start.
COPY --from=build /toolchain/packages/cli /toolchain/packages/cli
COPY --from=build /toolchain/node_modules /toolchain/node_modules
# The core the toolchain built from the vendored Vite. The app image drops it in
# as the project's `vite`, because `lined build` refuses a project core that is
# not @lined/core at this exact version.
COPY --from=build /toolchain/packages/core /toolchain/packages/core
RUN ln -sf "$(command -v lined || find /root/.lined -maxdepth 4 -type f -name lined -perm -u+x | head -n 1)" /usr/local/bin/lined \
    && lined --version
