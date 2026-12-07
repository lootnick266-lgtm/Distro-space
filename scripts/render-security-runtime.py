#!/usr/bin/env python3
"""Render proposed runtime charts only. This command never installs them."""
import argparse
import json
from pathlib import Path
import subprocess
import yaml

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
lock = json.loads((ROOT / 'security/runtime.lock.json').read_text())
for name, kube_version in [('kyverno', '1.34.0'), ('falco', '1.31.5')]:
    tool = lock[name]
    result = subprocess.run(['helm', 'template', name, name, '--repo', tool['chartRepository'],
        '--version', tool['chartVersion'], '--namespace', name, '--kube-version', kube_version,
        '--values', str(ROOT / 'security' / name / 'values.yaml'), '--include-crds'],
        capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise SystemExit(name + ': chart rendering failed; no resources installed')
    documents = [d for d in yaml.safe_load_all(result.stdout) if isinstance(d, dict) and d.get('kind') != 'Secret']
    if not documents: raise SystemExit(name + ': empty render')
    (args.output / (name + '-draft.yaml')).write_text(yaml.safe_dump_all(documents, sort_keys=False))
    print(name + ': chart rendered; runtime installation remains blocked')
