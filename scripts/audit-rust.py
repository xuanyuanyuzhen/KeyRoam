"""Query OSV for public locked dependency names/versions; no project source or secrets sent."""
import datetime
import json
import tomllib
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parent.parent
lock = tomllib.loads((root / 'apps/desktop/src-tauri/Cargo.lock').read_text())
packages = [p for p in lock['package'] if p.get('source', '').startswith('registry+')]
body = {'queries': [{'package': {'name': p['name'], 'ecosystem': 'crates.io'}, 'version': p['version']} for p in packages]}
request = urllib.request.Request('https://api.osv.dev/v1/querybatch', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
with urllib.request.urlopen(request, timeout=45) as response:
    result = json.load(response)
assert len(result['results']) == len(packages)
findings = [{'name': p['name'], 'version': p['version'], 'vulnerabilities': item['vulns']} for p, item in zip(packages, result['results']) if item.get('vulns')]
report = {'checkedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'provider': 'https://api.osv.dev/v1/querybatch', 'lockedRegistryPackages': len(packages), 'findings': findings, 'note': 'Known advisory lookup of locked versions including build/platform packages; not a source-code security audit.', 'raw': result}
(root / 'output/integration/rust-osv.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps({k: report[k] for k in ('lockedRegistryPackages', 'findings')}, indent=2))
