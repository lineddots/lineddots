use crate::script_rewrite::{FlagConversion, ScriptRewriteConfig, rewrite_script};

const ESLINT_CONFIG: ScriptRewriteConfig = ScriptRewriteConfig {
    source_command: "eslint",
    target_subcommand: "lint",
    boolean_flags: &[
        "--cache",
        "--no-eslintrc",
        "--debug",
        "--no-inline-config",
        "--color",
        "--no-color",
        "--exit-on-fatal-error",
        "--stats",
        "--pass-on-unpruned-suppressions",
    ],
    value_flags: &[
        "--ext",
        "--rulesdir",
        "--resolve-plugins-relative-to",
        "--parser",
        "--parser-options",
        "--plugin",
        "-o",
        "--output-file",
        "--env",
        "--cache-location",
        "--cache-file",
        "--cache-strategy",
        "--concurrency",
    ],
    // ESLint only warns about ignored files, but Oxlint fails when they leave nothing to lint.
    flag_conversions: &[FlagConversion {
        source_flags: &["--no-warn-ignored"],
        target_flag: "--no-error-on-unmatched-pattern",
        dedup_flag: "--no-error-on-unmatched-pattern",
    }],
};

/// Rewrite a single script: rename `eslint` → `lined lint` and strip ESLint-only flags.
pub fn rewrite_eslint_script(script: &str) -> String {
    rewrite_script(script, &ESLINT_CONFIG)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rewrite_eslint_script() {
        // Basic rename: eslint → lined lint
        assert_eq!(rewrite_eslint_script("eslint ."), "lined lint .");
        assert_eq!(rewrite_eslint_script("eslint --fix ."), "lined lint --fix .");
        assert_eq!(rewrite_eslint_script("eslint"), "lined lint");

        // Flag stripping + rename combined
        assert_eq!(rewrite_eslint_script("eslint --fix --ext .ts,.tsx ."), "lined lint --fix .");
        assert_eq!(rewrite_eslint_script("eslint --ext .ts ."), "lined lint .");
        assert_eq!(rewrite_eslint_script("eslint --rulesdir ./rules --fix ."), "lined lint --fix .");
        assert_eq!(
            rewrite_eslint_script("eslint --parser @typescript-eslint/parser --fix ."),
            "lined lint --fix ."
        );
        assert_eq!(rewrite_eslint_script("eslint --output-file report.txt ."), "lined lint .");
        assert_eq!(rewrite_eslint_script("eslint --env browser --fix ."), "lined lint --fix .");

        // value flags: --flag=value form
        assert_eq!(rewrite_eslint_script("eslint --ext=.ts,.tsx ."), "lined lint .");

        // boolean flags
        assert_eq!(rewrite_eslint_script("eslint --cache --fix ."), "lined lint --fix .");
        assert_eq!(rewrite_eslint_script("eslint --no-eslintrc --fix ."), "lined lint --fix .");
        assert_eq!(rewrite_eslint_script("eslint --debug ."), "lined lint .");
        // Oxlint supports this flag with the same meaning, so it is kept
        assert_eq!(
            rewrite_eslint_script("eslint --no-error-on-unmatched-pattern --fix ."),
            "lined lint --no-error-on-unmatched-pattern --fix ."
        );
        // ignored-only file lists keep succeeding, as they did with ESLint
        assert_eq!(
            rewrite_eslint_script("eslint --max-warnings 0 --no-warn-ignored --fix"),
            "lined lint --max-warnings 0 --no-error-on-unmatched-pattern --fix"
        );
        assert_eq!(
            rewrite_eslint_script(
                "eslint --no-warn-ignored --no-error-on-unmatched-pattern --fix ."
            ),
            "lined lint --no-error-on-unmatched-pattern --fix ."
        );
        assert_eq!(rewrite_eslint_script("eslint --no-inline-config ."), "lined lint .");
        assert_eq!(rewrite_eslint_script("eslint --no-color --stats --fix ."), "lined lint --fix .");

        // Oxlint has no cache, so cache options go with --cache
        assert_eq!(
            rewrite_eslint_script(
                "eslint --cache --cache-location node_modules/.cache/eslint --cache-strategy content --fix ."
            ),
            "lined lint --fix ."
        );
        assert_eq!(rewrite_eslint_script("eslint -o report.txt ."), "lined lint .");

        // flags Oxlint accepts stay
        assert_eq!(
            rewrite_eslint_script("eslint --quiet --max-warnings 0 --ignore-pattern dist ."),
            "lined lint --quiet --max-warnings 0 --ignore-pattern dist ."
        );

        // multiple flags stripped at once
        assert_eq!(
            rewrite_eslint_script("eslint --fix --ext .ts,.tsx --cache ."),
            "lined lint --fix ."
        );

        // edge case: value flag at end with no value
        assert_eq!(rewrite_eslint_script("eslint --ext"), "lined lint");

        // compound: only eslint segments rewritten, other commands untouched
        assert_eq!(
            rewrite_eslint_script("eslint --ext .ts . && vite build --debug"),
            "lined lint . && vite build --debug"
        );
        assert_eq!(
            rewrite_eslint_script("eslint --cache --fix . && other-tool --env production"),
            "lined lint --fix . && other-tool --env production"
        );
        assert_eq!(
            rewrite_eslint_script("some-tool --cache && eslint --ext .ts ."),
            "some-tool --cache && lined lint ."
        );
        assert_eq!(
            rewrite_eslint_script("eslint --ext .ts . && eslint --cache --fix src/"),
            "lined lint . && lined lint --fix src/"
        );
        assert_eq!(rewrite_eslint_script("eslint . && vite build"), "lined lint . && vite build");

        // non-eslint commands pass through unchanged (no-op returns original exactly)
        assert_eq!(rewrite_eslint_script("lined build"), "lined build");
        assert_eq!(rewrite_eslint_script("lined lint --cache --fix ."), "lined lint --cache --fix .");
        assert_eq!(rewrite_eslint_script("echo 'a |b'"), "echo 'a |b'");

        // pipe: only eslint segment rewritten, piped command untouched
        assert_eq!(
            rewrite_eslint_script("eslint --cache . | tee report.txt"),
            "lined lint . | tee report.txt"
        );

        // eslint with env var prefix
        assert_eq!(
            rewrite_eslint_script("NODE_ENV=test eslint --cache --ext .ts ."),
            "NODE_ENV=test lined lint ."
        );
    }

    #[test]
    fn test_rewrite_eslint_strips_flags_oxlint_rejects() {
        // Each value flag must also drop its value; a boolean flag must keep the next token.
        for flags in [
            "-o report.txt",
            "--cache-location .eslintcache",
            "--cache-file .eslintcache",
            "--cache-strategy content",
            "--concurrency 2",
            "--color",
            "--no-color",
            "--stats",
            "--exit-on-fatal-error",
            "--pass-on-unpruned-suppressions",
        ] {
            assert_eq!(
                rewrite_eslint_script(&format!("eslint {flags} --fix .")),
                "lined lint --fix .",
                "{flags}"
            );
        }

        // Stripping these would change what the script checks or fixes, so they stay and fail loudly.
        assert_eq!(
            rewrite_eslint_script("eslint -c eslint.ci.config.mjs src"),
            "lined lint -c eslint.ci.config.mjs src"
        );
        assert_eq!(
            rewrite_eslint_script("eslint --rule 'no-console: error' src"),
            "lined lint --rule 'no-console: error' src"
        );
        for flags in [
            "--no-config-lookup",
            "--global appRuntime",
            "--report-unused-inline-configs error",
            "--suppress-rule no-console",
            "--suppressions-location suppressions.json",
            "--flag v10_config_lookup_from_file",
        ] {
            assert_eq!(
                rewrite_eslint_script(&format!("eslint {flags} --fix src")),
                format!("lined lint {flags} --fix src"),
            );
        }
        assert_eq!(
            rewrite_eslint_script("eslint --fix --pass-on-no-patterns $FILES"),
            "lined lint --fix --pass-on-no-patterns $FILES"
        );
        assert_eq!(
            rewrite_eslint_script("eslint --fix --fix-type layout src"),
            "lined lint --fix --fix-type layout src"
        );
    }

    #[test]
    fn test_rewrite_eslint_compound_commands() {
        // subshell (brush-parser adds spaces inside parentheses)
        assert_eq!(rewrite_eslint_script("(eslint --cache .)"), "( lined lint . )");

        // brace group: must have ; before }
        assert_eq!(rewrite_eslint_script("{ eslint --cache .; }"), "{ lined lint .; }");

        // if clause: must have ; before fi
        assert_eq!(
            rewrite_eslint_script("if [ -f .eslintrc ]; then eslint --cache .; fi"),
            "if [ -f .eslintrc ]; then lined lint .; fi"
        );

        // while loop
        assert_eq!(
            rewrite_eslint_script("while true; do eslint .; done"),
            "while true; do lined lint .; done"
        );
    }

    #[test]
    fn test_rewrite_eslint_cross_env() {
        // cross-env with eslint
        assert_eq!(
            rewrite_eslint_script("cross-env NODE_ENV=test eslint --cache --ext .ts ."),
            "cross-env NODE_ENV=test lined lint ."
        );

        // cross-env with eslint and --fix
        assert_eq!(
            rewrite_eslint_script("cross-env NODE_ENV=test eslint --cache --fix ."),
            "cross-env NODE_ENV=test lined lint --fix ."
        );

        // cross-env without eslint — passes through unchanged
        assert_eq!(
            rewrite_eslint_script("cross-env NODE_ENV=test jest"),
            "cross-env NODE_ENV=test jest"
        );

        // multiple env vars before eslint
        assert_eq!(
            rewrite_eslint_script("cross-env NODE_ENV=test CI=true eslint --cache ."),
            "cross-env NODE_ENV=test CI=true lined lint ."
        );
    }

    #[test]
    fn test_rewrite_eslint_bunx() {
        assert_eq!(
            rewrite_eslint_script("bunx --bun eslint --cache --fix ."),
            "bunx --bun lined lint --fix ."
        );
        assert_eq!(
            rewrite_eslint_script("dotenv -e .env -- bunx --bun eslint --ext .ts ."),
            "dotenv -e .env -- bunx --bun lined lint ."
        );
        assert_eq!(
            rewrite_eslint_script("bunx --bun eslint-plugin-foo"),
            "bunx --bun eslint-plugin-foo"
        );
    }
}
