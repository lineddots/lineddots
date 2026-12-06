//! Centralized environment variable name constants.
//!
//! Every lined-specific environment variable is defined here as a `&str`
//! constant. Using these constants instead of string literals ensures:
//!
//! - **Single source of truth** — each name defined once.
//! - **Compile-time typo detection** — a misspelled constant name won't compile.
//! - **Easy discoverability** — grep this file to see all env vars.
//!
//! Standard system variables (`PATH`, `HOME`, `CI`, etc.) are intentionally
//! excluded — they're well-known and benefit less from constant definitions.
//! The `XDG_*_HOME` base-directory variables are the exception: they
//! participate in `VpDirs` path resolution, so they get constants too.
//!
//! # Adding a new variable
//!
//! `lined run` hides `LINED_*` variables from cached tasks unless they are listed in
//! `lined_untracked_env_vars()` in `packages/cli/binding/src/cli/mod.rs`. When
//! you add a variable here, decide whether it belongs in that list:
//!
//! - **Add it** if a `lined`/`linedx` process spawned inside a task needs the same
//!   value to behave consistently, such as runtime or layout configuration
//!   (`LINED_HOME`, `LINED_NODE_VERSION`). Listed variables are passed through
//!   without affecting the cache key.
//! - **Leave it out** if it carries secrets, controls the task runner itself
//!   (`LINED_REMOTE_CACHE*`, `LINED_RUN*`), or is a one-shot handoff marker meant only
//!   for the next process (`LINED_RAW_SUBCOMMAND`, `LINED_DUMP_DIRS`).

// ── Config: read once at startup via EnvConfig ──────────────────────────

/// Override pinning every category root under one directory.
///
/// This is the highest-priority layout rule. When set, `bin` uses
/// `<root>/bin`, and `cache` uses `<root>/cache`. Data, config, and state use
/// `<root>`. Old environment scripts and custom-location installs export this
/// variable. Fresh installs do not set it. Prefer `LINED_*_DIR` or `XDG_*`.
pub const LINED_HOME: &str = "LINED_HOME";

/// Override directory for executables and shims.
///
/// Applies only when `LINED_DATA_DIR` and `LINED_CACHE_DIR` are also absolute. A
/// single-root install from `LINED_HOME` or the existing-install check ignores
/// the complete group.
pub const LINED_BIN_DIR: &str = "LINED_BIN_DIR";

/// Override directory for CLI versions, Node.js runtimes, and package managers.
/// These files use most of the disk space. Applies only as part of the complete
/// `LINED_BIN_DIR`, `LINED_DATA_DIR`, and `LINED_CACHE_DIR` group.
pub const LINED_DATA_DIR: &str = "LINED_DATA_DIR";

/// Override directory for the disposable cache. Applies only as part of the
/// complete `LINED_BIN_DIR`, `LINED_DATA_DIR`, and `LINED_CACHE_DIR` group.
pub const LINED_CACHE_DIR: &str = "LINED_CACHE_DIR";

// ── XDG base directories: read by VpDirs resolution ────────────────────

/// XDG base directory for user configuration.
pub const XDG_CONFIG_HOME: &str = "XDG_CONFIG_HOME";

/// XDG base directory for user data.
pub const XDG_DATA_HOME: &str = "XDG_DATA_HOME";

/// XDG base directory for user state.
pub const XDG_STATE_HOME: &str = "XDG_STATE_HOME";

/// XDG base directory for disposable caches.
pub const XDG_CACHE_HOME: &str = "XDG_CACHE_HOME";

/// All environment variables that the `VpDirs` resolution chain reads. Tests
/// clear them to isolate resolution from the developer shell. The Lined
/// environment script usually exports `LINED_HOME` in that shell.
pub const LAYOUT_OVERRIDE_VARS: &[&str] = &[
    LINED_HOME,
    LINED_BIN_DIR,
    LINED_DATA_DIR,
    LINED_CACHE_DIR,
    XDG_DATA_HOME,
    XDG_CACHE_HOME,
    XDG_CONFIG_HOME,
    XDG_STATE_HOME,
];

