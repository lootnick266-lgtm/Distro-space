"""Guard the PostgreSQL check's isolation, failure handling and CI integration.

These tests simulate Docker. Actual SQL is exercised by the postgres check group.
"""
import io
import json
import signal
from pathlib import Path
import subprocess
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

import yaml
import check
import check_postgres as pg


class DockerFixture:
    def __init__(self, probe, failure=None):
        self.probe = probe
        self.failure = failure
        self.calls = []
        self.container = False
        self.volume = False
        self.restarted = False
        self.image = 'sha256:' + 'a' * 64

    def run(self, args, **kwargs):
        self.calls.append((args, kwargs))
        rc, output, error = 0, '', ''
        action = args[1:3]
        if action == ['image', 'inspect']:
            rc, output = (1, '') if self.failure == 'image' else (0, self.image)
        elif action == ['volume', 'create']:
            self.volume = True
        elif args[1] == 'run':
            self.container = True
            if self.failure == 'start':
                rc = 1
            elif self.failure == 'timeout':
                raise subprocess.TimeoutExpired(args, 30)
            elif self.failure == 'terminate':
                signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
        elif args[1] == 'restart':
            self.restarted = True
        elif action == ['container', 'ls']:
            output = 'unrelated-container\n' + (self.probe.name if self.container else '')
        elif action == ['volume', 'ls']:
            output = 'unrelated-volume\n' + (self.probe.volume if self.volume else '')
        elif action == ['container', 'rm']:
            self.container = False
        elif action == ['volume', 'rm']:
            if self.failure == 'cleanup':
                rc = 1
            else:
                self.volume = False
        elif args[1] == 'exec':
            if args[-2:] == ['id', '-u']:
                output = '0' if self.failure == 'root' else '999'
            elif 'psql' in args:
                sql = kwargs.get('input')
                if 'PGPASSWORD=' + self.probe.password + '-incorrect' in args:
                    rc = 0 if self.failure == 'auth' else 2
                    error = 'password authentication failed for user probe_admin'
                elif sql == 'SELECT 1;':
                    output = '1'
                elif 'server_version_num' in (sql or ''):
                    output = '18|UTF8|UTC|on|on' if self.failure == 'version' else '17|UTF8|UTC|on|on'
                elif sql == pg.FIXTURE:
                    if self.failure == 'sql':
                        rc, error = 1, 'private fixture output'
                elif sql == pg.SNAPSHOT:
                    database = args[args.index('-d') + 1]
                    value = 99 if ((self.failure == 'restart' and self.restarted)
                                   or (self.failure == 'restore' and database == 'restored')) else 42
                    output = json.dumps({'parent': [{'id': value}], 'child': [], 'audit': []})
                elif 'nextval' in (sql or ''):
                    output = '1' if self.failure == 'sequence' else '50'
        return subprocess.CompletedProcess(args, rc, output, error)


