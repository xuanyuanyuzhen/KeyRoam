param([ValidateSet('build','dev','check','test','prepare')][string]$Action = 'build')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:CARGO_HOME = Join-Path $projectRoot '.tools\cargo'
$env:RUSTUP_HOME = Join-Path $projectRoot '.tools\rustup'
$env:CARGO_TARGET_DIR = Join-Path $projectRoot '.tools\target'
$taskTemp = Join-Path $projectRoot '.tools\tmp'
New-Item -ItemType Directory -Force -Path $taskTemp | Out-Null
$env:TEMP = $taskTemp
$env:TMP = $taskTemp
$cargoBin = Join-Path $env:CARGO_HOME 'bin'
if (Test-Path -LiteralPath $cargoBin) { $env:PATH = "$cargoBin;$env:PATH" }
Set-Location (Join-Path $projectRoot 'apps\desktop')
if ($Action -eq 'check') {
    cargo fmt --manifest-path src-tauri/Cargo.toml --check
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    cargo check --locked --manifest-path src-tauri/Cargo.toml
} elseif ($Action -eq 'prepare') {
    cargo fmt --manifest-path src-tauri/Cargo.toml
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    cargo check --manifest-path src-tauri/Cargo.toml
} elseif ($Action -eq 'test') {
    cargo test --locked --manifest-path src-tauri/Cargo.toml
} elseif ($Action -eq 'build') {
    pnpm.cmd exec tauri build --no-bundle '--' --locked
} else {
    pnpm exec tauri dev
}
$buildExit = $LASTEXITCODE
if ($buildExit -eq 0 -and $Action -eq 'build') {
    $artifactDir = Join-Path $projectRoot '.tools\artifacts'
    New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
    Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR 'release\keyroam.exe') -Destination (Join-Path $artifactDir 'keyroam.exe')
}
exit $buildExit
