#!/usr/bin/env python3
"""Security gate regression tests and real Kyverno positive/negative policy checks."""
import copy
import sys
import importlib.util
import subprocess
import tempfile
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('security_checks', ROOT / 'scripts/security-check.py')
checks = importlib.util.module_from_spec(spec); spec.loader.exec_module(checks)

def expect(value, message):
    if not value: raise AssertionError(message)

expect(checks.semgrep_blocked({'extra': {'severity': 'ERROR'}}), 'ERROR must block')
expect(checks.semgrep_blocked({'extra': {'severity': 'WARNING', 'metadata': {'security-severity': '7.0'}}}), 'CVSS HIGH must block')
expect(checks.semgrep_blocked({'extra': {'severity': 'WARNING', 'metadata': {'impact': 'HIGH'}}}), 'High impact must block')
expect(not checks.semgrep_blocked({'extra': {'severity': 'WARNING', 'metadata': {'security-severity': '5.0'}}}), 'Medium should report only')
if '--unit-only' in sys.argv:
    print('PASS severity gate regression tests')
    raise SystemExit(0)

base = {'apiVersion': 'v1', 'kind': 'Pod', 'metadata': {'name': 'policy-fixture', 'namespace': 'distro-space'},
        'spec': {'containers': [{'name': 'app', 'image': 'example.invalid/app:fixture'}]}}
fixtures = [('valid', base, True)]
for field in ['hostNetwork', 'hostPID', 'hostIPC']:
    bad = copy.deepcopy(base); bad['spec'][field] = True
    fixtures.append((field, bad, False))
bad = copy.deepcopy(base); bad['spec']['volumes'] = [{'name':'host','hostPath':{'path':'/etc'}}]
fixtures.append(('hostPath', bad, False))
for collection in ['containers','initContainers','ephemeralContainers']:
    bad = copy.deepcopy(base)
    bad['spec'][collection] = [{'name': 'bad', 'image': 'example.invalid/app:fixture', 'securityContext': {'privileged': True}}]
    fixtures.append((collection + '-privileged', bad, False))
for image in ['example.invalid/app:latest','example.invalid/app']:
    bad = copy.deepcopy(base); bad['spec']['containers'][0]['image'] = image
    fixtures.append(('mutable-image', bad, False))
# Controllers must not bypass the same pod restrictions.
bad = {'apiVersion':'apps/v1','kind':'Deployment','metadata':base['metadata'],
       'spec':{'selector':{'matchLabels':{'app':'fixture'}},'template':{'metadata':{'labels':{'app':'fixture'}},'spec':{'hostPID':True,'containers':base['spec']['containers']}}}}
fixtures.append(('deployment-hostPID',bad,False))
with tempfile.TemporaryDirectory(prefix='distro-policy-test-') as tmp:
    for index, (name, resource, allowed) in enumerate(fixtures):
        file = Path(tmp) / (str(index) + '.yaml'); file.write_text(yaml.safe_dump(resource))
        result = subprocess.run(['kyverno','apply',str(ROOT / 'security/kyverno/workload-baseline.yaml'),'-r',str(file),'--remove-color'],capture_output=True,text=True,timeout=60)
        if allowed:
            expect(result.returncode == 0, name + ': valid resource rejected: ' + result.stdout + result.stderr)
        else:
            expect(result.returncode != 0 and 'fail' in result.stdout.lower(), name + ': invalid resource not rejected or policy failed to execute: ' + result.stdout + result.stderr)
print('PASS severity gate and ' + str(len(fixtures)) + ' Kyverno policy fixtures')