class PostgresCheckTests(unittest.TestCase):
    def exercise(self, failure=None):
        probe = pg.PostgresProbe(pg.DEFAULT_IMAGE, required=True)
        fake = DockerFixture(probe, failure)
        with patch.object(pg.subprocess, 'run', side_effect=fake.run), redirect_stdout(io.StringIO()):
            if failure:
                with self.assertRaises(pg.PostgresCheckError):
                    probe.exercise()
            else:
                probe.exercise()
        return probe, fake

    def test_isolated_lifecycle_and_backup_restore(self):
        probe, fake = self.exercise()
        self.assertFalse(fake.container)
        self.assertFalse(fake.volume)
        args = next(a for a, _ in fake.calls if a[1] == 'run')
        for flag in ['--network=none', '--pull=never', '--user=postgres', '--read-only',
                     '--cap-drop=ALL', '--memory=384m', '--memory-swap=384m']:
            self.assertIn(flag, args)
        self.assertNotIn('-p', args)
        self.assertNotIn('--publish', args)
        self.assertNotIn('--privileged', args)
        self.assertIn(fake.image, args)
        self.assertIn('type=volume,source=' + probe.volume + ',target=/var/lib/postgresql/data', args)
        commands = [a for a, _ in fake.calls]
        self.assertTrue(any('pg_dump' in a and '-Fc' in a for a in commands))
        self.assertTrue(any('pg_restore' in a and '--single-transaction' in a for a in commands))
        for a in commands:
            if a[1:3] in [['container', 'ls'], ['volume', 'ls']]:
                self.assertIn('label=' + pg.LABEL + '=' + probe.token, a)
            if a[1:3] in [['container', 'rm'], ['volume', 'rm']]:
                self.assertIn(a[-1], [probe.name, probe.volume])

    def test_failed_checks_clean_only_owned_resources(self):
        for failure in ['start', 'timeout', 'root', 'version', 'auth', 'sql', 'restart', 'restore', 'sequence']:
            with self.subTest(failure=failure):
                _, fake = self.exercise(failure)
                self.assertFalse(fake.container)
                self.assertFalse(fake.volume)
                removals = [a[-1] for a, _ in fake.calls if a[1:3] in
                            [['container', 'rm'], ['volume', 'rm']]]
                self.assertNotIn('unrelated-container', removals)
                self.assertNotIn('unrelated-volume', removals)

    def test_missing_image_allocates_nothing(self):
        _, fake = self.exercise('image')
        self.assertFalse(any(a[1] in ['run', 'volume', 'container'] for a, _ in fake.calls))

    def test_cleanup_failure_is_not_a_pass(self):
        _, fake = self.exercise('cleanup')
        self.assertFalse(fake.container)
        self.assertTrue(fake.volume)

    def test_tool_error_does_not_echo_arguments_or_output(self):
        private = 'do-not-print-fixture-password'
        result = subprocess.CompletedProcess(['docker'], 1, private, private)
        with patch.object(pg.subprocess, 'run', return_value=result):
            with self.assertRaises(pg.PostgresCheckError) as caught:
                pg.command(['docker', '--env', 'PGPASSWORD=' + private])
        self.assertNotIn(private, str(caught.exception))

    def test_missing_docker_and_timeouts_are_failures(self):
        for error in [FileNotFoundError(), subprocess.TimeoutExpired(['docker'], 1)]:
            with self.subTest(error=type(error).__name__), patch.object(pg.subprocess, 'run', side_effect=error):
                with self.assertRaises(pg.PostgresCheckError):
                    pg.command(['docker', 'info'])

    def test_invalid_image_rejected_before_docker(self):
        for image in ['--privileged', 'postgres;echo bad', 'postgres image', '']:
            with self.subTest(image=image), patch.object(pg.subprocess, 'run') as command:
                with self.assertRaises(pg.PostgresCheckError):
                    pg.PostgresProbe(image)
                command.assert_not_called()

    def test_invalid_major_rejected_before_docker(self):
        for major in [0, -1, 100]:
            with self.subTest(major=major), patch.object(pg.subprocess, 'run') as command:
                with self.assertRaises(pg.PostgresCheckError):
                    pg.PostgresProbe(pg.DEFAULT_IMAGE, major)
                command.assert_not_called()

    def test_termination_cleans_resources_and_restores_handlers(self):
        probe = pg.PostgresProbe(pg.DEFAULT_IMAGE)
        fake = DockerFixture(probe, 'terminate')
        previous = {s: signal.getsignal(s) for s in [signal.SIGINT, signal.SIGTERM]}
        with patch.object(pg, 'PostgresProbe', return_value=probe), \
             patch.object(pg.subprocess, 'run', side_effect=fake.run), redirect_stdout(io.StringIO()):
            with self.assertRaises(pg.PostgresCheckError):
                pg.run_checks()
        self.assertFalse(fake.container)
        self.assertFalse(fake.volume)
        for sig, handler in previous.items():
            self.assertIs(signal.getsignal(sig), handler)

    def test_readiness_does_not_accept_empty_successful_output(self):
        probe = pg.PostgresProbe(pg.DEFAULT_IMAGE)
        result = subprocess.CompletedProcess([], 0, '', '')
        with patch.object(probe, 'sql', return_value=result), \
             patch.object(pg.time, 'monotonic', side_effect=[0, 0, 91]), \
             patch.object(pg.time, 'sleep'):
            with self.assertRaises(pg.PostgresCheckError):
                probe.wait_ready()

    def test_bad_snapshot_is_rejected(self):
        probe = pg.PostgresProbe(pg.DEFAULT_IMAGE)
        for data in ['not-json', 'null', '{}']:
            with self.subTest(data=data), patch.object(probe, 'sql', return_value=
                    subprocess.CompletedProcess([], 0, data, '')):
                with self.assertRaises(pg.PostgresCheckError):
                    probe.snapshot()

    def test_checker_propagates_postgres_failure(self):
        with patch.object(pg, 'run_checks', side_effect=pg.PostgresCheckError('probe failed')):
            with self.assertRaises(check.CheckError):
                check.check_postgres()

    def test_ci_prepares_the_pinned_image(self):
        root = Path(__file__).resolve().parents[1]
        workflow = yaml.safe_load((root / '.github/workflows/checks.yml').read_text())
        job = workflow['jobs']['checks']
        self.assertEqual(job['env']['POSTGRES_CHECK_IMAGE'], pg.DEFAULT_IMAGE)
        prepared = next(s for s in job['steps'] if s.get('name') == 'Prepare check images')
        self.assertIn('pull_with_retry "$POSTGRES_CHECK_IMAGE"', prepared['run'])
        self.assertIn('docker pull "$image"', prepared['run'])


if __name__ == '__main__':
    unittest.main()
