"""Check TS writer independently with Python/OpenSSL (test-only key from fixed fixture)."""
import json
import struct
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

root = Path(__file__).resolve().parents[2]
vector = json.loads(Path(__file__).with_name('v1.json').read_text(encoding='utf-8'))
data = (root / 'output/contracts/generated-by-ts.keyroam').read_bytes()
magic, version, size, cipher, kdf, flags, memory, iterations, salt, nonce, length, reserved = struct.unpack('<8sHHBBHII16s12sI8s', data[:64])
assert (magic, version, size, cipher, kdf, flags, memory, iterations, reserved) == (b'KEYROAM\0', 1, 64, 1, 1, 0, 65536, 3, bytes(8))
assert length == len(data)-64 and salt.hex() == vector['saltHex']
plain = AESGCM(bytes.fromhex(vector['keyHex'])).decrypt(nonce, data[64:], data[:64])
assert json.loads(plain.decode('utf-8')) == vector['payload']
print('PASS: Python/OpenSSL independently reads TS output, with exact header/AAD/tag and original fields.')
