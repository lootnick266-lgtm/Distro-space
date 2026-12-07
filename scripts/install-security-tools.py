#!/usr/bin/env python3
"""Install pinned Linux amd64 tools after SHA256 verification; no archive extraction."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import platform
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]

def install(name, spec, output):
    with urllib.request.urlopen(spec['url'], timeout=120) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != spec['sha256']:
        raise RuntimeError(name + ': SHA256 mismatch')
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        members = [m for m in archive.getmembers() if m.isfile() and Path(m.name).name == name]
        if len(members) != 1:
            raise RuntimeError(name + ': unexpected archive layout')
        binary = archive.extractfile(members[0]).read()
    target = output / name
    target.write_bytes(binary)
    target.chmod(0o755)
    print(name + ' ' + spec['version'] + ': checksum verified')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--only', choices=['trivy', 'gitleaks', 'kubeconform', 'kyverno'])
    args = parser.parse_args()
    if platform.system() != 'Linux' or platform.machine() not in {'x86_64', 'amd64'}:
        parser.error('Only Linux amd64 runners are supported')
    args.output.mkdir(parents=True, exist_ok=True)
    for name, spec in json.loads((ROOT / 'security/tools.lock.json').read_text()).items():
        if not args.only or args.only == name:
            install(name, spec, args.output)
