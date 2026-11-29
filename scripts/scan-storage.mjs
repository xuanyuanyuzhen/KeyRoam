import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Buffer } from 'node:buffer';
const root = path.resolve(import.meta.dirname, '..');
const markers = [' synthetic secret ', 'captured-secret', 'navigation-secret', 'KR_SYNTHETIC_PASSWORD_0999_NEVER_REAL', 'changed synthetic secret', 'test-only long master password', 'chrome test master password'];
const files = [];
async function visit(directory, scoped = false) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, item.name);
    const selected = scoped || (item.isDirectory() && ((directory.endsWith('IndexedDB') && item.name.startsWith('chrome-extension_')) || (directory.endsWith('keyroam-data') && item.name === 'vault')));
    if (item.isDirectory()) await visit(full, selected);
    else if (selected) files.push(full);
  }
}
await visit(path.join(root, '.test-data'));
const matches = [];
for (const file of files) {
  let bytes; try { bytes = await readFile(file); } catch { continue; }
  for (const marker of markers) if (bytes.includes(Buffer.from(marker)) || bytes.includes(Buffer.from(marker, 'utf16le'))) matches.push({ file, marker });
}
const result = { scannedFiles: files.length, scope: 'Task-owned extension IndexedDB and desktop keyroam-data/vault only; excludes browser website cache, test fixture sources, screenshots and personal profiles', markers: markers.length, matches, files };
await mkdir(path.join(root, 'output/integration'), { recursive: true }); await writeFile(path.join(root, 'output/integration/storage-scan.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ scannedFiles: files.length, matches }, null, 2)); if (matches.length) process.exitCode = 1;
