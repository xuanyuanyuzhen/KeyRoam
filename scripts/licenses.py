"""Collect notices from the exact locally resolved packages. No remote uploads."""
import json
import os
import sys
import shutil
import tomllib
from pathlib import Path

root = Path(__file__).resolve().parent.parent
release_name = sys.argv[1] if len(sys.argv) > 1 else json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
output = root / 'release' / release_name
notice_dir = output / 'LICENSES'
notice_dir.mkdir(parents=True, exist_ok=True)
cargo_homes = [Path(os.environ['CARGO_HOME'])] if os.environ.get('CARGO_HOME') else []
cargo_homes += [root / '.tools' / 'cargo', Path.home() / '.cargo']
registry = None
for home in cargo_homes:
    src = home / 'registry' / 'src'
    if src.is_dir():
        candidates = sorted(p for p in src.glob('index.crates.io-*') if p.is_dir())
        if candidates:
            registry = candidates[0]
            break
if registry is None:
    raise SystemExit('Cargo registry cache not found. Run cargo fetch in apps/desktop/src-tauri first or set CARGO_HOME.')
lock = tomllib.loads((root / 'apps/desktop/src-tauri/Cargo.lock').read_text())
packages = []
for package in lock['package']:
    if 'source' not in package:
        continue
    directory = registry / f"{package['name']}-{package['version']}"
    if not directory.exists():
        packages.append({'name': package['name'], 'version': package['version'], 'license': 'not downloaded for this platform'})
        continue
    metadata = tomllib.loads((directory / 'Cargo.toml').read_text())['package']
    notices = [p for p in directory.iterdir() if p.is_file() and p.name.upper().startswith(('LICENSE', 'COPYING', 'NOTICE', 'UNLICENSE'))]
    destination = notice_dir / directory.name
    if notices:
        destination.mkdir(exist_ok=True)
        for notice in notices:
            shutil.copy2(notice, destination / notice.name)
    packages.append({'name': package['name'], 'version': package['version'], 'license': metadata.get('license', metadata.get('license-file', 'see package')), 'noticeFiles': [str(p.name) for p in notices]})
(output / 'RUST-DEPENDENCIES.json').write_text(json.dumps(packages, indent=2), encoding='utf-8')
for pkg in (root / 'node_modules/.pnpm').iterdir():
    if pkg.is_dir() and pkg.name.startswith(('libsodium', '@tauri-apps+api')):
        for notice in pkg.glob('node_modules/**/LICENSE*'):
            if notice.is_file():
                destination = notice_dir / pkg.name
                destination.mkdir(exist_ok=True)
                shutil.copy2(notice, destination / notice.name)
print(json.dumps({'lockedRustPackages': len(packages), 'missingPlatformSource': sum(p['license'] == 'not downloaded for this platform' for p in packages)}))
combined = []
for notice in sorted(notice_dir.glob('*/*')):
    if notice.is_file():
        combined.append(f'\n===== {notice.relative_to(notice_dir)} =====\n' + notice.read_text(encoding='utf-8', errors='replace'))
(output / 'KeyRoam-LICENSES.txt').write_text('\n'.join(combined), encoding='utf-8')
