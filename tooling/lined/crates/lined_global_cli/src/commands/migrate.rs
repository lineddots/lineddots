//! Migration command (Category B: JavaScript Command).

use std::process::ExitStatus;

use vt_path::AbsolutePathBuf;

use crate::{error::Error, js_executor::JsExecutor};

/// Execute the `migrate` command by delegating to local or global lined.
///
/// Routes through [`JsExecutor::delegate_migrate`], which escalates to the
/// global CLI when the project's local `lined` is older than this global
/// `lined` (the upgrade scenario). Otherwise it keeps local-first semantics.
pub async fn execute(cwd: AbsolutePathBuf, args: &[String]) -> Result<ExitStatus, Error> {
    let mut executor = JsExecutor::new(None).without_missing_local_cli_warning();
    let mut full_args = vec!["migrate".to_string()];
    full_args.extend(args.iter().cloned());
    executor.delegate_migrate(&cwd, &full_args).await
}
