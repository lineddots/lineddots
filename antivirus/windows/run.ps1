# Lined Guard launcher for Windows.
# Starts the console service without a console window, then opens the app
# window. Use -Stop to close both.
#
#   powershell -ExecutionPolicy Bypass -File run.ps1
#   powershell -ExecutionPolicy Bypass -File run.ps1 -Stop

param([switch]$Stop)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$guard = Join-Path $root 'guard.mjs'
$url = 'http://127.0.0.1:7712'

function Test-Port {
  param([int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect('127.0.0.1', $Port)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

function Get-GuardProcess {
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*guard.mjs*' }
}

if ($Stop) {
  $running = @(Get-GuardProcess)
  if ($running.Count -eq 0) {
    Write-Host 'Lined Guard is not running.'
    exit 0
  }
  foreach ($proc in $running) {
    Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Write-Host 'Lined Guard stopped.'
  exit 0
}

# The package carries its own node.exe. Fall back to a Node.js on PATH so a
# copy without it still runs.
$node = Join-Path $root 'node.exe'
if (-not (Test-Path $node)) { $node = 'node' }

if (-not (Get-Command $node -ErrorAction SilentlyContinue)) {
  Write-Host 'node.exe is missing from this folder. Unzip the Lined Guard package again.'
  Read-Host 'Press Enter to close'
  exit 1
}

if (-not (Test-Port 7712)) {
  Start-Process -FilePath $node `
    -ArgumentList "`"$guard`"" `
    -WorkingDirectory $root `
    -WindowStyle Hidden
}

for ($i = 0; $i -lt 40; $i++) {
  if (Test-Port 7712) { break }
  Start-Sleep -Milliseconds 250
}

if (-not (Test-Port 7712)) {
  Write-Host 'The console did not start. Run this to see the error:'
  Write-Host "  `"$node`" `"$guard`""
  Read-Host 'Press Enter to close'
  exit 1
}

$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

$chrome = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edge) {
  Start-Process -FilePath $edge -ArgumentList "--app=$url", '--window-size=1280,880'
} elseif ($chrome) {
  Start-Process -FilePath $chrome -ArgumentList "--app=$url", '--window-size=1280,880'
} else {
  Start-Process $url
}
