"""Public test-only inputs. Independent libargon2/OpenSSL path, not production code."""
import json
from pathlib import Path
from importlib.metadata import version
from argon2.low_level import hash_secret_raw, Type
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

password = " KeyRoam 测试 e\u0301 passphrase "
salt = bytes(range(16))
nonce = bytes(range(12))
plaintext = "仅用于原型的虚构数据 / synthetic only".encode("utf-8")
aad = b"KEYROAM-RISK-PROBE"
key = hash_secret_raw(password.encode("utf-8"), salt, 3, 65536, 1, 32, Type.ID, 19)
out = {
    "source": {"argon2-cffi": version("argon2-cffi"), "cryptography": version("cryptography")},
    "password": password, "salt": salt.hex(), "nonce": nonce.hex(), "aad": aad.hex(),
    "key": key.hex(), "plaintext": plaintext.hex(),
    "ciphertext": AESGCM(key).encrypt(nonce, plaintext, aad).hex(),
}
Path(__file__).with_name("vector.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
print("Independent public vector generated; key material not logged.")
