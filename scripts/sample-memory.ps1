param([int]$RootPid, [string]$OutputFile, [string]$StageFile, [string]$StopFile)
$ErrorActionPreference = 'Stop'
'utc,stage,privateBytes,workingSetBytes,processCount,nativePrivateBytes,rendererPrivateBytes,gpuPrivateBytes' | Set-Content -LiteralPath $OutputFile
$lastTreeRefresh = [DateTime]::MinValue
while (-not (Test-Path -LiteralPath $StopFile)) {
  if (([DateTime]::UtcNow - $lastTreeRefresh).TotalSeconds -ge 1) {
    $allProcesses = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine
    $taskPids = [Collections.Generic.HashSet[int]]::new()
    [void]$taskPids.Add($RootPid)
    do {
      $changed = $false
      foreach ($proc in $allProcesses) {
        if ($taskPids.Contains([int]$proc.ParentProcessId) -and $taskPids.Add([int]$proc.ProcessId)) { $changed = $true }
      }
    } while ($changed)
    $renderPids = @($allProcesses | Where-Object { $taskPids.Contains([int]$_.ProcessId) -and $_.CommandLine -match '--type=renderer' } | ForEach-Object { [int]$_.ProcessId })
    $gpuPids = @($allProcesses | Where-Object { $taskPids.Contains([int]$_.ProcessId) -and $_.CommandLine -match '--type=gpu-process' } | ForEach-Object { [int]$_.ProcessId })
    $lastTreeRefresh = [DateTime]::UtcNow
  }
  $processes = Get-Process -Id @($taskPids) -ErrorAction SilentlyContinue
  $privateBytes = ($processes | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
  $workingSet = ($processes | Measure-Object -Property WorkingSet64 -Sum).Sum
  $stage = if (Test-Path -LiteralPath $StageFile) { (Get-Content -LiteralPath $StageFile -Raw).Trim() } else { 'starting' }
  $nativeBytes = ($processes | Where-Object Id -eq $RootPid | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
  $renderBytes = ($processes | Where-Object { $_.Id -in $renderPids } | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
  $gpuBytes = ($processes | Where-Object { $_.Id -in $gpuPids } | Measure-Object -Property PrivateMemorySize64 -Sum).Sum
  ('{0},{1},{2},{3},{4},{5},{6},{7}' -f [DateTime]::UtcNow.ToString('o'),$stage,$privateBytes,$workingSet,@($processes).Count,$nativeBytes,$renderBytes,$gpuBytes) | Add-Content -LiteralPath $OutputFile
  Start-Sleep -Milliseconds 50
}
