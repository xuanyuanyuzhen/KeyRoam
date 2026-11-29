import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Guards the shipped authority boundary; not a substitute for real host tests.
describe('minimal shell privileges', () => {
  it('ships no always-on website access or external management interface', () => {
    const manifest = JSON.parse(readFileSync('apps/extension/public/manifest.json', 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.content_scripts ?? []).toEqual([]);
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.permissions).not.toContain('nativeMessaging');
    expect(manifest.content_security_policy.extension_pages).not.toContain("'unsafe-eval'");
  });
  it('does not grant desktop plugins ambient file, shell or network access', () => {
    const capability = JSON.parse(readFileSync('apps/desktop/src-tauri/capabilities/main.json', 'utf8'));
    expect(capability.permissions.some((item: string) => /^(fs|shell|http):/.test(item))).toBe(false);
    expect(capability.remote).toBeUndefined();
  });
});
