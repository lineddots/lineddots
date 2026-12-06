//! Enable system-first mode command.
//!
//! Handles `lined env off` to set shim mode to "system_first" -
//! Tool shims move to the fallback directory so PATH prefers system tools.

use std::process::ExitStatus;

use super::{EnvScope, config::ShimMode, management_component};
use crate::{error::Error, help};

/// Execute the `lined env off` command.
pub async fn execute(scope: Option<String>) -> Result<ExitStatus, Error> {
    let scope = EnvScope::parse(scope.as_deref())?;
    crate::self_setup::change_mode(scope, ShimMode::SystemFirst).await?;

    let component = management_component(scope);
    lined_shared::output::print_stdout_line(format_args!("\u{2713} {component} set to system-first."));
    lined_shared::output::print_stdout_line(format_args!(""));
    lined_shared::output::print_stdout_line(format_args!(
        "Selected commands and shims will now prefer system tools, falling back to managed tools."
    ));
    lined_shared::output::print_stdout_line(format_args!(""));
    lined_shared::output::print_stdout_line(format_args!(
        "Run {} to always use Lined managed tools.",
        help::accent_command("lined env on")
    ));

    Ok(ExitStatus::default())
}
