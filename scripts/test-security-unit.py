#!/usr/bin/env python3
"""Offline regression tests: gates fail closed and installer rejects tampered tools."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module
checks = load('security_check', 'security-check.py')
installer = load('installer', 'install-security-tools.py')

class GateTests(unittest.TestCase):
    def test_sast_gate_blocks_findings_even_on_zero_scanner_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            reports = Path(tmp)
            finding = {'check_id':'fixture','path':'sample.php','start':{'line':1},'extra':{'severity':'ERROR'}}
            def fake(args, **kwargs):
                Path(args[args.index('--output')+1]).write_text(json.dumps({'results':[finding]}))
                return type('Result', (), {'returncode':0})()
            with patch.object(checks,'command',side_effect=fake):
                with self.assertRaises(RuntimeError): checks.scan_sast(ROOT,reports)
            self.assertFalse((reports/'semgrep-private.json').exists())
            self.assertTrue(json.loads((reports/'semgrep.json').read_text())[0]['blocking'])

    def test_partial_sast_analysis_blocks(self):
        with tempfile.TemporaryDirectory() as tmp:
            reports=Path(tmp)
            def fake(args, **kwargs):
                Path(args[args.index('--output')+1]).write_text(json.dumps({'results':[],'errors':[{'type':'ParseError'}]}))
                return type('Result', (), {'returncode':0})()
            with patch.object(checks,'command',side_effect=fake):
                with self.assertRaises(RuntimeError): checks.scan_sast(ROOT,reports)

    def test_secret_values_never_enter_published_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            reports=Path(tmp)
            def fake(args, **kwargs):
                file=Path(args[args.index('--report-path')+1])
                file.write_text(json.dumps([{'RuleID':'fixture','File':'sample','StartLine':1,'Secret':'synthetic-do-not-publish'}]))
                return type('Result', (), {'returncode':1})()
            with patch.object(checks,'command',side_effect=fake):
                with self.assertRaises(RuntimeError): checks.scan_secrets(reports)
            self.assertNotIn('synthetic-do-not-publish',(reports/'gitleaks.json').read_text())

    def test_trivy_distinguishes_findings_from_scanner_failure(self):
        for code, data, expected in [
            (1, {'Results': [{'Vulnerabilities': [{'Severity':'HIGH'}]}]}, 'findings'),
            (0, {'Results': [{'Misconfigurations': [{'Severity':'CRITICAL'}]}]}, 'findings'),
            (1, None, 'scanner_error'),
            (0, {'Results': []}, 'pass')]:
            with self.subTest(expected=expected), tempfile.TemporaryDirectory() as tmp:
                report=Path(tmp)/'trivy.json'
                if data is not None: report.write_text(json.dumps(data))
                result=type('Result', (), {'returncode':code,'stderr':'synthetic diagnostic'})()
                with patch.object(checks,'command',return_value=result):
                    passed=checks.trivy_check(['trivy'],report,'fixture')
                self.assertEqual(passed, expected == 'pass')
                self.assertEqual(json.loads(report.with_suffix('.status.json').read_text())['state'],expected)
                self.assertEqual(report.with_suffix('.log').read_text(),'synthetic diagnostic')

    def test_installer_verifies_before_writing_and_never_extracts_archive_paths(self):
        data=io.BytesIO()
        with tarfile.open(fileobj=data,mode='w:gz') as archive:
            payload=b'synthetic binary'
            member=tarfile.TarInfo('../../fixture'); member.size=len(payload)
            archive.addfile(member,io.BytesIO(payload))
        raw=data.getvalue()
        with tempfile.TemporaryDirectory() as tmp:
            output=Path(tmp)
            spec={'url':'https://example.invalid/tool','version':'fixture','sha256':'0'*64}
            with patch.object(installer.urllib.request,'urlopen',return_value=io.BytesIO(raw)):
                with self.assertRaises(RuntimeError): installer.install('fixture',spec,output)
            self.assertEqual(list(output.iterdir()),[])
            spec['sha256']=hashlib.sha256(raw).hexdigest()
            with patch.object(installer.urllib.request,'urlopen',return_value=io.BytesIO(raw)):
                installer.install('fixture',spec,output)
            self.assertEqual((output/'fixture').read_bytes(),b'synthetic binary')
            self.assertEqual(list(output.iterdir()),[output/'fixture'])

if __name__ == '__main__': unittest.main()
