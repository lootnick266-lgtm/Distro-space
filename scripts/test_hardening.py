"""Cross-file deployment invariants, independent of any running cluster."""
from pathlib import Path
import re
import unittest
import yaml

ROOT = Path(__file__).resolve().parents[1]

class HardeningTests(unittest.TestCase):
    def test_nginx_route_probe_and_policy_ports_stay_consistent(self):
        config = (ROOT / 'ansible/roles/distro/files/nginx-site.conf').read_text()
        listen = int(re.search(r'listen ([0-9]+);', config).group(1))
        deployment = yaml.safe_load((ROOT / 'k3s/base/nginx-deployment.yaml').read_text())
        container = deployment['spec']['template']['spec']['containers'][0]
        service = yaml.safe_load((ROOT / 'k3s/base/nginx-service.yaml').read_text())
        policy = next(p for p in yaml.safe_load_all((ROOT / 'k3s/base/networkpolicy-allow.yaml').read_text()) if p['metadata']['name'] == 'allow-nginx')
        self.assertGreaterEqual(listen, 1024)
        self.assertEqual(service['spec']['ports'][0]['port'], 80)
        self.assertEqual(service['spec']['ports'][0]['targetPort'], listen)
        self.assertEqual(container['ports'][0]['containerPort'], listen)
        for probe in ['readinessProbe','livenessProbe']:
            self.assertEqual(container[probe]['httpGet']['port'], listen)
        for ingress in policy['spec']['ingress']:
            self.assertIn(listen, [p['port'] for p in ingress['ports']])

    def test_database_volume_identity_and_write_paths(self):
        for filename, statefulset, claim, mount in [('mysql-statefulset.yaml','db','db-data','/var/lib/mysql'),('redis-statefulset.yaml','redis','redis-data','/data')]:
            with self.subTest(database=statefulset):
                doc = yaml.safe_load((ROOT / 'k3s/base' / filename).read_text())
                self.assertEqual(doc['metadata']['name'], statefulset)
                self.assertEqual(doc['spec']['volumeClaimTemplates'][0]['metadata']['name'], claim)
                pod = doc['spec']['template']['spec']
                container = pod['containers'][0]
                self.assertIn({'name':claim,'mountPath':mount}, container['volumeMounts'])
                self.assertTrue(container['securityContext']['readOnlyRootFilesystem'])
                self.assertEqual(pod['securityContext']['runAsUser'], 999)
                self.assertFalse(any(c.get('securityContext',{}).get('runAsUser') == 0 for c in pod.get('initContainers',[])))
                self.assertIn('/tmp', [v['mountPath'] for v in container['volumeMounts']])

    def test_mysql_startup_budget_and_preflight_order(self):
        doc = yaml.safe_load((ROOT / 'k3s/base/mysql-statefulset.yaml').read_text())
        container = doc['spec']['template']['spec']['containers'][0]
        probe = container['startupProbe']
        self.assertEqual(probe['periodSeconds'] * probe['failureThreshold'], 600)
        self.assertIn('SELECT 1', probe['exec']['command'][-1])
        tasks = yaml.safe_load((ROOT / 'ansible/roles/distro/tasks/application.yml').read_text())
        names = [t['name'] for t in tasks]
        self.assertLess(names.index('Refuse MySQL rollout when existing data ownership cannot be verified'), names.index('Apply application resources'))
        wait = next(t for t in tasks if t['name'] == 'Wait for MySQL and initial schema')
        self.assertIn('--timeout=720s', wait['ansible.builtin.command']['argv'])
        self.assertLess(names.index('Refuse implicit MySQL major migration or downgrade'), names.index('Apply application resources'))
        dockerfile = (ROOT / 'ansible/roles/distro/files/Dockerfile.mysql').read_text()
        self.assertIn('--disablerepo=mysql8.0-server-minimal', dockerfile)
        self.assertIn('Ver 8.0.46 ', dockerfile)


if __name__ == '__main__': unittest.main()
