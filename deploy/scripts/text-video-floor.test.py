"""The rollback guard for videos inside lesson text, run as rollback.sh runs it, with a stub docker."""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent
TARGET = 'ghcr.io/test/api:sha-' + 'a' * 40

class TextVideoFloor(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.root = pathlib.Path(self.tmp.name)
        scripts = self.root / 'scripts'; scripts.mkdir(); (self.root / 'bin').mkdir(); (self.root / 'state').mkdir()
        for name in ('common.sh', 'rollback.sh', 'check-language-floor.sh', 'check-project-floor.sh', 'check-arduino-floor.sh', 'check-text-video-floor.sh'):
            shutil.copy(SCRIPTS / name, scripts / name)
        self.current = 'API_IMAGE=ghcr.io/test/api:sha-' + 'b' * 40 + '\n'
        (self.root / 'deployment.env').write_text(self.current)
        (self.root / 'state/previous-deployment.env').write_text(f'API_IMAGE="{TARGET}"\n')
        self.log = self.root / 'events'
        self.env = dict(os.environ, COVE_DEPLOY_ROOT=str(self.root), EVENTS=str(self.log), ROWS='0', KNOWS_VIDEOS='0')
        self.env.pop('COVE_ROLLBACK_PAST_TEXT_VIDEOS', None)
        self.env['PATH'] = str(self.root / 'bin') + os.pathsep + self.env['PATH']
        # `compose exec` prints the row count; `run ... test` answers whether the image has the text video service.
        docker = self.root / 'bin/docker'
        docker.write_text('''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ['EVENTS'], 'a') as f: f.write(json.dumps(args) + '\\n')
if 'exec' in args:
    if os.environ.get('EXEC_FAIL') == '1': sys.exit(2)
    # The other floors count nothing.
    script = args[-1]
    print(os.environ['ROWS'] if 'data-lesson-video' in script else '0')
elif args[0] == 'run':
    sys.exit(0 if os.environ['KNOWS_VIDEOS'] == '1' else 1)
'''); docker.chmod(0o700)
        flock = self.root / 'bin/flock'; flock.write_text('#!/bin/sh\nexit 0\n'); flock.chmod(0o700)

    def tearDown(self): self.tmp.cleanup()

    def floor(self, target='state/previous-deployment.env', **env):
        return subprocess.run(['bash', str(self.root / 'scripts/check-text-video-floor.sh'), str(self.root / target)],
                              env={**self.env, **env}, text=True, capture_output=True)

    def events(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def test_no_videos_allow_rollback_without_touching_the_image(self):
        result = self.floor()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(any(e[0] in ('pull', 'run') for e in self.events()))

    def test_videos_and_a_target_that_predates_them_refuse(self):
        result = self.floor(ROWS='2')
        self.assertEqual(result.returncode, 1)
        self.assertIn('Refusing rollback: lesson texts contain videos', result.stderr)
        run = next(e for e in self.events() if e[0] == 'run')
        self.assertIn(TARGET, run); self.assertEqual(run[run.index('--network') + 1], 'none')
        self.assertIn('/app/dist/src/videos/lesson-video.service.js', run)

    def test_the_count_covers_every_text_and_the_uploaded_files(self):
        self.floor(ROWS='1', KNOWS_VIDEOS='1')
        count = next(e[-1] for e in self.events() if 'exec' in e)
        for name in ('programming_exercises', 'multiple_choice', 'short_answer', 'side_body', 'material_videos'):
            self.assertIn(name, count)

    def test_a_target_that_reads_videos_is_allowed(self):
        self.assertEqual(self.floor(ROWS='2', KNOWS_VIDEOS='1').returncode, 0)

    def test_an_unreadable_count_refuses_unless_the_operator_checked(self):
        refused = self.floor(EXEC_FAIL='1')
        self.assertEqual(refused.returncode, 1); self.assertIn('yes-I-checked', refused.stderr)
        self.assertEqual(self.floor(EXEC_FAIL='1', COVE_ROLLBACK_PAST_TEXT_VIDEOS='yes-I-checked').returncode, 0)

    def test_rollback_refuses_before_stopping_anything(self):
        result = subprocess.run(['bash', str(self.root / 'scripts/rollback.sh')],
                                env={**self.env, 'ROWS': '1'}, text=True, capture_output=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('contain videos', result.stderr)
        self.assertFalse(any('stop' in e for e in self.events()))
        self.assertEqual((self.root / 'deployment.env').read_text(), self.current)

if __name__ == '__main__':
    unittest.main()
