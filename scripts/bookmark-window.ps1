param([int]$ProcessId, [long]$Handle = 0, [ValidateSet('Read','Close','Minimize','Maximize','LowerAndCover','Cover','Resize')][string]$Action = 'Read', [int]$Width = 0, [int]$Height = 0)
$ErrorActionPreference = 'Stop'
$testRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.test-data')) + '\'
$process = Get-Process -Id $ProcessId
if (!$process.Path.StartsWith($testRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Only isolated KeyRoam test processes may be probed.' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class BookmarkWindow {
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
 [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
 public static IntPtr NextMainWindow(IntPtr after) { return FindWindowEx(IntPtr.Zero, after, null, "KeyRoam"); }
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint process);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int command);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int width, int height, uint flags);
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint command);
}
'@
if (!$Handle) {
  # MainWindowHandle can select the invisible tray helper on a noninteractive desktop.
  $candidate = [IntPtr]::Zero
  do {
    $candidate = [BookmarkWindow]::NextMainWindow($candidate)
    if ($candidate -eq [IntPtr]::Zero) { throw 'Isolated KeyRoam window not found on this desktop.' }
    [uint32]$candidateOwner = 0
    [void][BookmarkWindow]::GetWindowThreadProcessId($candidate, [ref]$candidateOwner)
  } until ($candidateOwner -eq $ProcessId -and [BookmarkWindow]::IsWindowVisible($candidate))
  $Handle = $candidate.ToInt64()
}
[uint32]$owner = 0
[void][BookmarkWindow]::GetWindowThreadProcessId([IntPtr]$Handle, [ref]$owner)
if ($owner -ne $ProcessId) { throw 'Window does not belong to the isolated test process.' }
$rect = New-Object BookmarkWindow+Rect
[void][BookmarkWindow]::GetWindowRect([IntPtr]$Handle, [ref]$rect)
$covered = $false
switch ($Action) {
 'Resize' {
   if ($Width -lt 480 -or $Height -lt 700) { throw 'Layout probes require at least 480x700 physical pixels.' }
   [void][BookmarkWindow]::SetWindowPos([IntPtr]$Handle, [IntPtr]::Zero, 0, 0, $Width, $Height, 22)
 }
 'Close' { [void][BookmarkWindow]::PostMessage([IntPtr]$Handle, 16, [IntPtr]::Zero, [IntPtr]::Zero) }
 'Minimize' { [void][BookmarkWindow]::ShowWindowAsync([IntPtr]$Handle, 6) }
 'Maximize' { [void][BookmarkWindow]::ShowWindowAsync([IntPtr]$Handle, 3) }
 'Cover' {
   Add-Type -AssemblyName System.Windows.Forms
   $cover = New-Object Windows.Forms.Form
   try {
     $cover.StartPosition = 'Manual'
     $cover.Bounds = New-Object Drawing.Rectangle(($rect.Left + 20),($rect.Top + 20),160,160)
     $cover.Show()
     $cover.Activate()
     $cover.BringToFront()
     [Windows.Forms.Application]::DoEvents()
     # Walk downward in the native sibling order from the overlapping ordinary window.
     $below = [BookmarkWindow]::GetWindow($cover.Handle, 2)
     while ($below -ne [IntPtr]::Zero) {
       if ($below -eq [IntPtr]$Handle) { $covered = $true; break }
       $below = [BookmarkWindow]::GetWindow($below, 2)
     }
   } finally { $cover.Dispose() }
 }
 'LowerAndCover' {
   Add-Type -AssemblyName System.Windows.Forms
   $cover = New-Object Windows.Forms.Form
   $cover.Text = 'KeyRoam isolated occlusion test'
   $cover.StartPosition = 'Manual'
   $cover.Bounds = New-Object Drawing.Rectangle(($rect.Left - 30),($rect.Top - 30),160,160)
   $cover.TopMost = $true
   # Reproduce external z-order drift; the app must repair native window order without polling.
   [void][BookmarkWindow]::SetWindowPos([IntPtr]$Handle, [IntPtr](-2), 0, 0, 0, 0, 19)
   $timer = New-Object Windows.Forms.Timer
   $timer.Interval = 700
   $timer.Add_Tick({ $timer.Stop(); $cover.Close() })
   $cover.Add_Shown({ $timer.Start() })
   [void]$cover.ShowDialog()
   $timer.Dispose(); $cover.Dispose()
 }
}
[void][BookmarkWindow]::GetWindowRect([IntPtr]$Handle, [ref]$rect)
[pscustomobject]@{
 Handle = $Handle; Visible = [BookmarkWindow]::IsWindowVisible([IntPtr]$Handle)
 Minimized = [BookmarkWindow]::IsIconic([IntPtr]$Handle); Maximized = [BookmarkWindow]::IsZoomed([IntPtr]$Handle)
 Topmost = (([BookmarkWindow]::GetWindowLongPtr([IntPtr]$Handle, -20).ToInt64() -band 8) -ne 0)
 CoveredByOrdinaryWindow = $covered
 Left = $rect.Left; Top = $rect.Top; Right = $rect.Right; Bottom = $rect.Bottom
} | ConvertTo-Json -Compress