/// Log filter string for `tracing_subscriber` (e.g. `"debug"`, `"vt=trace"`).
pub const LINED_LOG: &str = "LINED_LOG";

/// NPM registry URL (lowercase form, highest priority).
pub const NPM_CONFIG_REGISTRY: &str = "npm_config_registry";

/// NPM registry URL (uppercase fallback).
pub const NPM_CONFIG_REGISTRY_UPPER: &str = "NPM_CONFIG_REGISTRY";

/// Node.js distribution mirror URL for downloads.
pub const LINED_NODE_DIST_MIRROR: &str = "LINED_NODE_DIST_MIRROR";

/// Skip PGP signature verification of `SHASUMS256.txt` when non-empty (escape hatch).
/// The SHA-256 checksum is still verified.
pub const LINED_NODE_SKIP_SIGNATURE_VERIFY: &str = "LINED_NODE_SKIP_SIGNATURE_VERIFY";

/// Override Node.js version (takes highest priority in version resolution).
pub const LINED_NODE_VERSION: &str = "LINED_NODE_VERSION";

/// Opt-in Node.js selector for first-start installation.
/// Defaults to the pinned Node.js release when unset.
pub const LINED_SETUP_NODE_VERSION: &str = "LINED_SETUP_NODE_VERSION";
/// File used to return the exact project Node.js version to a CI installer.
pub const LINED_SETUP_NODE_VERSION_FILE: &str = "LINED_SETUP_NODE_VERSION_FILE";

/// Resolve global CLI dependencies without the installation lockfile when set to `1`.
pub const LINED_SETUP_SKIP_INSTALL_LOCKFILE: &str = "LINED_SETUP_SKIP_INSTALL_LOCKFILE";

/// Load the Vite config through Vite instead of reading it statically when set to `1`.
pub const LINED_SKIP_STATIC_CONFIG: &str = "LINED_SKIP_STATIC_CONFIG";

/// Override package manager and version for lined commands (for example, `pnpm@10.18.0`).
/// Direct package-manager shims use their own version overrides instead.
pub const LINED_PACKAGE_MANAGER: &str = "LINED_PACKAGE_MANAGER";

/// Override the npm and npx shim version.
pub const LINED_NPM_VERSION: &str = "LINED_NPM_VERSION";

/// Override the pnpm, pnpx, pn, and pnx shim version.
pub const LINED_PNPM_VERSION: &str = "LINED_PNPM_VERSION";

/// Override the yarn and yarnpkg shim version.
pub const LINED_YARN_VERSION: &str = "LINED_YARN_VERSION";

/// Override the bun and bunx shim version.
pub const LINED_BUN_VERSION: &str = "LINED_BUN_VERSION";

/// Node.js management preference (`yes` or `no`).
pub const LINED_NODE_MANAGER: &str = "LINED_NODE_MANAGER";

/// Package-manager management preference shared by every family.
/// Family-specific variables take precedence over it.
pub const LINED_PM_MANAGER: &str = "LINED_PM_MANAGER";

/// npm management preference; takes precedence over `LINED_PM_MANAGER`.
pub const LINED_NPM_MANAGER: &str = "LINED_NPM_MANAGER";

/// pnpm management preference; takes precedence over `LINED_PM_MANAGER`.
pub const LINED_PNPM_MANAGER: &str = "LINED_PNPM_MANAGER";

/// Yarn management preference; takes precedence over `LINED_PM_MANAGER`.
pub const LINED_YARN_MANAGER: &str = "LINED_YARN_MANAGER";

/// Bun management preference; takes precedence over `LINED_PM_MANAGER`.
pub const LINED_BUN_MANAGER: &str = "LINED_BUN_MANAGER";

/// `1` (exactly) stops Lined from managing Node.js and every package manager:
/// at run time it neither downloads nor uses a managed installation,
/// regardless of `config.json` and the `LINED_*_MANAGER` variables.
pub const LINED_ENV_FORBIDDEN: &str = "LINED_ENV_FORBIDDEN";

/// Enable debug output for shim dispatch.
pub const LINED_DEBUG_SHIM: &str = "LINED_DEBUG_SHIM";

