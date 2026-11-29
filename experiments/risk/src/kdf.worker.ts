self.onmessage = async (event: MessageEvent<{ password: Uint8Array; salt: Uint8Array }>) => {
  const { password, salt } = event.data;
  try {
    let wasmInstantiated = false;
    WebAssembly.Instance = new Proxy(WebAssembly.Instance, { construct(target, args) {
      const instance = Reflect.construct(target, args);
      wasmInstantiated = true;
      return instance;
    } });
    WebAssembly.instantiate = new Proxy(WebAssembly.instantiate, { async apply(target, receiver, args) {
      const instance = await Reflect.apply(target, receiver, args);
      wasmInstantiated = true;
      return instance;
    } });
    const sodium = (await import('libsodium-wrappers-sumo')).default;
    await sodium.ready;
    if (!wasmInstantiated) throw new Error('WASM_NOT_OBSERVED');
    const start = performance.now();
    const key = sodium.crypto_pwhash(32, password, salt, 3, 64 * 1024 * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13);
    password.fill(0);
    self.postMessage({ key, elapsedMs: performance.now() - start, wasmInstantiated }, { transfer: [key.buffer] });
  } catch {
    password.fill(0);
    self.postMessage({ error: 'KDF_FAILED' });
  }
};
