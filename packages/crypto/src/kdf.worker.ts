self.onmessage = async ({ data }: MessageEvent<{ password: Uint8Array; salt: Uint8Array }>) => {
  const { password, salt } = data;
  try {
    if (!(password instanceof Uint8Array) || password.length > 1024 || !(salt instanceof Uint8Array) || salt.length !== 16) throw Error();
    const sodium = (await import('libsodium-wrappers-sumo')).default;
    await sodium.ready;
    const key = sodium.crypto_pwhash(32, password, salt, 3, 64 * 1024 * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13);
    password.fill(0);
    self.postMessage({ key }, { transfer: [key.buffer] });
  } catch {
    password?.fill(0);
    self.postMessage({ error: 'KDF_FAILED' });
  }
};
