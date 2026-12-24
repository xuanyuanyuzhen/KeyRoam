import { cp, mkdir, readFile, readdir, writeFile, stat, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

function resolvePython() {
  const candidates = [process.env.PYTHON, 'python', 'python3', 'py'].filter(Boolean);
  for (const cmd of candidates) {
    const probe = spawnSync(cmd, ['--version'], { stdio: 'ignore', windowsHide: true });
    if (probe.status === 0) return cmd;
  }
  throw new Error('Python 3 not found. Install Python 3 or set the PYTHON environment variable.');
}
function resolveMakensis() {
  if (process.env.MAKENSIS) return process.env.MAKENSIS;
  const bundled = path.join(root, '.tools', 'nsis', 'nsis-3.13', 'makensis.exe');
  if (existsSync(bundled)) return bundled;
  const probe = spawnSync('makensis', ['/VERSION'], { stdio: 'ignore', windowsHide: true });
  if (probe.status === 0) return 'makensis';
  throw new Error('makensis (NSIS) not found. Install NSIS or set the MAKENSIS environment variable.');
}
const root = path.resolve(import.meta.dirname, '..');
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const destination = path.join(root, 'release', version);
assert.deepEqual(
  JSON.parse(await readFile(path.join(root, 'apps/extension/dist/manifest.json'), 'utf8')),
  JSON.parse(await readFile(path.join(root, 'apps/extension/public/manifest.json'), 'utf8')),
  'Extension build is stale. Run pnpm build:extension before packaging.',
);
await mkdir(destination, { recursive: true });
const extensionOutput = path.resolve(destination, 'extension');
assertGeneratedPath(extensionOutput);
await rm(extensionOutput, { recursive: true, force: true });
await cp(path.join(root, 'apps/extension/dist'), path.join(destination, 'extension'), { recursive: true });
function assertGeneratedPath(folder) {
  if (folder !== path.join(destination, 'extension')) throw new Error('Refusing to replace anything except the generated extension package');
}
await mkdir(path.join(destination, 'desktop'), { recursive: true });
await cp(path.join(root, '.tools/artifacts/keyroam.exe'), path.join(destination, 'desktop/KeyRoam.exe'));
await writeFile(path.join(destination, 'desktop/portable.flag'), '');
await cp(path.join(root, 'USER-GUIDE.md'), path.join(destination, '使用说明.md'));
const notices = [];
for (const entry of await readdir(path.join(root, 'node_modules/.pnpm'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  if (!/^(libsodium|@tauri-apps\+api)/.test(entry.name)) continue;
  const modules = path.join(root, 'node_modules/.pnpm', entry.name, 'node_modules');
  const walk = async folder => {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const location = path.join(folder, item.name);
      if (item.name.startsWith('@') && item.isDirectory()) await walk(location);
      else if (item.isDirectory()) {
        try { const pkg = JSON.parse(await readFile(path.join(location, 'package.json'))); notices.push({ name: pkg.name, version: pkg.version, license: pkg.license }); } catch { /* Not a package. */ }
      }
    }
  }; await walk(modules);
}
await writeFile(path.join(destination, 'DEPENDENCIES.json'), JSON.stringify({ javascript: notices, rust: 'KeyRoam is licensed under MIT (see LICENSE); third-party notices in KeyRoam-LICENSES.txt.' }, null, 2));
await cp(path.join(root, 'THIRD-PARTY.md'), path.join(destination, 'THIRD-PARTY.md'));
await cp(path.join(root, 'LICENSE'), path.join(destination, 'LICENSE'));
execFileSync(resolvePython(), [path.join(root, 'scripts/licenses.py'), version], { windowsHide: true, stdio: 'inherit' });
await cp(path.join(destination, 'KeyRoam-LICENSES.txt'), path.join(destination, 'desktop/KeyRoam-LICENSES.txt'));
await cp(path.join(destination, 'RUST-DEPENDENCIES.json'), path.join(destination, 'desktop/KeyRoam-DEPENDENCIES.json'));
for (const folder of ['desktop', 'extension']) {
  await cp(path.join(destination, '使用说明.md'), path.join(destination, folder, 'KeyRoam-使用说明.md'));
  await cp(path.join(destination, 'THIRD-PARTY.md'), path.join(destination, folder, 'KeyRoam-THIRD-PARTY.md'));
  await cp(path.join(destination, 'LICENSE'), path.join(destination, folder, 'LICENSE'));
}
const jsNotices = [];
for (const folder of await readdir(path.join(destination, 'LICENSES'))) {
  if (!/^(libsodium|@tauri-apps)/.test(folder)) continue;
  for (const filename of await readdir(path.join(destination, 'LICENSES', folder))) jsNotices.push(`\n===== ${folder}/${filename} =====\n${await readFile(path.join(destination, 'LICENSES', folder, filename), 'utf8')}`);
}
await writeFile(path.join(destination, 'extension/KeyRoam-LICENSES.txt'), jsNotices.join('\n'));
await cp(path.join(destination, 'DEPENDENCIES.json'), path.join(destination, 'extension/KeyRoam-DEPENDENCIES.json'));
execFileSync(resolveMakensis(), ['-V2', '-INPUTCHARSET', 'UTF8', `/DAPP_VERSION=${version}`, path.join(root, 'scripts/installer.nsi')], { windowsHide: true, stdio: 'inherit', cwd: path.join(root, 'scripts'), env: { ...process.env, TEMP: path.join(root, '.tools/tmp'), TMP: path.join(root, '.tools/tmp') } });
for (const name of ['extension', 'desktop']) {
  // Never archive runtime data if the user has already run the preview executable.
  const files = name === 'desktop' ? ['KeyRoam.exe', 'portable.flag', 'LICENSE', 'KeyRoam-使用说明.md', 'KeyRoam-THIRD-PARTY.md', 'KeyRoam-LICENSES.txt', 'KeyRoam-DEPENDENCIES.json'].map(file => path.join(destination, name, file)) : [path.join(destination, name)];
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath ${files.map(quote).join(',')} -DestinationPath ${quote(path.join(destination, `KeyRoam-${name}-${version}.zip`))} -Force`], { windowsHide: true });
}
const hashes = [];
for (const name of ['desktop/KeyRoam.exe', `KeyRoam-extension-${version}.zip`, `KeyRoam-desktop-${version}.zip`, `KeyRoam-setup-${version}.exe`]) { const file = path.join(destination, name); hashes.push({ name, bytes: (await stat(file)).size, sha256: createHash('sha256').update(await readFile(file)).digest('hex') }); }
await writeFile(path.join(destination, 'SHA256.json'), JSON.stringify(hashes, null, 2)); console.log(JSON.stringify(hashes, null, 2));