/// Enable eval mode for `lined env use`.
pub const LINED_ENV_USE_EVAL_ENABLE: &str = "LINED_ENV_USE_EVAL_ENABLE";

/// Explicitly specify the current shell.
pub const LINED_SHELL: &str = "LINED_SHELL";

/// Nushell version that `lined env setup` uses to select the `env.nu` syntax,
/// instead of running `nu`. Tests set it to make the output independent of
/// the installed Nushell.
pub const LINED_NU_VERSION: &str = "LINED_NU_VERSION";

/// Filter for update task types.
pub const LINED_UPDATE_TASK_TYPES: &str = "LINED_UPDATE_TASK_TYPES";

/// Override directory for global CLI JS scripts.
pub const LINED_GLOBAL_CLI_JS_SCRIPTS_DIR: &str = "LINED_GLOBAL_CLI_JS_SCRIPTS_DIR";

// ── Runtime: set/removed during shim dispatch for child processes ────────

/// Bypass the lined shim and use the system tool directly.
///
/// Value is a `PATH`-style list of directories to bypass.
pub const LINED_BYPASS: &str = "LINED_BYPASS";

/// Comma-separated tools whose real binary directories have been injected into PATH.
pub const LINED_PATH_INJECTED_TOOLS: &str = "LINED_PATH_INJECTED_TOOLS";

/// Explicit tsconfig for the `linedx <script>` loader hooks, set from `linedx --tsconfig`.
pub const LINED_SCRIPT_TSCONFIG: &str = "LINED_SCRIPT_TSCONFIG";

/// Set by shim dispatch to record the active Node.js version.
pub const LINED_ACTIVE_NODE: &str = "LINED_ACTIVE_NODE";

/// Set by shim dispatch to record how the Node.js version was resolved.
pub const LINED_RESOLVE_SOURCE: &str = "LINED_RESOLVE_SOURCE";

/// Set by shell wrapper scripts to indicate which tool is being shimmed.
pub const LINED_SHIM_TOOL: &str = "LINED_SHIM_TOOL";

/// Set (to `1`) only by the PTY snapshot runner to enable render-milestone
/// emission (invisible window-title updates the tests synchronize on).
///
/// The value is a cross-process contract: the runner and the JS prompts
/// package (`packages/prompts/src/milestone.ts`) spell the literal
/// independently.
pub const LINED_EMIT_MILESTONES: &str = "LINED_EMIT_MILESTONES";

/// Set by Windows shim wrappers that route through `lined env exec`.
///
/// When present, `env exec` can normalize wrapper-inserted argument separators
/// before forwarding to the actual tool.
pub const LINED_SHIM_WRAPPER: &str = "LINED_SHIM_WRAPPER";

/// Vite Task sets this on the tasks that it spawns (`vt::MARKER_ENV_NAME`).
pub const LINED_RUN: &str = "LINED_RUN";

/// The subcommand as the user wrote it, passed from the global CLI to the local
/// one.
///
/// A command runs under its canonical name (`lined format` runs `fmt`), which loses
/// the spelling. This carries the original alongside it. An empty value means
/// that the global CLI already printed the note about a script with the same
/// name.
pub const LINED_RAW_SUBCOMMAND: &str = "LINED_RAW_SUBCOMMAND";

/// Set (to `1`) when `-C` or the global CLI's app target selection fixed the
/// working directory before the global CLI delegates a command.
///
/// The local CLI uses this marker to skip its own app target selection after
/// the global CLI changes the child process directory and removes `-C` from
/// its arguments.
pub const LINED_EXPLICIT_CHDIR: &str = "LINED_EXPLICIT_CHDIR";

/// Path to the lined binary, passed to JS scripts so they can invoke CLI commands.
pub const LINED_CLI_BIN: &str = "LINED_CLI_BIN";

/// Global CLI version, passed from Rust binary to JS for --version display.
pub const LINED_GLOBAL_VERSION: &str = "LINED_GLOBAL_VERSION";

