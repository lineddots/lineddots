# Lined CLI Installer for Windows
# https://lineddots.up.railway.app/ps1
#
# Invoked by install.ps1 with an acquired binary, resolved version, and optional preview ref.
# Target resolution and platform downloads belong to the bootstrap.
#
# Environment variables:
#   LINED_HOME - Optional pin for the monolithic layout. If unset, Lined reuses an
#             existing %USERPROFILE%\.lined install. Otherwise, the complete
#             LINED_*_DIR group or Windows Local and Roaming folders select the roots.
#   LINED_BIN_DIR / LINED_DATA_DIR / LINED_CACHE_DIR - Complete group of absolute
#                                             category overrides
#   NPM_CONFIG_REGISTRY - Custom npm registry URL (default: https://registry.npmjs.org)
#   LINED_LOCAL_TGZ - Path to local lined.tgz (for development/testing)
#   LINED_PR_VERSION - PR number or commit SHA to install from the registry bridge
#                   (for temporary testing of unreleased builds, e.g. LINED_PR_VERSION=1569).
#                   When set, overrides LINED_VERSION and installs the clearly-defined
#                   0.0.0-commit.<sha> build through the bridge instead of npm.

param(
    [Parameter(Mandatory = $true)][string]$BinarySource,
    [Parameter(Mandatory = $true)][string]$ResolvedVersion,
    [string]$PreviewRef
)

$ErrorActionPreference = "Stop"

$ViteVersion = if ($env:LINED_VERSION) { $env:LINED_VERSION } else { "latest" }
# After these helper definitions, the selected payload resolves category roots
# through LINED_DUMP_DIRS. Pre-split payloads use the legacy layout.
# Local tarball for development/testing
$LocalTgz = $env:LINED_LOCAL_TGZ
# PR number or commit SHA to install as a test build (registry bridge mode)
$PrVersion = $env:LINED_PR_VERSION
$BridgeRegistry = "https://registry-bridge.lineddots.up.railway.app/"

function Write-Info {
    param([string]$Message)
    Write-Host "info: " -ForegroundColor Blue -NoNewline
    Write-Host $Message
}

function Write-Success {
    param([string]$Message)
    Write-Host "success: " -ForegroundColor Green -NoNewline
    Write-Host $Message
}

function Write-Warn {
    param([string]$Message)
    Write-Host "warn: " -ForegroundColor Yellow -NoNewline
    Write-Host $Message
}

# Exit code when a Windows native binary cannot load required DLLs (STATUS_DLL_NOT_FOUND).
$script:DllNotFoundExitCode = -1073741515

function Test-IsDllNotFoundExitCode {
    param([int]$ExitCode)
    if ($ExitCode -eq $script:DllNotFoundExitCode) {
        return $true
    }
    if ($ExitCode -eq 3221225781) {
        return $true
    }
    if ($ExitCode -lt 0) {
        $hex = '{0:X8}' -f ($ExitCode -band 0xFFFFFFFF)
        return $hex -eq 'C0000135'
    }
    return $false
}

function Get-DllNotFoundInstallMessage {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
    $vcUrl = if ($arch -eq "arm64") {
        "https://aka.ms/vs/17/release/vc_redist.arm64.exe"
    } else {
        "https://aka.ms/vs/17/release/vc_redist.x64.exe"
    }
    return @"
lined.exe could not start (exit code 0xC0000135).
This usually means Microsoft Visual C++ 2015-2022 Redistributable ($arch) is not installed.

Install: $vcUrl
Then re-run: irm https://lineddots.up.railway.app/ps1 | iex
"@
}

# Internal stop signal: halts install without re-printing an error we already wrote.
$script:InstallStopSignal = 'LINED_INSTALL_STOP'

function Test-IsInstallStopException {
    param(
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )
    return $ErrorRecord.Exception.Message -eq $script:InstallStopSignal
}

function Test-ShouldKeepShellOpenAfterFailure {
    # Only `irm ... | iex` typed in an already-open interactive shell should keep the
    # session alive. CI, script files, and `powershell -Command "..."` must exit non-zero.
    if ($env:CI -eq "true") {
        return $false
    }
    if ($PSCommandPath) {
        return $false
    }
    if (-not [Environment]::UserInteractive) {
        return $false
    }
    try {
        $commandLine = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").CommandLine
        if ($commandLine -match '(^|\s)-Command(\s|$)') {
            return $false
        }
    } catch {
        return $false
    }
    return $true
}

function Exit-Installer {
    param([int]$Code = 1)
    $global:LASTEXITCODE = $Code
    if (-not (Test-ShouldKeepShellOpenAfterFailure)) {
        exit $Code
    }
    throw $script:InstallStopSignal
}

function Write-Error-Exit {
    param([string]$Message)
    Write-Host "error: " -ForegroundColor Red -NoNewline
    Write-Host $Message
    Exit-Installer
}

