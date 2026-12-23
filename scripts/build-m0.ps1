$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$previousTarget = $env:CARGO_TARGET_DIR
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
Push-Location $root
try {
    if (-not $env:CARGO_TARGET_DIR) {
        $env:CARGO_TARGET_DIR = Join-Path $env:LOCALAPPDATA "Zhixing-build\target"
    }
    # Unit separator keeps each path intact, even with spaces and non-ASCII text.
    $flags = @("--remap-path-prefix=$env:USERPROFILE=/build", "--remap-path-prefix=$root=/src")
    if ($env:CARGO_HOME) { $flags += "--remap-path-prefix=$env:CARGO_HOME=/cargo" }
    if ($previousFlags) { $flags = @($previousFlags) + $flags }
    elseif ($env:RUSTFLAGS) { $flags = @($env:RUSTFLAGS -split '\s+') + $flags }
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]31
    Write-Host "Building Zhixing for Windows x64..."
    npm.cmd run tauri -- build --bundles nsis -- --locked
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed ($LASTEXITCODE)" }
} finally {
    $env:CARGO_TARGET_DIR = $previousTarget
    $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
    Pop-Location
}
