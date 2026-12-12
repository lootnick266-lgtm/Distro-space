from datetime import datetime, timedelta, timezone
import io
import json
import subprocess
import unittest
from unittest.mock import patch
import urllib.error

import health


class HealthTests(unittest.TestCase):
    def test_missing_resources_do_not_pass(self):
        for function in [
            health.nodes_ready,
            health.pods_ready,
            health.workloads_ready
        ]:
            with self.subTest(function=function.__name__), self.assertRaises(health.HealthError):
                function([])

    def test_zero_replicas_and_unobserved_update_fail(self):
        resource = {
            'kind': 'Deployment',
            'metadata': {
                'name': 'php',
                'generation': 2
            },
            'spec': {'replicas': 0},
            'status': {'observedGeneration': 2}
        }

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['spec']['replicas'] = 1
        resource['status'] = {
            'observedGeneration': 1,
            'readyReplicas': 1,
            'updatedReplicas': 1
        }

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['status']['observedGeneration'] = 2
        health.workloads_ready([resource])

    @staticmethod
    def postgres_workload():
        return {
            'kind': 'StatefulSet',
            'metadata': {
                'name': 'postgres',
                'namespace': 'distro-space',
                'generation': 2
            },
            'spec': {
                'replicas': 0
            },
            'status': {
                'observedGeneration': 2,
                'replicas': 0,
                'readyReplicas': 0,
                'currentReplicas': 0,
                'updatedReplicas': 0,
                'availableReplicas': 0
            }
        }

    def test_stopped_postgres_fails(self):
        resource = self.postgres_workload()
        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_stopped_postgres_with_omitted_zero_counters_fails(self):
        resource = self.postgres_workload()
        resource['status'] = {
            'observedGeneration': 2
        }
        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_postgres_still_stopping_fails(self):
        for field in [
            'replicas',
            'readyReplicas',
            'currentReplicas',
            'updatedReplicas',
            'availableReplicas',
        ]:
            resource = self.postgres_workload()
            resource['status'][field] = 1

            with self.subTest(field=field), self.assertRaises(health.HealthError):
                health.workloads_ready([resource])

    def test_stopped_postgres_with_unobserved_generation_fails(self):
        resource = self.postgres_workload()
        resource['status']['observedGeneration'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_running_postgres_must_be_ready_and_updated(self):
        resource = self.postgres_workload()
        resource['spec']['replicas'] = 1
        resource['status']['replicas'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['status']['readyReplicas'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['status']['currentReplicas'] = 1
        resource['status']['updatedReplicas'] = 1
        resource['status']['availableReplicas'] = 1

        health.workloads_ready([resource])

    def test_stopped_postgres_in_other_namespace_fails(self):
        for namespace in ['monitoring', 'kube-system', 'default']:
            resource = self.postgres_workload()
            resource['metadata']['namespace'] = namespace

            with self.subTest(namespace=namespace), self.assertRaises(health.HealthError):
                health.workloads_ready([resource])

    def test_stopped_postgres_without_namespace_fails(self):
        resource = self.postgres_workload()
        del resource['metadata']['namespace']

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_stopped_postgres_deployment_fails(self):
        resource = self.postgres_workload()
        resource['kind'] = 'Deployment'

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    @staticmethod
    def symmetricds_workload():
        resource = HealthTests.postgres_workload()
        resource['metadata']['name'] = 'symmetricds'
        return resource

    def test_intentionally_stopped_symmetricds_passes(self):
        resource = self.symmetricds_workload()
        health.workloads_ready([resource])

    def test_stopped_symmetricds_with_omitted_zero_counters_passes(self):
        resource = self.symmetricds_workload()
        resource['status'] = {
            'observedGeneration': 2
        }
        health.workloads_ready([resource])

    def test_symmetricds_still_stopping_fails(self):
        for field in [
            'replicas',
            'readyReplicas',
            'currentReplicas',
            'updatedReplicas',
            'availableReplicas',
        ]:
            resource = self.symmetricds_workload()
            resource['status'][field] = 1

            with self.subTest(field=field), self.assertRaises(health.HealthError):
                health.workloads_ready([resource])

    def test_stopped_symmetricds_with_unobserved_generation_fails(self):
        resource = self.symmetricds_workload()
        resource['status']['observedGeneration'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_running_symmetricds_must_be_ready_and_updated(self):
        resource = self.symmetricds_workload()
        resource['spec']['replicas'] = 1
        resource['status']['replicas'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['status']['readyReplicas'] = 1

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

        resource['status']['currentReplicas'] = 1
        resource['status']['updatedReplicas'] = 1
        resource['status']['availableReplicas'] = 1

        health.workloads_ready([resource])

    def test_stopped_symmetricds_in_other_namespace_fails(self):
        for namespace in ['monitoring', 'kube-system', 'default']:
            resource = self.symmetricds_workload()
            resource['metadata']['namespace'] = namespace

            with self.subTest(namespace=namespace), self.assertRaises(health.HealthError):
                health.workloads_ready([resource])

    def test_stopped_symmetricds_without_namespace_fails(self):
        resource = self.symmetricds_workload()
        del resource['metadata']['namespace']

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_stopped_symmetricds_deployment_fails(self):
        resource = self.symmetricds_workload()
        resource['kind'] = 'Deployment'

        with self.assertRaises(health.HealthError):
            health.workloads_ready([resource])

    def test_other_stopped_statefulsets_fail(self):
        for name in ['db', 'redis', 'other-database']:
            resource = self.postgres_workload()
            resource['metadata']['name'] = name

            with self.subTest(name=name), self.assertRaises(health.HealthError):
                health.workloads_ready([resource])

    def test_stopped_postgres_does_not_hide_other_failures(self):
        postgres = self.postgres_workload()
        mysql = self.postgres_workload()
        mysql['metadata']['name'] = 'db'

        with self.assertRaises(health.HealthError):
            health.workloads_ready([postgres, mysql])

    def test_running_but_unready_pod_fails(self):
        pod = {
            'metadata': {'name': 'php'},
            'status': {
                'phase': 'Running',
                'conditions': [
                    {'type': 'Ready', 'status': 'False'}
                ],
                'containerStatuses': [
                    {'ready': True}
                ]
            }
        }

        with self.assertRaises(health.HealthError):
            health.pods_ready([pod])

    def test_old_restarts_alone_do_not_fail(self):
        pod = {
            'metadata': {'name': 'php'},
            'status': {
                'phase': 'Running',
                'conditions': [
                    {'type': 'Ready', 'status': 'True'}
                ],
                'containerStatuses': [
                    {'ready': True, 'restartCount': 20}
                ]
            }
        }

        self.assertEqual(len(health.pods_ready([pod])), 1)

    def test_missing_zero_and_nan_metrics_fail(self):
        for result in [
            [],
            [{'value': [0, '0']}],
            [{'value': [0, 'NaN']}],
            [{'value': [0, 'bad']}]
        ]:
            with self.subTest(result=result), self.assertRaises(health.HealthError):
                health.metrics_up(result, 'nginx_up')

        health.metrics_up(
            [{'value': [0, '1']}],
            'nginx_up'
        )

    def test_stale_scrape_is_not_healthy(self):
        now = datetime.now(timezone.utc)

        target = {
            'labels': {'job': 'nginx'},
            'health': 'up',
            'lastError': '',
            'lastScrape': (
                now - timedelta(seconds=181)
            ).isoformat()
        }

        with self.assertRaises(health.HealthError):
            health.targets_ready([target], 180, now)

        target['lastScrape'] = now.isoformat()
        health.targets_ready([target], 180, now)

        target['health'] = 'down'

        with self.assertRaises(health.HealthError):
            health.targets_ready([target], 180, now)

    def test_prometheus_fractional_seconds_are_python310_compatible(self):
        now = datetime(
            2026, 11, 20, 14, 0, 0,
            tzinfo=timezone.utc
        )

        for stamp in [
            '2026-11-20T14:00:00.123456789Z',
            '2026-11-20T14:00:00.1+00:00',
            '2026-11-20T14:00:00.12345Z'
        ]:
            target = {
                'labels': {'job': 'http'},
                'health': 'up',
                'lastError': '',
                'lastScrape': stamp
            }

            original = health.datetime

            class Python310Datetime:
                @staticmethod
                def fromisoformat(value):
                    fraction = value.split(
                        '.', 1
                    )[1].split('+', 1)[0]

                    if len(fraction) not in [3, 6]:
                        raise ValueError(
                            'Unsupported Python 3.10 fraction'
                        )

                    return original.fromisoformat(value)

            with self.subTest(stamp=stamp), patch.object(
                health, 'datetime', Python310Datetime
            ):
                health.targets_ready([target], 180, now)

    def test_http_error_can_be_expected_without_printing_body(self):
        cluster = health.Cluster(1)

        response = urllib.error.HTTPError(
            'http://test',
            403,
            'Forbidden',
            {},
            io.BytesIO(b'sensitive-body')
        )

        with patch.object(
            cluster.opener,
            'open',
            side_effect=response
        ):
            cluster.http('http://test', expected=403)

        response = urllib.error.HTTPError(
            'http://test',
            302,
            'Found',
            {},
            io.BytesIO(b'sensitive-body')
        )

        with patch.object(
            cluster.opener,
            'open',
            side_effect=response
        ), self.assertRaises(health.HealthError) as caught:
            cluster.http('http://test')

        self.assertNotIn(
            'sensitive-body',
            str(caught.exception)
        )

    def test_kubectl_only_gets_state_and_hides_command_errors(self):
        cluster = health.Cluster(1)

        result = subprocess.CompletedProcess(
            [],
            0,
            json.dumps({'items': []}),
            ''
        )

        with patch.object(
            health.subprocess,
            'run',
            return_value=result
        ) as run:
            self.assertEqual(
                cluster.get('pods', 'distro-space'),
                {'items': []}
            )

        command = run.call_args.args[0]

        self.assertIn('get', command)
        self.assertNotIn('exec', command)

        with patch.object(
            health.subprocess,
            'run',
            return_value=subprocess.CompletedProcess(
                [],
                1,
                '',
                'private detail'
            )
        ):
            with self.assertRaises(health.HealthError) as caught:
                cluster.get('pods', 'distro-space')

        self.assertNotIn(
            'private detail',
            str(caught.exception)
        )


if __name__ == '__main__':
    unittest.main()