function Test-ReleaseAgeError {
    param([string]$LogPath)
    if (-not (Test-Path $LogPath)) {
        return $false
    }

    $content = Get-Content -Path $LogPath -Raw
    # This wrapper install path is pinned to pnpm via packageManager, so this
    # detection follows pnpm's resolver/reporter output rather than npm/yarn.
    #
    # pnpm's PnpmError prefixes internal codes with ERR_PNPM_, so
    # NO_MATURE_MATCHING_VERSION is normally printed as
    # ERR_PNPM_NO_MATURE_MATCHING_VERSION. npm-resolver emits that code with the
    # "does not meet the minimumReleaseAge constraint" message when
    # publishedBy/minimumReleaseAge rejects a matching version.
    # https://github.com/pnpm/pnpm/blob/16cfde66ec71125d692ea828eba2a5f9b3cc54fc/core/error/src/index.ts#L18-L20
    # https://github.com/pnpm/pnpm/blob/16cfde66ec71125d692ea828eba2a5f9b3cc54fc/resolving/npm-resolver/src/index.ts#L76-L84
    #
    # default-reporter may append guidance mentioning minimumReleaseAgeExclude
    # when the error has an immatureVersion, so that token is also a useful
    # release-age signal. minimum-release-age is pnpm's .npmrc key; npm's
    # min-release-age is intentionally not treated as a pnpm signal here.
    # https://github.com/pnpm/pnpm/blob/16cfde66ec71125d692ea828eba2a5f9b3cc54fc/cli/default-reporter/src/reportError.ts#L163-L164
    # https://github.com/pnpm/pnpm/blob/16cfde66ec71125d692ea828eba2a5f9b3cc54fc/config/reader/src/types.ts#L73-L74
    $hasReleaseAgeText = $content -match "does not meet the minimumReleaseAge constraint" `
        -or $content -match "minimumReleaseAge" `
        -or $content -match "minimumReleaseAgeExclude" `
        -or $content -match "minimum release age" `
        -or $content -match "minimum-release-age"

    # pnpm can also surface ERR_PNPM_NO_MATCHING_VERSION when minimumReleaseAge
    # filters out all candidates. That code is also used for real missing
    # versions, so require age-gate context before prompting for a bypass.
    # https://github.com/pnpm/pnpm/blob/16cfde66ec71125d692ea828eba2a5f9b3cc54fc/deps/inspection/outdated/src/createManifestGetter.ts#L66-L76
    return $content -match "ERR_PNPM_NO_MATURE_MATCHING_VERSION" `
        -or $content -match "NO_MATURE_MATCHING_VERSION" `
        -or (($content -match "ERR_PNPM_NO_MATCHING_VERSION") -and $hasReleaseAgeText) `
        -or $hasReleaseAgeText
}

function Confirm-ReleaseAgeOverride {
    if ($env:CI -eq "true") {
        return $false
    }
    if (-not [Environment]::UserInteractive) {
        return $false
    }

    Write-Host ""
    Write-Warn "Your minimumReleaseAge setting prevented installing lined@$ViteVersion."
    Write-Host "This setting helps protect against newly published compromised packages."
    Write-Host "Proceeding will disable this protection for this Lined install only."
    $response = Read-Host "Do you want to proceed? (y/N)"
    return $response -match "^(?i:y|yes)$"
}

function Write-ReleaseAgeOverride {
    # Append idempotently so a bridge registry line written for PR builds survives.
    $npmrc = Join-Path $VersionDir ".npmrc"
    if ((-not (Test-Path $npmrc)) -or (-not (Select-String -Path $npmrc -Pattern '^minimum-release-age=' -Quiet))) {
        Add-Content -Path $npmrc -Value "minimum-release-age=0"
    }
}

function Test-AbsoluteOverridePath {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $false
    }
    return [System.IO.Path]::IsPathRooted($Path)
}

function Test-VpDirOverrides {
    $values = @(@($env:LINED_BIN_DIR, $env:LINED_DATA_DIR, $env:LINED_CACHE_DIR) |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($values.Count -ne 0 -and $values.Count -ne 3) {
        Write-Error-Exit "Set LINED_BIN_DIR, LINED_DATA_DIR, and LINED_CACHE_DIR together, or leave all three unset."
    }
    if ($values.Count -eq 3) {
        foreach ($name in @("LINED_BIN_DIR", "LINED_DATA_DIR", "LINED_CACHE_DIR")) {
            $value = [Environment]::GetEnvironmentVariable($name)
            if (-not (Test-AbsoluteOverridePath $value)) {
                Write-Error-Exit "$name must be an absolute path."
            }
        }
    }
}

function Get-UserHomeDir {
    if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        return $env:USERPROFILE
    }
    if (-not [string]::IsNullOrWhiteSpace($env:HOME)) {
        return $env:HOME
    }
    return [Environment]::GetFolderPath('UserProfile')
}

# Released setup-lined versions add %USERPROFILE%\.lined\bin to the GitHub
# Actions PATH. They do this after the installer exits. Use the monolithic
# layout until setup-lined declares support for LINED_DUMP_DIRS.
function Enable-SetupVpLegacyCompatibility {
    if ($env:GITHUB_ACTION_REPOSITORY -cne "lineddots/setup-lined") {
        return
    }
    if ($env:LINED_VPDIRS_AWARE -eq "1") {
        return
    }
    if ($env:LINED_HOME -or $env:LINED_BIN_DIR -or $env:LINED_DATA_DIR -or $env:LINED_CACHE_DIR) {
        return
    }

    $userHome = Get-UserHomeDir
    if ([string]::IsNullOrWhiteSpace($userHome)) {
        Write-Error-Exit "Lined could not resolve the user home directory."
    }
    $env:LINED_HOME = Join-Path $userHome ".lined"
}

# Monolithic mapping: every category on one root.
function New-MonolithicLayout {
    param([string]$Root)
    return [pscustomobject]@{
        Kind = "single-root"
        DataDir = $Root
        ShimDir = Join-Path $Root "bin"
        CacheDir = Join-Path $Root "cache"
        ConfigDir = $Root
        StateDir = $Root
    }
}

function Set-LayoutVars {
    $script:InstallDir = $script:Layout.DataDir
    $script:ShimDir = $script:Layout.ShimDir
    $script:CacheDir = $script:Layout.CacheDir
    $script:ConfigDir = $script:Layout.ConfigDir
    $script:StateDir = $script:Layout.StateDir
    $script:NodeManagerBinDisplay = $script:ShimDir -replace [regex]::Escape($env:USERPROFILE), '~'
}

# Pre-split releases resolve all paths from LINED_HOME, which defaults to
# %USERPROFILE%\.lined. Install them in this monolithic root. This keeps
# environment setup, shims, trampolines, and installer paths consistent.
function Use-LegacyLayout {
    $userHome = Get-UserHomeDir
    if ([string]::IsNullOrWhiteSpace($userHome)) {
        Write-Error-Exit "Lined could not resolve the user home directory."
    }

    $root = if (Test-AbsoluteOverridePath $env:LINED_HOME) {
        $env:LINED_HOME
    } else {
        Join-Path $userHome ".lined"
    }
    $script:Layout = New-MonolithicLayout $root
    Set-LayoutVars
}

# Record the resolved layout next to each trampoline.
function Write-ShimPointer {
    param(
        [string]$BinDir,
        [string]$DataDir,
        [string]$CacheDir,
        [string]$LayoutKind,
        [string]$Name = "lined"
    )
    $path = Join-Path $BinDir "$Name.shim"
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $contents = "lined-shim-v1`nlayout=$LayoutKind`ndata=$($DataDir.TrimEnd('\', '/'))`ncache=$($CacheDir.TrimEnd('\', '/'))`n"
    [System.IO.File]::WriteAllText($path, $contents, $utf8)
}

function Get-ShimPointerData {
    param([string]$Path)
    try {
        $contents = [System.IO.File]::ReadAllText($Path).Trim()
    } catch {
        return $null
    }
    if ([string]::IsNullOrWhiteSpace($contents)) {
        return $null
    }
    $lines = $contents -split "`r?`n"
    if ($lines[0] -ne "lined-shim-v1") {
        return $null
    }
    foreach ($line in $lines) {
        if ($line.StartsWith("data=")) {
            return $line.Substring(5)
        }
    }
    return $null
}

function Normalize-InstallDir {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $Path
    }

    try {
        if (Test-Path -LiteralPath $Path -PathType Container) {
            return (Resolve-Path -LiteralPath $Path).ProviderPath.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
        }

        return [System.IO.Path]::GetFullPath($Path).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
    } catch {
        return $Path.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
    }
}

function Test-SafeInstallDirToRemove {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
        return $false
    }

    $normalized = Normalize-InstallDir $Path
    $root = [System.IO.Path]::GetPathRoot($normalized)
    # Do not use $home: PowerShell is case-insensitive and $HOME is read-only on 5.1.
    $userHome = Normalize-InstallDir $env:USERPROFILE
    $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
    $unsafeDirs = @(
        $root
        $userHome
        (Normalize-InstallDir $env:SystemRoot)
        (Normalize-InstallDir $env:ProgramFiles)
        (Normalize-InstallDir $programFilesX86)
    ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }

    return $unsafeDirs -notcontains $normalized
}