/// Advertises that the process tree is running under Lined (value: `lined/<version>`).
///
/// Each global or local `lined`, `linedr`, or `linedx` invocation sets its own version.
/// Ordinary tool shims preserve an inherited value without creating one.
/// Tools we invoke (e.g. `lined dlx create-vite`) use this instead of
/// `npm_config_user_agent`, which the underlying package manager overwrites.
pub const LINED_USER_AGENT: &str = "LINED_USER_AGENT";

// ── HTTP client configuration ───────────────────────────────────────────

/// Override the per-request timeout (in seconds) for large file downloads
/// (Node.js runtimes, package-manager tarballs).
///
/// Must be a positive integer number of seconds no larger than 86400
/// (24 hours); an invalid value warns and is ignored. Default: 600
/// (10 minutes). Duration formats like `10m` may be supported later.
pub const LINED_DOWNLOAD_TIMEOUT: &str = "LINED_DOWNLOAD_TIMEOUT";

/// Path to a PEM bundle of extra CA certificates to trust for HTTPS.
///
/// Industry-standard env var also set by tools like Socket Firewall Free.
///
/// Note on semantics: lined treats this as **additive** to the system trust
/// store (matches Node.js's `NODE_EXTRA_CA_CERTS`), not as a replacement.
/// This differs from OpenSSL/curl/git, which use `SSL_CERT_FILE` as the
/// *sole* trusted bundle. Users who want strict isolation should also
/// restrict outbound traffic at the network layer.
pub const SSL_CERT_FILE: &str = "SSL_CERT_FILE";

/// Path to a PEM bundle of extra CA certificates to trust for HTTPS.
///
/// Node.js convention; honored alongside `SSL_CERT_FILE` for setups that only
/// configure the Node-flavored variable. Always additive to the system trust
/// store.
pub const NODE_EXTRA_CA_CERTS: &str = "NODE_EXTRA_CA_CERTS";

/// Disable HTTPS certificate verification in lined's shared HTTP client.
///
/// Diagnostic escape hatch only. Setting this to any value triggers a loud
/// startup warning. Do not use in production.
pub const LINED_INSECURE_TLS: &str = "LINED_INSECURE_TLS";

// ── Testing / Development ───────────────────────────────────────────────

/// When set to `1`, the global CLI prints the layout mode and the five category
/// roots from [`crate::EnvConfig`], then exits. It prints one value on each
/// line. Installers use this variable when they have a `lined` binary. Thus, they
/// do not implement directory resolution again.
pub const LINED_DUMP_DIRS: &str = "LINED_DUMP_DIRS";

/// Bootstrap capability probe; presence requests only the self-setup contract.
pub const LINED_SELF_SETUP_SUPPORT_CHECK: &str = "LINED_SELF_SETUP_SUPPORT_CHECK";

/// Skip persistent shell/PATH changes during first-start installation.
pub const LINED_SELF_SETUP_NO_MODIFY_PATH: &str = "LINED_SELF_SETUP_NO_MODIFY_PATH";

/// Bootstrap consent to replace existing Lined entrypoints during unattended setup.
pub const LINED_SELF_SETUP_REPLACE_EXISTING: &str = "LINED_SELF_SETUP_REPLACE_EXISTING";

/// Keys in [`LINED_DUMP_DIRS`] output. Each value uses one `<key>\t<value>` line.
/// The `lined_global_cli` printer and `lined-setup` parser share these values.
/// `install.sh` and `install.ps1` use the same keys.
pub mod dump_dirs {
    pub const LAYOUT: &str = "layout";
    pub const DATA: &str = "data";
    pub const BIN: &str = "bin";
    pub const CACHE: &str = "cache";
    pub const CONFIG: &str = "config";
    pub const STATE: &str = "state";
}

/// Override the trampoline binary path for tests.
///
/// When set, `get_trampoline_path()` uses this path instead of resolving
/// relative to `current_exe()`. Only used in test environments.
pub const LINED_TRAMPOLINE_PATH: &str = "LINED_TRAMPOLINE_PATH";

/// Emit shell assignments after self-setup (sh or powershell).
pub const LINED_SELF_SETUP_SHELL: &str = "LINED_SELF_SETUP_SHELL";
