"""Deployment and rollback compatibility against a simulated local Docker CLI."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent


class ArduinoFloor(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / 'state').mkdir()
        self.scripts = self.root / 'scripts'
        self.scripts.mkdir()
        for script in ['common.sh', 'deploy.sh', 'rollback.sh', 'check-arduino-floor.sh']:
            shutil.copy(SCRIPTS / script, self.scripts / script)
        self.active = self.root / 'deployment.env'
        self.target = self.root / 'state/previous-deployment.env'
        self.active.write_text('API_IMAGE=current\n')
        self.target.write_text('API_IMAGE=legacy\n')
        self.log = self.root / 'events'
        self.env = dict(os.environ, COVE_DEPLOY_ROOT=str(self.root), LOG=str(self.log),
                        PATH=str(self.root) + os.pathsep + os.environ['PATH'])
        for filename in ['check-language-floor.sh', 'check-project-floor.sh', 'flock']:
            path = (self.root if filename == 'flock' else self.scripts) / filename
            path.write_text('#!/bin/sh\nexit 0\n')
            path.chmod(0o700)
        docker = self.root / 'docker'
        docker.write_text('''#!/bin/sh
case "$*" in
  *"exec -T api node"*)
    echo inspect-data >> "$LOG"
    if [ "$USED" = unknown ]; then exit 2; fi
    echo "$USED"
    ;;
  *"run --rm"*)
    echo inspect-image >> "$LOG"
    [ "$COMPATIBLE" = true ]
    ;;
  *) echo changed >> "$LOG"; exit 11 ;;
esac
''')
        docker.chmod(0o700)

    def call(self, script='check-arduino-floor.sh', used='1', compatible='false'):
        args = ['bash', str(self.scripts/script)]
        if script != 'rollback.sh':
            args.append(str(self.target))
        return subprocess.run(args, env={**self.env, 'USED': used, 'COMPATIBLE': compatible},
                              text=True, capture_output=True)

    def test_empty_schema_accepts_previous_reader(self):
        self.assertEqual(self.call(used='0').returncode, 0)
        self.assertEqual(self.log.read_text().splitlines(), ['inspect-data'])

    def test_retained_data_or_failed_query_requires_compatible_image(self):
        for used in ['1', 'unknown']:
            self.assertEqual(self.call(used=used).returncode, 1)
            self.assertEqual(self.call(used=used, compatible='true').returncode, 0)

    def test_refuses_before_stopping_services_or_replacing_manifests(self):
        for script in ['deploy.sh', 'rollback.sh']:
            result = self.call(script)
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertIn('incompatible Arduino reader', result.stderr)
            self.assertNotIn('changed', self.log.read_text())
            self.assertEqual(self.active.read_text(), 'API_IMAGE=current\n')
            self.assertEqual(self.target.read_text(), 'API_IMAGE=legacy\n')


if __name__ == '__main__':
    unittest.main()
