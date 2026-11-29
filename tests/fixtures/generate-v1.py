"""Independent v1 format fixture: libargon2 + OpenSSL, no KeyRoam implementation imports."""
import json
import struct
from pathlib import Path
from importlib.metadata import version
from argon2.low_level import hash_secret_raw, Type
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

password = " KeyRoam 测试 e\u0301 passphrase "
salt = bytes(range(16))
nonce = bytes(range(12))
payload = {
    "schemaVersion": 1,
    "vaultId": "11111111-1111-4111-8111-111111111111",
    "entries": [{
        "id": "22222222-2222-4222-8222-222222222222", "title": "虚构账号",
        "username": " synthetic@example.test ", "password": " fake 密码 e\u0301 ",
        "notes": "<script>不执行</script>",
        "sites": [{"origin": "https://login.example.test", "usernameOverride": None},
                  {"origin": "https://mail.example.test:8443", "usernameOverride": "synthetic-mail"}],
        "createdAt": "2026-11-29T00:00:00.000Z", "updatedAt": "2026-11-29T00:00:00.000Z",
    }], "importAliases": [],
}
plaintext = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
key = hash_secret_raw(password.encode("utf-8"), salt, 3, 65536, 1, 32, Type.ID, 19)
header = struct.pack("<8sHHBBHII16s12sI8s", b"KEYROAM\0", 1, 64, 1, 1, 0, 65536, 3, salt, nonce, len(plaintext)+16, bytes(8))
envelope = header + AESGCM(key).encrypt(nonce, plaintext, header)
out = {"toolVersions": {"argon2-cffi": version("argon2-cffi"), "cryptography": version("cryptography")},
       "password": password, "saltHex": salt.hex(), "keyHex": key.hex(), "headerHex": header.hex(),
       "plaintextHex": plaintext.hex(), "fileHex": envelope.hex(), "payload": payload}
Path(__file__).with_name("v1.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
print("Independent v1 fixture generated (public synthetic data only).")
