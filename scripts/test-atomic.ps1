$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:CARGO_HOME = Join-Path $projectRoot '.tools\cargo'
$env:RUSTUP_HOME = Join-Path $projectRoot '.tools\rustup'
$env:CARGO_TARGET_DIR = Join-Path $projectRoot '.tools\target'
$env:TEMP = Join-Path $projectRoot '.tools\tmp'
$env:TMP = $env:TEMP
$env:PATH = (Join-Path $env:CARGO_HOME 'bin') + ';' + $env:PATH
Set-Location $projectRoot
cargo fmt --manifest-path experiments/atomic-store/Cargo.toml
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cargo build --locked --manifest-path experiments/atomic-store/Cargo.toml
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$probeExe = Join-Path $env:CARGO_TARGET_DIR 'debug\keyroam-atomic-probe.exe'
$runRoot = Join-Path $projectRoot ('.test-data\atomic-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))
$results = @()
$old = 'OLD-COMPLETE-SYNTHETIC-SNAPSHOT'
$new = 'NEW-COMPLETE-SYNTHETIC-SNAPSHOT'
foreach ($point in @('before-temp','partial-temp','written','flushed','before-replace','after-replace','after-cleanup','none')) {
  $caseRoot = Join-Path $runRoot $point
  & $probeExe init $caseRoot
  if ($LASTEXITCODE -ne 0) { throw 'initialization failed' }
  & $probeExe commit $caseRoot $point
  $expectedCode = if ($point -eq 'none') { 0 } else { 86 }
  if ($LASTEXITCODE -ne $expectedCode) { throw "Unexpected exit at $point" }
  $current = [IO.File]::ReadAllText((Join-Path $caseRoot 'current'))
  $afterReplace = $point -in @('after-replace','after-cleanup','none')
  $expected = if ($afterReplace) { $new } else { $old }
  if ($current -ne $expected) { throw "Broken current at $point" }
  if ($afterReplace -and [IO.File]::ReadAllText((Join-Path $caseRoot 'backup')) -ne $old) { throw "Broken backup at $point" }
  $results += [pscustomobject]@{ case=$point; result='PASS'; current= $(if ($afterReplace) {'new'} else {'old'}); exit=$expectedCode }
}
foreach ($heldType in @('hold-lock','hold-current')) {
  $caseRoot = Join-Path $runRoot $heldType
  & $probeExe init $caseRoot
  $holder = Start-Process -FilePath $probeExe -ArgumentList @($heldType,$caseRoot) -WindowStyle Hidden -PassThru
  try {
    for ($i=0; $i -lt 40 -and -not (Test-Path -LiteralPath (Join-Path $caseRoot 'held')); $i++) { Start-Sleep -Milliseconds 100 }
    if (-not (Test-Path -LiteralPath (Join-Path $caseRoot 'held'))) { throw 'holder not ready' }
    & $probeExe commit $caseRoot
    if ($LASTEXITCODE -eq 0) { throw 'Concurrent access was accepted' }
  } finally { if (-not $holder.HasExited) { $holder.Kill(); $holder.WaitForExit() } }
  if ([IO.File]::ReadAllText((Join-Path $caseRoot 'current')) -ne $old) { throw 'Failure damaged current' }
  $results += [pscustomobject]@{ case=$heldType; result='PASS'; current='old' }
}
$staleRoot = Join-Path $runRoot 'stale'
& $probeExe init $staleRoot
& $probeExe commit $staleRoot
& $probeExe commit $staleRoot
if ($LASTEXITCODE -eq 0 -or [IO.File]::ReadAllText((Join-Path $staleRoot 'current')) -ne $new) { throw 'Stale update accepted/damaged data' }
$results += [pscustomobject]@{ case='stale'; result='PASS'; current='new' }
& $probeExe commit-again $staleRoot
if ($LASTEXITCODE -ne 0 -or [IO.File]::ReadAllText((Join-Path $staleRoot 'backup')) -ne $new -or [IO.File]::ReadAllText((Join-Path $staleRoot 'current')) -ne 'THIRD-COMPLETE-SYNTHETIC-SNAPSHOT') { throw 'Backup rotation failed' }
$results += [pscustomobject]@{ case='backup-rotation'; result='PASS'; current='third' }
New-Item -ItemType Directory -Force -Path output/risk | Out-Null
$results | ConvertTo-Json | Set-Content -LiteralPath output/risk/atomic-results.json
$results | Format-Table
