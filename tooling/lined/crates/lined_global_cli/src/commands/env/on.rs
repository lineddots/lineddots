//! Enable managed mode command.
//!
//! Handles `lined env on` to set shim mode to "managed" - shims always use lined Node.js.

use std::process::ExitStatus;

use super::{EnvScope, config::ShimMode, management_component};
use crate::{error::Error, help};

/// Execute the `lined env on` command.
pub async fn execute(scope: Option<String>) -> Result<ExitStatus, Error> {
    let scope = EnvScope::parse(scope.as_deref())?;
    crate::self_setup::change_mode(scope, ShimMode::Managed).await?;

    let component = management_component(scope);
    lined_shared::output::print_stdout_line(format_args!("\u{2713} {component} set to managed."));
    lined_shared::output::print_stdout_line(format_args!(""));
    lined_shared::output::print_stdout_line(format_args!(
        "Selected commands and shims will now use Lined managed tools."
    ));
    lined_shared::output::print_stdout_line(format_args!(""));
    lined_shared::output::print_stdout_line(format_args!(
        "Run {} to prefer system tools instead.",
        help::accent_command("lined env off")
    ));

    Ok(ExitStatus::default())
}
