"""Create an independent, public synthetic 1000-entry encrypted fixture for resource tests."""
import json
import struct
import uuid
import sys
from pathlib import Path
from argon2.low_level import hash_secret_raw, Type
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

root = Path(__file__).resolve().parent.parent
output = root / '.test-data' / 'scale'
output.mkdir(parents=True, exist_ok=True)
count = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
assert count in (100, 1000, 10000)
password = 'scale test only master passphrase'
salt, nonce = bytes(range(16)), bytes(range(12))
entries = [{'id': str(uuid.uuid4()), 'title': f'示例账号 {i:04d}', 'username': f'scale-user-{i:04d}@example.test', 'password': f'KR_SYNTHETIC_PASSWORD_{i:04d}_NEVER_REAL', 'notes': 'Resource measurement fixture only.', 'sites': [{'origin': f'https://site-{i:04d}.example.test', 'usernameOverride': None}], 'createdAt': '2026-11-29T00:00:00.000Z', 'updatedAt': '2026-11-29T00:00:00.000Z'} for i in range(count)]
payload = {'schemaVersion': 1, 'vaultId': str(uuid.uuid4()), 'entries': entries, 'importAliases': []}
plaintext = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode()
key = hash_secret_raw(password.encode(), salt, 3, 65536, 1, 32, Type.ID, 19)
header = struct.pack('<8sHHBBHII16s12sI8s', b'KEYROAM\0', 1, 64, 1, 1, 0, 65536, 3, salt, nonce, len(plaintext)+16, bytes(8))
(output / f'{count}.keyroam').write_bytes(header + AESGCM(key).encrypt(nonce, plaintext, header))
print(json.dumps({'entries': count, 'bytes': (output / f'{count}.keyroam').stat().st_size, 'password': password}))
