import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'output/risk');
await mkdir(output, { recursive: true });
const results = [];
const changeWindow = (handle, mode) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ProbeWindow { [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam); }'; $window = [IntPtr]${handle}; if (${mode} -eq 16) { [ProbeWindow]::PostMessage($window,16,[IntPtr]::Zero,[IntPtr]::Zero) } else { [ProbeWindow]::ShowWindowAsync($window, ${mode}); if (${mode} -eq 9) { [ProbeWindow]::SetForegroundWindow($window) } }`], { windowsHide: true, encoding: 'utf8' });
async function measure(pid) {
  const script = `$allProcesses = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $ids = [Collections.Generic.HashSet[int]]::new(); [void]$ids.Add(${pid}); do { $changed=$false; foreach($item in $allProcesses) { if($ids.Contains([int]$item.ParentProcessId) -and $ids.Add([int]$item.ProcessId)) { $changed=$true } } } while($changed); Get-Process -Id @($ids) -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64,WorkingSet64 | ConvertTo-Json -Compress; exit 0`;
  const processes = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, encoding: 'utf8' }));
  return { privateBytes: processes.reduce((n, p) => n + p.PrivateMemorySize64, 0), workingSetBytes: processes.reduce((n, p) => n + p.WorkingSet64, 0), processes };
}
for (const [variant, executable] of [
  ...(process.argv.includes('--after-only') ? [] : [['before', '.tools/artifacts/keyroam-memory-before.exe']]),
  ['after', '.tools/artifacts/keyroam-risk.exe'],
]) {
  const app = spawn(path.join(root, executable), [], { cwd: root, windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(root, '.test-data', `memory-${variant}-${Date.now()}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=19422' } });
  let browser;
  try {
    for (let i = 0; i < 40; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:19422'); break; } catch { await delay(250); } }
    assert.ok(browser);
    const page = browser.contexts()[0].pages()[0];
    await page.locator('#run').waitFor();
    const handle = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).MainWindowHandle.ToInt64()`], { windowsHide: true, encoding: 'utf8' }).trim();
    assert.ok(Number(handle) > 0);
    changeWindow(handle, 9);
    await delay(10000);
    const visibleIdle = await measure(app.pid);
    await page.getByRole('button', { name: '验证算法和存储' }).click();
    await page.waitForFunction(() => document.querySelector('#result').textContent.startsWith('{'), null, { timeout: 30000 });
    await delay(30000);
    const afterKdf30s = await measure(app.pid);
    changeWindow(handle, 6);
    await delay(20000);
    const minimized = await measure(app.pid);
    const lowMode = variant === 'after' ? await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('memory_mode')) : 'not-implemented';
    if (variant === 'after') assert.equal(lowMode, 'low');
    changeWindow(handle, 9);
    await delay(3000);
    if (variant === 'after') assert.equal(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('memory_mode')), 'normal');
    assert.equal(await page.evaluate(() => window.probe.clockProbe().invalidClock), true);
    const restored = await measure(app.pid);
    const closed = changeWindow(handle, 16).trim();
    for (let i = 0; i < 60 && app.exitCode === null; i++) await delay(200);
    results.push({ variant, visibleIdle, afterKdf30s, minimized, restored, lowMode, closeRequested: closed, exitCode: app.exitCode });
    await writeFile(path.join(output, 'desktop-memory-comparison.json'), JSON.stringify(results, null, 2));
    assert.equal(closed, 'True');
    assert.equal(app.exitCode, 0);
    console.log(`${variant}: visible ${Math.round(visibleIdle.privateBytes / 1048576)} MiB private; minimized ${Math.round(minimized.privateBytes / 1048576)} MiB private / ${Math.round(minimized.workingSetBytes / 1048576)} MiB working set`);
  } finally { if (app.exitCode === null) app.kill(); if (browser) await Promise.race([browser.close().catch(() => {}), delay(3000)]); }
}
