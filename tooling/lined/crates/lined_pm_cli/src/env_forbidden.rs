//! Run-time restriction of package managers by `LINED_ENV_FORBIDDEN`.
//!
//! `LINED_ENV_FORBIDDEN=1` stops Lined from managing Node.js and every
//! package-manager family. Lined then neither downloads nor uses a managed
//! package manager, nor asks the registry which release to use.

use lined_error::Error;
use lined_shared::EnvConfig;

use crate::PackageManagerType;

/// Fail when `LINED_ENV_FORBIDDEN=1` stops Lined from managing package managers.
///
/// # Errors
///
/// Returns [`Error::DisabledByEnvForbidden`] when `LINED_ENV_FORBIDDEN=1`.
pub fn ensure_managed_package_manager_allowed(
    package_manager_type: PackageManagerType,
) -> Result<(), Error> {
    if EnvConfig::get().env_forbidden {
        return Err(Error::DisabledByEnvForbidden {
            tool: package_manager_type.to_string().into(),
        });
    }
    Ok(())
}