function Test-linedInstallDir {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        return $false
    }

    $binDir = Join-Path $Path "bin"
    if (-not (Test-Path -LiteralPath $binDir -PathType Container)) {
        return $false
    }
    if (-not (Test-Path -LiteralPath (Join-Path $Path "current"))) {
        return $false
    }

    return (Test-Path -LiteralPath (Join-Path $binDir "lined.exe")) `
        -or (Test-Path -LiteralPath (Join-Path $binDir "lined.cmd")) `
        -or (Test-Path -LiteralPath (Join-Path $binDir "lined"))
}

function Get-PreviousInstallDir {
    if (-not $env:LINED_HOME) {
        return $null
    }

    $vpCommand = Get-Command lined -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $vpCommand) {
        return $null
    }

    $vpPath = $vpCommand.Path
    if (-not $vpPath) {
        return $null
    }

    $vpFileName = [System.IO.Path]::GetFileName($vpPath)
    if ($vpFileName -notin @("lined", "lined.exe", "lined.cmd")) {
        return $null
    }

    $oldDir = Normalize-InstallDir (Split-Path -Parent (Split-Path -Parent $vpPath))
    $newDir = Normalize-InstallDir $InstallDir
    if ($oldDir -eq $newDir) {
        return $null
    }
    if (-not (Test-SafeInstallDirToRemove $oldDir)) {
        return $null
    }
    if (-not (Test-linedInstallDir $oldDir)) {
        return $null
    }

    return $oldDir
}

