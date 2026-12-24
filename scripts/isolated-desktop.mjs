import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Executable-relative storage makes each test use its own vault as well as its own WebView profile.
export async function isolatedDesktop(root, artifact, label, { resident = false } = {}) {
  const folder = path.join(root, '.test-data', `${label}-${Date.now()}-${randomUUID()}`);
  await mkdir(folder, { recursive: true });
  const executable = path.join(folder, 'keyroam.exe');
  await copyFile(path.join(root, artifact), executable);
  // Keep automated test instances strictly isolated from the user's shared local data directory.
  await writeFile(path.join(folder, 'portable.flag'), '');
  // Existing close/exit tests explicitly choose the user-configurable direct-exit policy.
  if (!resident) {
    await mkdir(path.join(folder, 'keyroam-data'), { recursive: true });
    await writeFile(path.join(folder, 'keyroam-data/desktop.preferences'), 'exit');
  }
  return executable;
}