function Test-NestedInstallDir {
    param(
        [string]$OldDir,
        [string]$NewDir
    )
    if ([string]::IsNullOrWhiteSpace($OldDir) -or [string]::IsNullOrWhiteSpace($NewDir)) {
        return $false
    }

    $oldDir = Normalize-InstallDir $OldDir
    $newDir = Normalize-InstallDir $NewDir
    if ([string]::IsNullOrWhiteSpace($oldDir) -or [string]::IsNullOrWhiteSpace($newDir) -or $oldDir -eq $newDir) {
        return $false
    }

    # Normalize-InstallDir already trimmed trailing separators
    $oldPrefix = $oldDir + [System.IO.Path]::DirectorySeparatorChar
    $newPrefix = $newDir + [System.IO.Path]::DirectorySeparatorChar
    return $oldPrefix.StartsWith($newPrefix, [System.StringComparison]::OrdinalIgnoreCase) `
        -or $newPrefix.StartsWith($oldPrefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Prompt-RemovePreviousInstallDir {
    param([string]$PreviousInstallDir)
    if (-not $PreviousInstallDir) {
        return
    }
    if ($env:CI -eq "true") {
        return
    }
    if (-not [Environment]::UserInteractive) {
        return
    }

    Write-Host ""
    Write-Warn "Found a previous Lined install at $PreviousInstallDir."
    Write-Host "The new LINED_HOME is $InstallDir."
    $response = Read-Host "Remove the previous install directory? (y/N)"
    if ($response -match "^(?i:y|yes)$") {
        $vpBin = Join-Path $PreviousInstallDir "current\bin\lined.exe"
        if (-not (Test-Path -LiteralPath $vpBin)) {
            Write-Warn "Could not remove previous Lined install at ${PreviousInstallDir}: lined binary not found."
            return
        }

        $previousVpHome = $env:LINED_HOME
        try {
            $env:LINED_HOME = $PreviousInstallDir
            $output = & $vpBin implode --yes 2>&1
            $exitCode = $LASTEXITCODE
        } catch {
            $output = $_
            $exitCode = 1
        } finally {
            $env:LINED_HOME = $previousVpHome
        }

        if ($exitCode -eq 0) {
            Write-Success "Removed previous Lined install at $PreviousInstallDir."
        } else {
            Write-Warn "Could not remove previous Lined install at ${PreviousInstallDir}: $output"
        }
    }
}

function Write-InstallFailure {
    param(
        [string]$LogPath,
        [int]$ExitCode = 0
    )

    if (Test-IsDllNotFoundExitCode $ExitCode) {
        $message = Get-DllNotFoundInstallMessage
        if ($env:CI -eq "true") {
            Write-Host "error: " -ForegroundColor Red -NoNewline
            Write-Host $message
            Exit-Installer
        }
        Write-Error-Exit $message
    }

    if ($env:CI -eq "true") {
        Write-Host "error: " -ForegroundColor Red -NoNewline
        Write-Host "Failed to install dependencies. Log output:"
        Get-Content -Path $LogPath | ForEach-Object { Write-Host $_ }
        Exit-Installer
    } else {
        Write-Error-Exit "Failed to install dependencies. See log for details: $LogPath"
    }
}

function Write-ReleaseAgeFailure {
    param([string]$LogPath)
    if ($env:CI -eq "true") {
        Write-Host "error: " -ForegroundColor Red -NoNewline
        Write-Host "Install blocked by your minimumReleaseAge setting. Log output:"
        Get-Content -Path $LogPath | ForEach-Object { Write-Host $_ }
    } else {
        Write-Error-Exit "Install blocked by your minimumReleaseAge setting. Wait until the package is old enough or adjust your package manager configuration explicitly. See log for details: $LogPath"
    }
}

function Cleanup-OldVersions {
    param([string]$InstallDir)

    $maxVersions = 3
    # Only cleanup semver format directories (0.1.0, 1.2.3-beta.1, etc.)
    # This excludes 'current' symlink and non-semver directories like 'local-dev'
    $semverPattern = '^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$'
    $versions = @(Get-ChildItem -Path $InstallDir -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match $semverPattern })

    if ($versions.Count -le $maxVersions) {
        return
    }

    # Sort by creation time (oldest first) and select excess
    $toDelete = $versions |
        Sort-Object CreationTime |
        Select-Object -First ($versions.Count - $maxVersions)

    foreach ($old in $toDelete) {
        # Remove silently
        Remove-Item -Path $old.FullName -Recurse -Force
    }
}

function Remove-CurrentLink {
    param([string]$Path)

    try {
        $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    } catch [System.Management.Automation.ItemNotFoundException] {
        return
    }

    $isReparsePoint = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0

    try {
        if ($isReparsePoint) {
            if ($item.PSIsContainer) {
                [System.IO.Directory]::Delete($item.FullName)
            } else {
                [System.IO.File]::Delete($item.FullName)
            }
            return
        }

        Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
    } catch {
        Write-Error-Exit "Failed to remove existing current link at ${Path}: $_"
    }
}

# Configure user PATH for the resolved shim directory
# Returns: "true" = added, "already" = already configured
function Configure-UserPath {
    $binPath = $ShimDir
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")

    if ($userPath -like "*$binPath*") {
        return "already"
    }

    $newPath = "$binPath;$userPath"
    try {
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        $env:Path = "$binPath;$env:Path"
        return "true"
    } catch {
        Write-Warn "Could not update user PATH automatically."
        return "failed"
    }
}

function Get-NushellVendorAutoloadDir {
    $nushellCommand = Get-Command nu -ErrorAction SilentlyContinue
    if ($null -eq $nushellCommand) {
        return $null
    }

    try {
        $dirsOutput = & $nushellCommand.Source -c '$nu.vendor-autoload-dirs | reverse | each {|dir| $dir } | str join (char nl)' 2>$null
    } catch {
        return $null
    }

    foreach ($dir in ($dirsOutput -split "\r?\n")) {
        if (-not [string]::IsNullOrWhiteSpace($dir)) {
            return $dir
        }
    }

    return $null
}

function Configure-Nushell {
    $autoloadDir = Get-NushellVendorAutoloadDir
    if ($null -eq $autoloadDir) {
        if ($null -eq (Get-Command nu -ErrorAction SilentlyContinue)) {
            return [pscustomobject]@{
                Status = "skipped"
                Message = "skipped (not installed)"
            }
        }

        return [pscustomobject]@{
            Status = "failed"
            Message = "failed (could not determine vendor autoload dir)"
        }
    }

    $autoloadFile = Join-Path $autoloadDir "lined.nu"
    $nuEnvRef= (Join-Path $ConfigDir "env.nu") -replace [regex]::Escape($env:USERPROFILE), '~'
    $content = "# Lined bin (https://lineddots.up.railway.app)`n" + ("source '"+ $nuEnvRef +"'") + "`n"

    try {
        New-Item -ItemType Directory -Force -Path $autoloadDir | Out-Null
        if (Test-Path $autoloadFile) {
            $existing = Get-Content -Path $autoloadFile -Raw
            if ($existing -eq $content) {
                return [pscustomobject]@{
                    Status = "already"
                    Message = "already configured $autoloadFile"
                }
            }
        }

        [System.IO.File]::WriteAllText($autoloadFile, $content)
        return [pscustomobject]@{
            Status = "true"
            Message = "updated $autoloadFile"
        }
    } catch {
        Write-Warn "Could not configure Nushell automatically."
        return [pscustomobject]@{
            Status = "failed"
            Message = "failed $autoloadFile"
        }
    }
}

# Run lined env setup --refresh, showing output only on failure
function Refresh-Shims {
    param([string]$BinDir)
    $setupOutput = & "$BinDir\lined.exe" env setup --refresh 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "Failed to refresh shims:"
        Write-Host "$setupOutput"
    }
}

# Return true only if this Lined install owns the existing Node executable.
# $ShimDir can be shared. The existence of node.exe does not permit replacement.
function Test-linedNodeShim {
    $nodePath = Join-Path $ShimDir "node.exe"
    $pointerPath = Join-Path $ShimDir "node.shim"
    $hasNode = Test-Path -LiteralPath $nodePath -PathType Leaf
    $hasPointer = Test-Path -LiteralPath $pointerPath -PathType Leaf
    if (-not $hasNode -or -not $hasPointer) {
        return $false
    }

    $pointer = Get-ShimPointerData $pointerPath
    if ([string]::IsNullOrWhiteSpace($pointer)) {
        return $false
    }

    return (Normalize-InstallDir $pointer) -eq (Normalize-InstallDir $InstallDir)
}

# Setup Lined environment shims
# Returns: "true" = enabled, "false" = not enabled, "already" = already configured
function Setup-NodeManager {
    param([string]$BinDir)

    $binPath = $ShimDir

    # Explicit override via environment variable
    if ($env:LINED_NODE_MANAGER -eq "yes") {
        Refresh-Shims -BinDir $BinDir
        return "true"
    } elseif ($env:LINED_NODE_MANAGER -eq "no") {
        return "false"
    }

    # A foreign Node executable in a custom bin directory prevents automatic
    # enablement. The explicit setting or interactive prompt can permit
    # replacement.
    $foreignNodeInBin = $false
    if (Test-Path -LiteralPath (Join-Path $binPath "node.exe")) {
        if (Test-linedNodeShim) {
            Refresh-Shims -BinDir $BinDir
            return "already"
        }
        $foreignNodeInBin = $true
    }

    # Auto-enable on CI or devcontainer environments
    # CI: standard CI environment variable (GitHub Actions, Travis, CircleCI, etc.)
    # CODESPACES: set by GitHub Codespaces (https://docs.github.com/en/codespaces)
    # REMOTE_CONTAINERS: set by VS Code Dev Containers extension
    # DEVPOD: set by DevPod (https://devpod.sh)
    $isAutomaticEnvironment = $env:CI -or $env:CODESPACES -or $env:REMOTE_CONTAINERS -or $env:DEVPOD
    if (-not $foreignNodeInBin -and $isAutomaticEnvironment) {
        Refresh-Shims -BinDir $BinDir
        return "true"
    }

    # Check if node is available on the system
    $nodeAvailable = $null -ne (Get-Command node -ErrorAction SilentlyContinue)

    # Auto-enable if no node available on system
    if (-not $nodeAvailable -and -not $foreignNodeInBin) {
        Refresh-Shims -BinDir $BinDir
        return "true"
    }

    # Prompt user in interactive mode
    # CI requires unattended setup. Some hosted PowerShell runners report an
    # interactive host process, so do not use that report in CI.
    $isInteractive = [Environment]::UserInteractive -and -not $env:CI
    if ($isInteractive) {
        Write-Host ""
        Write-Host "Would you like Lined to manage your Node.js and package-manager versions?"
        Write-Host "Lined adds ``node``, ``npm``, ``npx``, ``pnpm``, ``pnpx``, ``yarn``, ``yarnpkg``, ``bun``, and ``bunx`` shims to $NodeManagerBinDisplay."
        Write-Host "It selects the required version automatically."
        Write-Host "Opt out anytime with ``lined env off``."
        $response = Read-Host "Press Enter to accept (Y/n)"

        if ($response -eq '' -or $response -eq 'y' -or $response -eq 'Y') {
            Refresh-Shims -BinDir $BinDir
            return "true"
        }
    }

    return "false"
}

function Main {
    Write-Host ""
    Write-Host "Setting up " -NoNewline
    Write-Host "LINED" -ForegroundColor Blue -NoNewline
    Write-Host "..."

    if ($PrVersion -and $LocalTgz) {
        Write-Error-Exit "LINED_PR_VERSION and LINED_LOCAL_TGZ cannot be used together"
    }

    Test-VpDirOverrides
    Enable-SetupVpLegacyCompatibility
    $ViteVersion = $ResolvedVersion
    $PrVersion = $PreviewRef
    if (-not (Test-Path -LiteralPath $BinarySource -PathType Leaf)) {
        Write-Error-Exit "Run install.ps1 to resolve and download the installer payload."
    }
    if ($PrVersion) {
        $PrCommitVersion = $ResolvedVersion
        $ViteVersion = "pkg-pr-new-$PrVersion"
    }
    $binaryName = "lined.exe"
    if (Apply-DirsFromVp $BinarySource) {
        Set-LayoutVars
    } else {
        Use-LegacyLayout
        Write-Info "lined $ViteVersion does not support the split directory layout. Lined will install it in $InstallDir."
    }

    # Run layout migration checks after the payload resolves the category roots.
    # A pre-split payload selects the legacy layout first.
    $previousInstallDir = Get-PreviousInstallDir
    if ($previousInstallDir -and (Test-NestedInstallDir -OldDir $previousInstallDir -NewDir $InstallDir)) {
        Write-Error-Exit "The previous Lined install at $previousInstallDir overlaps with LINED_HOME $InstallDir. Set LINED_HOME to a directory that does not overlap. Alternatively, remove the previous install."
    }

    # Set up version-specific directories
    $VersionDir = "$InstallDir\$ViteVersion"
    $BinDir = "$VersionDir\bin"
    $CurrentLink = "$InstallDir\current"

    # Create bin directory
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

    if ($LocalTgz) {
        Write-Info "Lined uses the local tarball: $LocalTgz"
    }
    Copy-Item -LiteralPath $BinarySource -Destination (Join-Path $BinDir $binaryName) -Force
    $shimSource = Join-Path (Split-Path $BinarySource) "lined-shim.exe"
    if (Test-Path -LiteralPath $shimSource) {
        Copy-Item -LiteralPath $shimSource -Destination (Join-Path $BinDir "lined-shim.exe") -Force
    }

    # Remove Zone.Identifier (Mark of the Web) from downloaded binaries so
    # Windows SmartScreen / Defender won't block execution.
    Get-ChildItem -Path $BinDir -Filter "*.exe" | Unblock-File

    # Generate wrapper package.json that declares lined as a dependency.
    # pnpm will install lined and all transitive deps via `lined install`.
    # The packageManager field pins pnpm to a known-good version.
    # In PR mode, pin lined to the bridge's clearly-defined commit version and
    # resolve it (plus its platform binaries and transitive deps) through the
    # bridge registry written to .npmrc below. The bridge rewrites a preview
    # tarball's transitive deps to versions, not self-contained URLs, so a full
    # install must go through the registry rather than the bare download URL.
    $linedSpec = if ($PrVersion) { $PrCommitVersion } else { $ViteVersion }
    if ($PrVersion) {
        # Bridge registry; drop any stale wrapper lockfile (see install.sh for why):
        # the reused pkg-pr-new-<ref> dir must re-resolve a lockfile matching the
        # spec we just wrote, not fail under CI's frozen-lockfile default.
        Set-Content -Path (Join-Path $VersionDir ".npmrc") -Value "registry=$BridgeRegistry"
        Remove-Item -Path (Join-Path $VersionDir "pnpm-lock.yaml") -ErrorAction SilentlyContinue
    }
    $wrapperJson = @{
        name = "lined-global"
        version = $ViteVersion
        private = $true
        packageManager = "pnpm@10.34.9"
        dependencies = @{
            "lined" = $linedSpec
        }
    } | ConvertTo-Json -Depth 10
    Set-Content -Path (Join-Path $VersionDir "package.json") -Value $wrapperJson

    # Install production dependencies (skip if LINED_SKIP_DEPS_INSTALL is set,
    # e.g. during local dev where install-global-cli.ts handles deps separately)
    if (-not $env:LINED_SKIP_DEPS_INSTALL) {
        $installLog = Join-Path $VersionDir "install.log"
        Push-Location $VersionDir
        try {
            # Use cmd /c so CI=true is scoped to the child process only,
            # avoiding leaking it into the user's shell session.
            # Do not pass --silent to the inner install: pnpm suppresses the
            # release-age error body in silent mode, which would leave
            # install.log empty and make the release-age gate impossible to
            # detect. Output is already captured to install.log here.
            $output = cmd /c "set CI=true && `"$BinDir\lined.exe`" install" 2>&1
            $installExitCode = $LASTEXITCODE
            $output | Out-File $installLog
            if ($installExitCode -ne 0) {
                if (Test-ReleaseAgeError $installLog) {
                    if (Confirm-ReleaseAgeOverride) {
                        # Write the override only after explicit consent, then retry once.
                        Write-ReleaseAgeOverride
                        $retryOutput = cmd /c "set CI=true && `"$BinDir\lined.exe`" install" 2>&1
                        $retryExitCode = $LASTEXITCODE
                        $retryOutput | Out-File $installLog
                        if ($retryExitCode -ne 0) {
                            Write-InstallFailure -LogPath $installLog -ExitCode $retryExitCode
                        }
                    } else {
                        Write-ReleaseAgeFailure $installLog
                        Exit-Installer
                    }
                } else {
                    Write-InstallFailure -LogPath $installLog -ExitCode $installExitCode
                }
            }
        } finally {
            Pop-Location
        }
    }

    # Create/update current junction (symlink)
    Remove-CurrentLink $CurrentLink
    # Create new junction pointing to the version directory
    cmd /c mklink /J "$CurrentLink" "$VersionDir" | Out-Null

    # Create user bin directory and lined wrapper (always done)
    New-Item -ItemType Directory -Force -Path $ShimDir | Out-Null
    $trampolineSrc = "$VersionDir\bin\lined-shim.exe"
    if (Test-Path $trampolineSrc) {
        # New versions: use trampoline exe to avoid "Terminate batch job (Y/N)?" on Ctrl+C
        Copy-Item -Path $trampolineSrc -Destination (Join-Path $ShimDir "lined.exe") -Force
        Write-ShimPointer -BinDir $ShimDir -DataDir $InstallDir -CacheDir $CacheDir -LayoutKind $Layout.Kind -Name "lined"
        # Remove legacy .cmd and shell script wrappers from previous versions
        foreach ($legacy in @((Join-Path $ShimDir "lined.cmd"), (Join-Path $ShimDir "lined"))) {
            if (Test-Path $legacy) {
                Remove-Item -Path $legacy -Force -ErrorAction SilentlyContinue
            }
        }
    } else {
        # Pre-trampoline versions: fall back to legacy .cmd and shell script wrappers.
        # Remove any stale trampoline .exe shims left by a newer install — .exe wins
        # over .cmd on Windows PATH, so leftover trampolines would bypass the wrappers.
        foreach ($stale in @("lined.exe", "node.exe", "npm.exe", "npx.exe", "corepack.exe", "linedx.exe", "linedr.exe")) {
            $stalePath = Join-Path $ShimDir $stale
            if (Test-Path $stalePath) {
                Remove-Item -Path $stalePath -Force -ErrorAction SilentlyContinue
            }
        }
        # Pin LINED_HOME to the data root. In a split install, $ShimDir is not
        # `$InstallDir\bin`. Thus, `%~dp0..` would not find `<data>\current`.
        $wrapperContent = @"
@echo off
set LINED_HOME=$InstallDir
"%LINED_HOME%\current\bin\lined.exe" %*
exit /b %ERRORLEVEL%
"@
        Set-Content -Path (Join-Path $ShimDir "lined.cmd") -Value $wrapperContent -NoNewline

        # Also create shell script wrapper for Git Bash/MSYS
        $installDirUnix = $InstallDir -replace '\\', '/'
        $shContent = @"
#!/bin/sh
LINED_HOME="$installDirUnix"
export LINED_HOME
exec "`$LINED_HOME/current/bin/lined.exe" "`$@"
"@
        Set-Content -Path (Join-Path $ShimDir "lined") -Value $shContent -NoNewline
    }

    # Cleanup old versions
    Cleanup-OldVersions -InstallDir $InstallDir

    # Create env files under the resolved config dir (matches install.sh).
    # Use current\bin\lined.exe directly instead of the trampoline so a Windows
    # refresh cannot overwrite the running wrapper.
    $vpBin = Join-Path $InstallDir "current\bin\lined.exe"
    if (Test-Path -LiteralPath $vpBin) {
        & $vpBin env setup --env-only | Out-Null
    }

    # Setup Node.js version manager (shims) - separate component
    $nodeManagerResult = Setup-NodeManager -BinDir $BinDir
    if ($nodeManagerResult -eq "true") {
        $previousErrorActionPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = "Continue"
            & $vpBin env on *> $null
            $preferenceExitCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $previousErrorActionPreference
        }
        if ($preferenceExitCode -ne 0) {
            Write-Warn "Failed to record environment management preference."
        }
        $global:LASTEXITCODE = 0
    }

    Prompt-RemovePreviousInstallDir -PreviousInstallDir $previousInstallDir

    # Configure shell access after the install is otherwise complete.
    $pathResult = Configure-UserPath
    $nushellResult = Configure-Nushell

    # Use ~ when an install location is under USERPROFILE. Otherwise, show the
    # full path.
    $displayDataDir = $InstallDir -replace [regex]::Escape($env:USERPROFILE), '~'
    $displayBinDir = $ShimDir -replace [regex]::Escape($env:USERPROFILE), '~'
    $displayConfigDir = $ConfigDir -replace [regex]::Escape($env:USERPROFILE), '~'

    # ANSI color codes for consistent output
    $e = [char]27
    $GREEN = "$e[32m"
    $YELLOW = "$e[33m"
    $BRIGHT_BLUE = "$e[94m"
    $BOLD = "$e[1m"
    $DIM = "$e[2m"
    $BOLD_BRIGHT_BLUE = "$e[1;94m"
    $NC = "$e[0m"
    $CHECKMARK = [char]0x2714

    # Print success message
    Write-Host ""
    Write-Host "${GREEN}${CHECKMARK}${NC} ${BOLD_BRIGHT_BLUE}LINED${NC} successfully installed!"
    Write-Host ""
    Write-Host "  The Unified Toolchain for the Web."
    Write-Host ""
    Write-Host "  ${BOLD}Get started:${NC}"
    Write-Host "    ${BRIGHT_BLUE}lined create${NC}       Create a new project"
    Write-Host "    ${BRIGHT_BLUE}lined env${NC}          Manage Node.js and package managers"
    Write-Host "    ${BRIGHT_BLUE}lined install${NC}      Install dependencies"
    Write-Host "    ${BRIGHT_BLUE}lined migrate${NC}      Migrate to Lined"

    # Show Node.js manager status
    if ($nodeManagerResult -eq "true" -or $nodeManagerResult -eq "already") {
        Write-Host ""
        Write-Host "  Lined is now managing Node.js and package managers via ${BRIGHT_BLUE}lined env${NC}."
        Write-Host "  Run ${BRIGHT_BLUE}lined env doctor${NC} to verify your setup, or ${BRIGHT_BLUE}lined env off${NC} to opt out."
    }

    Write-Host ""
    Write-Host "  Run ${BRIGHT_BLUE}lined help${NC} to see available commands."

    Write-Host ""
    Write-Host "  ${BOLD}Install locations:${NC}"
    Write-Host "    Data directory: $displayDataDir"
    Write-Host "    Bin directory:  $displayBinDir"

    Write-Host ""
    Write-Host "  Shell configuration:"
    switch ($pathResult) {
        "true" { Write-Host "    - Windows PATH: updated" }
        "already" { Write-Host "    - Windows PATH: already configured" }
        "failed" { Write-Host "    - Windows PATH: failed" }
        default { Write-Host "    - Windows PATH: skipped" }
    }
    if ($nushellResult.Status -ne "skipped") {
      Write-Host "    - Nushell: $($nushellResult.Message)"
    }

    # Show note if PATH or Nushell was updated
    if ($pathResult -eq "true" -or $nushellResult.Status -eq "true") {
        Write-Host ""
        Write-Host "  Note: Restart your terminal and IDE for changes to take effect."
    }

    # Show manual PATH/Nushell instructions if anything still needs manual setup
    if ($pathResult -eq "failed" -or $nushellResult.Status -eq "failed") {
        Write-Host ""
        Write-Host "  ${YELLOW}note${NC}: Some shells still need manual setup."
        Write-Host ""
        if ($pathResult -eq "failed") {
            Write-Host "  To use lined in Powershell/cmd, manually add it to your PATH:"
            Write-Host ""
            Write-Host "    [Environment]::SetEnvironmentVariable('Path', '$ShimDir;' + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')"
            Write-Host ""
        }
        if ($nushellResult.Status -eq "failed") {
            Write-Host "  To use lined in Nushell, create a lined.nu file in your preferred vendor autoload directory with:"
            Write-Host ""
            Write-Host "    source '$displayConfigDir\env.nu'"
            Write-Host ""
        }
        Write-Host "  Or run lined directly:"
        Write-Host ""
        Write-Host "    & `"$(Join-Path $ShimDir 'lined.exe')`""
    }

    Write-Host ""
}

function Apply-DirsFromVp {
    param([string]$VpBinary)
    $previous = $env:LINED_DUMP_DIRS
    $env:LINED_DUMP_DIRS = "1"
    try {
        $out = & $VpBinary 2>$null
    } finally {
        if ($null -eq $previous) {
            Remove-Item Env:LINED_DUMP_DIRS -ErrorAction SilentlyContinue
        } else {
            $env:LINED_DUMP_DIRS = $previous
        }
    }
    $map = @{}
    foreach ($line in @($out)) {
        $text = "$line"
        $sep = $text.IndexOf("`t")
        if ($sep -lt 1) {
            continue
        }
        $map[$text.Substring(0, $sep)] = $text.Substring($sep + 1)
    }
    if (-not $map['data'] -or -not $map['bin'] -or -not $map['cache'] -or -not $map['config'] -or -not $map['state']) {
        return $false
    }
    $layoutKind = $map['layout']
    if ($layoutKind -ne 'single-root' -and $layoutKind -ne 'split') {
        $isSingleRoot = (Normalize-InstallDir $map['bin']) -eq (Normalize-InstallDir (Join-Path $map['data'] 'bin')) `
            -and (Normalize-InstallDir $map['cache']) -eq (Normalize-InstallDir (Join-Path $map['data'] 'cache')) `
            -and (Normalize-InstallDir $map['config']) -eq (Normalize-InstallDir $map['data']) `
            -and (Normalize-InstallDir $map['state']) -eq (Normalize-InstallDir $map['data'])
        $layoutKind = if ($isSingleRoot) { 'single-root' } else { 'split' }
    }
    $script:Layout = [pscustomobject]@{
        Kind = $layoutKind
        DataDir = $map['data']
        ShimDir = $map['bin']
        CacheDir = $map['cache']
        ConfigDir = $map['config']
        StateDir = $map['state']
    }
    return $true
}

try {
    Main
} catch {
    if (Test-IsInstallStopException $_) {
        if (Test-ShouldKeepShellOpenAfterFailure) {
            return
        }
        exit $global:LASTEXITCODE
    }
    throw
}
