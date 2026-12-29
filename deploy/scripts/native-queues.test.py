"""The native queue guard, run as deploy.sh and rollback.sh run it, with a stub docker."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent
OLD = 'ghcr.io/test/native:sha-' + 'a' * 40
NEW = 'ghcr.io/test/native:sha-' + 'b' * 40
QUEUES = {'one': ['cove-grading-native-v1-1', 'cove-regrade-native-v1-1'], 'two': ['cove-grading-native-v1-2', 'cove-regrade-native-v1-2']}

DOCKER = '''#!PYTHON -SE
import json, os, sys
args = sys.argv[1:]
with open(os.environ['EVENTS'], 'a') as f: f.write(json.dumps(args) + '\\n')
def fails(word, knob):
    asked = sum(word in json.loads(line) for line in open(os.environ['EVENTS']))
    if asked <= int(os.environ.get(knob, 0)): sys.exit(1)
if 'ps' in args:
    fails('ps', 'PS_FAIL')
    print(os.environ.get('CONTAINER', 'c' * 12))
elif args[0] == 'inspect':
    fails('inspect', 'INSPECT_FAIL')
    looks = sum('inspect' in json.loads(line) for line in open(os.environ['EVENTS']))
    other = [image for look, image in json.loads(os.environ.get('LATER', '[]')) if looks >= look]
    print(os.environ.get('STATE', 'False running') + ' ' + (other[-1] if other else os.environ['RUNNING']))
elif 'cmp' in args:
    fails('cmp', 'CMP_FAIL')
elif args[0] == 'run':
    image = next(arg for arg in args if '/native:' in arg)
    names = json.loads(os.environ['NAMES']).get(image)
    asked = sum(json.loads(line)[0] == 'run' and image in line for line in open(os.environ['EVENTS']))
    if names is None or asked <= int(os.environ.get('SILENT', 0)): sys.exit(125)
    print('\\n'.join(names))
elif 'rm' in args:
    fails('rm', 'RM_FAIL')
elif 'stop' in args:
    fails('stop', 'STOP_FAIL')
elif 'pull' in args:
    sys.exit(sum('pull' in json.loads(line) for line in open(os.environ['EVENTS'])) == int(os.environ.get('PULL_BREAKS', 0)))
elif {'up', 'start', 'restart'} & set(args):
    # The real one ends too when nobody reads its progress any more.
    print('Container', file=sys.stderr, flush=True)
    if 'up' in args:
        fails('up', 'UP_FAIL')
        if sum('up' in json.loads(line) for line in open(os.environ['EVENTS'])) >= int(os.environ.get('UP_FAIL_FROM', 99)): sys.exit(1)
elif 'amtool' in args:
    sys.exit(int(os.environ.get('ALARM_FAIL', 0)))
elif 'exec' in args and 'node' in args:
    asked = sum('exec' in json.loads(line) and 'node' in json.loads(line) for line in open(os.environ['EVENTS']))
    if asked <= int(os.environ.get('EXEC_FAIL', 0)): sys.exit(2)
    print(os.environ['ROWS'] if 'execution_queue' in args[args.index('-e') + 1] else '0')
'''
SLEEP = '''#!/bin/sh
printf '["sleep", "%s"]\\n' "$1" >> "$EVENTS"
[ -z "${SLOW:-}" ] || exec /bin/sleep 1
'''


class NativeQueues(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.root = pathlib.Path(self.tmp.name)
        scripts = self.root / 'scripts'; scripts.mkdir(); (self.root / 'bin').mkdir(); (self.root / 'state').mkdir()
        for name in ('common.sh', 'deploy.sh', 'rollback.sh', 'check-native-queues.sh'):
            shutil.copy(SCRIPTS / name, scripts / name)
        # The other floors have suites of their own.
        for name in ('drain-turtle-browser.sh', 'publish-turtle-browser.sh', 'wait-healthy.sh', 'smoke.sh', 'render-monitoring-config.sh', 'preflight.sh'):
            (scripts / name).write_text(f'#!/bin/sh\n[ "${{BREAK:-}}" != {name} ]\n'); (scripts / name).chmod(0o700)
        for name in ('check-language-floor.sh', 'check-project-floor.sh', 'check-arduino-floor.sh', 'check-text-video-floor.sh', 'clear-ai-gates.sh'):
            (scripts / name).write_text('#!/bin/sh\nexit 0\n'); (scripts / name).chmod(0o700)
        self.current = f'API_IMAGE=ghcr.io/test/api:new\nNATIVE_IMAGE={NEW}\n'
        (self.root / 'deployment.env').write_text(self.current)
        self.target = self.root / 'state/previous-deployment.env'
        self.target.write_text(f'API_IMAGE=ghcr.io/test/api:old\nNATIVE_IMAGE="{OLD}"\n')
        install = '#!/bin/sh\ncase "$*" in *"${INSTALL_FAIL:-none}") exit 1;; esac\nexec /usr/bin/install "$@"\n'
        for name, text in (('docker', DOCKER), ('sleep', SLEEP), ('install', install), ('flock', '#!/bin/sh\nexit "${LOCKED:-0}"\n')):
            stub = self.root / 'bin' / name; stub.write_text(text.replace('PYTHON', sys.executable, 1)); stub.chmod(0o700)
        self.log = self.root / 'events'
        self.env = dict(os.environ, COVE_DEPLOY_ROOT=str(self.root), EVENTS=str(self.log), RUNNING=NEW, ROWS='0',
                        NAMES=json.dumps({NEW: QUEUES['two'], OLD: QUEUES['one']}))
        self.env.pop('COVE_NATIVE_QUEUES_ABANDON', None)
        self.env['PATH'] = str(self.root / 'bin') + os.pathsep + self.env['PATH']

    def tearDown(self): self.tmp.cleanup()

    def guard(self, *args, **env):
        return subprocess.run(['bash', str(self.root / 'scripts/check-native-queues.sh'), str(self.target), *args],
                              env={**self.env, **env}, text=True, capture_output=True)

    def rollback(self, **env):
        self.target.write_text(self.target.read_text().replace('"', ''))  # as a release writes it
        return subprocess.run(['bash', str(self.root / 'scripts/rollback.sh')], env={**self.env, **env}, text=True, capture_output=True)

    def deploy(self, old=f'API_IMAGE=ghcr.io/test/api:old\nNATIVE_IMAGE={OLD}\n', wait=True, **env):
        # NEW replaces OLD. The grader of `old` runs until the switch.
        self.old = old; (self.root / 'deployment.env').write_text(old); (self.root / 'candidate.env').write_text(self.current)
        script = subprocess.Popen(['bash', str(self.root / 'scripts/deploy.sh'), str(self.root / 'candidate.env')],
                                  env={**self.env, 'RUNNING': OLD, **env}, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if wait: script.output = script.communicate()[1]
        return script

    def until(self, step):
        for _ in range(200):
            if step in self.steps(): return
            time.sleep(0.05)
        self.fail(f'{step} never came')

    def recovery(self): return (self.root / 'state/recovery.log').read_text()

    def compose(self):
        # Each compose call without its fixed options, and without the questions.
        words = ('pull', 'stop', 'start', 'restart', 'up')
        return [' '.join(event[next(i for i, word in enumerate(event) if word in words):]) for event in self.events()
                if event[0] == 'compose' and any(word in event for word in words)]

    def events(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def steps(self):
        words = ('cmp', 'rm', 'stop', 'restart', 'sleep', 'count', 'close', 'amtool')
        return [next(word for word in words if word in event) for event in self.events() if any(word in event for word in words)]

    def test_the_same_image_needs_no_check(self):
        self.assertEqual(self.guard(RUNNING=OLD, ROWS='5').returncode, 0)
        self.assertEqual(self.steps(), [])
        self.assertFalse(any(event[0] == 'run' for event in self.events()))

    def test_the_same_runtime_in_another_image_keeps_the_grader_running(self):
        result = self.guard(NAMES=json.dumps({NEW: QUEUES['one'], OLD: list(reversed(QUEUES['one'])) + ['cove-grading-native-java-v1-9']}), ROWS='5')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.steps(), [])

    def test_another_runtime_finishes_its_queues_before_the_count(self):
        result = self.guard()
        self.assertEqual(result.returncode, 0, result.stderr)
        # A submission still being saved for the stopped grader appears before the count.
        self.assertEqual(self.steps(), ['rm', 'stop', 'sleep', 'count'])
        self.assertGreaterEqual(int(next(event for event in self.events() if event[0] == 'sleep')[1]), 25)
        # The API must not choose the grader any more while it finishes.
        withdrawn = next(event for event in self.events() if 'rm' in event)
        self.assertEqual(withdrawn[withdrawn.index('run'):], ['run', '--rm', '--no-deps', '-T', '--entrypoint', 'rm', 'native-grader', '-f', '/run/cove-native-shared/manifest.json'])
        stop = next(event for event in self.events() if 'stop' in event)
        self.assertEqual(stop[-3:], ['--timeout', '360', 'native-grader'])
        count = next(event for event in self.events() if 'count' in event)
        self.assertEqual(count[-2:], QUEUES['one'])
        self.assertIn('staff_practice_attempts', count[count.index('-e') + 1])

    def test_images_are_asked_without_network_or_secrets(self):
        self.guard()
        runs = [event for event in self.events() if event[0] == 'run']
        self.assertEqual(len(runs), 2)
        for run in runs:
            self.assertEqual(run[run.index('--network') + 1], 'none')
            self.assertEqual(run[run.index('--cap-drop') + 1], 'ALL')
            self.assertFalse({'--env-file', '-e', '-v', '--volume'} & set(run[:run.index('--entrypoint')]))

    def test_waiting_work_refuses_and_starts_the_old_grader_again(self):
        result = self.guard(ROWS='3', CMP_FAIL='9')
        self.assertEqual(result.returncode, 1)
        self.assertIn('does not read: 3', result.stderr); self.assertIn('try again in 3 minutes', result.stderr)
        self.assertEqual(self.steps(), ['rm', 'stop', 'sleep', 'count', 'cmp', 'restart'])

    def test_an_unreadable_count_refuses(self):
        result = self.guard(EXEC_FAIL='99', CMP_FAIL='9')
        self.assertEqual(result.returncode, 1); self.assertIn('unknown', result.stderr)
        self.assertEqual(self.steps(), ['rm', 'stop', 'sleep', 'count', 'cmp', 'restart'])

    def test_an_image_that_does_not_answer_changes_nothing(self):
        result = self.guard(SILENT='99', ROWS='1')
        self.assertEqual(result.returncode, 1); self.assertIn('Nothing was changed', result.stderr)
        self.assertEqual(self.steps(), ['sleep', 'sleep'])

    def test_an_image_is_asked_again_before_giving_up(self):
        result = self.guard(SILENT='2', NAMES=json.dumps({NEW: QUEUES['one'], OLD: QUEUES['one']}), RUNNING=NEW)
        self.assertEqual(self.steps()[:2], ['sleep', 'sleep'])
        self.assertNotIn('does not say', result.stderr)

    def test_a_grader_that_stays_in_use_is_not_stopped(self):
        result = self.guard(RM_FAIL='9')
        self.assertEqual(result.returncode, 1); self.assertIn('could not be taken out of use', result.stderr)
        # The API still chooses it, so it is not even restarted.
        self.assertEqual(self.steps(), ['rm', 'sleep', 'rm', 'sleep', 'rm', 'cmp'])
        self.log.unlink()
        self.assertEqual(self.guard(RM_FAIL='2').returncode, 0)

    def test_a_grader_that_does_not_stop_is_taken_into_use_again(self):
        result = self.guard(STOP_FAIL='9', CMP_FAIL='9')
        self.assertEqual(result.returncode, 1); self.assertIn('did not stop', result.stderr)
        self.assertEqual(self.steps(), ['rm', 'stop', 'cmp', 'restart'])

    def test_docker_is_asked_again_and_a_missing_answer_is_not_a_missing_grader(self):
        for knob in ('PS_FAIL', 'INSPECT_FAIL'):
            with self.subTest(knob):
                self.assertEqual(self.guard(**{knob: '2'}).returncode, 0)
                self.assertEqual(self.steps(), ['sleep', 'sleep', 'rm', 'stop', 'sleep', 'count']); self.log.unlink()
                result = self.guard(**{knob: '9'})
                self.assertEqual(result.returncode, 1); self.assertIn('Nothing was changed', result.stderr)
                self.assertEqual(self.steps(), ['sleep', 'sleep']); self.log.unlink()
                # The automatic rollback goes on, and stops whatever runs.
                self.assertEqual(self.guard('--warn', **{knob: '9'}).returncode, 0)
                self.assertEqual(self.steps(), ['sleep', 'sleep', 'rm', 'stop']); self.log.unlink()

    def test_a_target_without_a_native_grader_is_checked_too(self):
        self.target.write_text('API_IMAGE=ghcr.io/test/api:old\n')
        self.assertEqual(self.guard(ROWS='1').returncode, 1)
        self.assertEqual(self.guard().returncode, 0)

    def test_a_grader_that_does_not_run_leaves_no_file_for_the_api(self):
        for stopped in ({'CONTAINER': ''}, {'STATE': 'False exited'}, {'STATE': 'True running'}):
            with self.subTest(stopped):
                self.assertEqual(self.guard(**stopped).returncode, 0)
                self.assertEqual(self.steps(), ['rm', 'stop', 'sleep', 'count']); self.log.unlink()
                result = self.guard(ROWS='2', **stopped)
                self.assertEqual(result.returncode, 1); self.assertNotIn('runs again', result.stderr)
                self.assertNotIn('restart', self.steps()); self.log.unlink()
        # One that restarts itself again and again is not a missing one.
        self.assertEqual(self.guard(ROWS='2', STATE='False restarting', CMP_FAIL='9').returncode, 1)
        self.assertEqual(self.steps()[-1], 'restart')
        self.target.write_text('API_IMAGE=ghcr.io/test/api:old\n'); self.log.unlink()
        self.assertEqual(self.guard(CONTAINER='').returncode, 0)
        self.assertEqual(self.steps(), [])

    def test_the_operator_may_leave_work_behind(self):
        # Closed only after the switch, by --close.
        self.assertEqual(self.guard(ROWS='3', COVE_NATIVE_QUEUES_ABANDON='yes-I-checked').returncode, 0)
        self.assertEqual(self.steps(), ['rm', 'stop', 'sleep', 'count'])

    def test_an_automatic_rollback_only_stops_the_grader_and_goes_on(self):
        self.assertEqual(self.guard('--warn', ROWS='3').returncode, 0)
        self.assertEqual(self.steps(), ['rm', 'stop'])
        self.log.unlink()
        self.assertEqual(self.guard('--warn', RM_FAIL='9', STOP_FAIL='9', SILENT='99').returncode, 0)
        self.assertEqual(self.steps(), ['sleep', 'sleep', 'rm', 'sleep', 'rm', 'sleep', 'rm', 'stop'])

    def test_after_a_switch_what_no_grader_reads_is_closed(self):
        result = self.guard('--close', RUNNING=OLD, ROWS='3')
        self.assertEqual(result.returncode, 0); self.assertIn('students can submit again: 3', result.stderr)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'close'])
        close = next(event for event in self.events() if 'close' in event)
        self.assertEqual(close[-2:], QUEUES['one'])
        self.log.unlink()
        self.assertEqual(self.guard('--close', RUNNING=OLD).stderr, '')

    def test_a_target_without_a_native_grader_reads_nothing_for_certain(self):
        self.target.write_text('API_IMAGE=ghcr.io/test/api:old\n')
        self.assertEqual(self.guard('--close', CONTAINER='', ROWS='2').returncode, 0)
        self.assertEqual(self.steps(), ['rm', 'sleep', 'rm', 'close'])
        self.assertEqual(next(event for event in self.events() if 'close' in event)[-1], 'close')

    def test_nothing_is_closed_while_another_grader_runs(self):
        # The restored release names OLD, but its start failed and NEW still grades.
        for target in (None, 'API_IMAGE=ghcr.io/test/api:old\n'):
            with self.subTest(target):
                if target: self.target.write_text(target)
                result = self.guard('--close', RUNNING=NEW, ROWS='3')
                self.assertEqual(result.returncode, 1); self.assertIn(f'Running: {NEW}.', result.stderr)
                self.assertEqual(self.steps(), ['sleep'] * 17 + ['amtool'])
                self.assertTrue((self.root / 'state/native-queues-unchecked').exists()); self.log.unlink()

    def test_nothing_is_closed_while_the_api_chooses_another_grader(self):
        self.assertEqual(self.guard('--close', RUNNING=OLD, CMP_FAIL='99', ROWS='3').returncode, 1)
        self.assertNotIn('close', self.steps()); self.assertEqual(self.steps()[-1], 'amtool'); self.log.unlink()
        # It only starts slowly.
        self.assertEqual(self.guard('--close', RUNNING=OLD, CMP_FAIL='2', ROWS='3').returncode, 0)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'sleep', 'cmp', 'sleep', 'cmp', 'close', 'amtool'])

    def test_nothing_is_closed_when_the_grader_changes_during_the_wait(self):
        result = self.guard('--close', RUNNING=OLD, LATER=json.dumps([[2, NEW]]), ROWS='3')
        self.assertEqual(result.returncode, 1); self.assertNotIn('close', self.steps()); self.assertEqual(self.steps()[-1], 'amtool'); self.log.unlink()
        # It is the intended one again: the 27 seconds start again as well.
        self.assertEqual(self.guard('--close', RUNNING=OLD, LATER=json.dumps([[2, NEW], [4, OLD]]), ROWS='3').returncode, 0)
        self.assertEqual([event[1] for event in self.events() if event[0] == 'sleep'], ['27', '10', '10', '27'])
        self.assertEqual(self.steps()[-3:], ['cmp', 'close', 'amtool'])

    def test_a_cleanup_by_hand_waits_for_the_release_that_runs(self):
        result = self.guard('--close', RUNNING=OLD, LOCKED='1', ROWS='3')
        self.assertEqual(result.returncode, 1); self.assertIn('A release or rollback is running', result.stderr)
        self.assertEqual(self.events(), [])

    @unittest.skipUnless(shutil.which('flock'), 'needs the real flock')
    def test_the_lock_keeps_others_out_but_not_the_scripts_of_its_owner(self):
        (self.root / 'bin/flock').unlink()
        held = 'source "$COVE_DEPLOY_ROOT/scripts/common.sh"; lock_deployment || exit 9; '
        ask = 'bash -c \'source "$COVE_DEPLOY_ROOT/scripts/common.sh"; lock_deployment\''
        run = lambda script: subprocess.run(['bash', '-c', script], env=self.env).returncode
        self.assertEqual(run(held + ask), 0)
        self.assertEqual(run(held + ask + ' 9>&-'), 1)
        self.assertEqual(run(ask), 0)

    def test_a_file_left_by_a_stopped_grader_is_removed_before_anything_is_closed(self):
        self.assertEqual(self.guard('--close', STATE='False exited', RM_FAIL='2', ROWS='1').returncode, 0)
        self.assertEqual(self.steps(), ['rm', 'sleep', 'rm', 'sleep', 'rm', 'sleep', 'rm', 'close']); self.log.unlink()
        self.assertEqual(self.guard('--close', CONTAINER='', RM_FAIL='99', ROWS='1').returncode, 1)
        self.assertNotIn('close', self.steps()); self.assertEqual(self.steps()[-1], 'amtool')

    def test_a_cleanup_asks_docker_again_and_raises_the_alert_when_it_never_answers(self):
        for knob in ('PS_FAIL', 'INSPECT_FAIL'):
            with self.subTest(knob):
                self.assertEqual(self.guard('--close', RUNNING=OLD, ROWS='1', **{knob: '3'}).returncode, 0)
                self.assertEqual(self.steps()[:6], ['sleep'] * 3 + ['cmp', 'sleep', 'cmp']); self.log.unlink()
                result = self.guard('--close', RUNNING=OLD, ROWS='1', **{knob: '99'})
                self.assertEqual(result.returncode, 1); self.assertIn('Running: unknown.', result.stderr)
                self.assertEqual(self.steps(), ['sleep'] * 17 + ['amtool']); self.log.unlink()

    def test_a_cleanup_that_is_interrupted_raises_the_alert_too(self):
        script = subprocess.Popen(['bash', str(self.root / 'scripts/check-native-queues.sh'), str(self.target), '--close'],
                                  env={**self.env, 'RUNNING': OLD, 'SLOW': '1'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.until('sleep')
        script.terminate(); self.assertEqual(script.wait(20), 1)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'amtool'])

    def test_nothing_is_closed_while_the_image_does_not_answer(self):
        result = self.guard('--close', RUNNING=OLD, SILENT='4', ROWS='3')
        self.assertEqual(result.returncode, 0, result.stderr)
        steps = self.steps()
        self.assertEqual(steps.count('close'), 1); self.assertEqual(steps[-1], 'close')
        self.assertEqual(steps[:-1], ['cmp', 'sleep', 'cmp', 'count'] + ['sleep', 'cmp', 'cmp', 'count'] * 3 + ['sleep', 'cmp', 'cmp'])
        self.log.unlink()
        # Nothing waits at all: no answer is needed.
        self.assertEqual(self.guard('--close', RUNNING=OLD, SILENT='99').returncode, 0)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'count'])

    def test_a_failed_cleanup_is_tried_again(self):
        self.assertEqual(self.guard('--close', RUNNING=OLD, EXEC_FAIL='3', ROWS='2').returncode, 0)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'close'] + ['sleep', 'cmp', 'cmp', 'close'] * 3)

    def test_a_cleanup_that_never_works_raises_an_alert_until_one_does(self):
        result = self.guard('--close', RUNNING=OLD, EXEC_FAIL='99')
        self.assertEqual(result.returncode, 1); self.assertIn('ERROR: submissions may still wait', result.stderr)
        self.assertIn('check-native-queues.sh deployment.env --close', result.stderr)
        self.assertEqual(self.steps().count('close'), 18); self.assertEqual(self.steps()[-1], 'amtool')
        waited = sum(int(event[1]) for event in self.events() if event[0] == 'sleep')
        self.assertTrue(180 <= waited <= 240, waited)
        alert = self.events()[-1]; self.assertIn('NativeSubmissionsLeftBehind', alert); self.assertIn('severity=critical', alert)
        times = lambda event: [arg.split('=')[1] for arg in event if arg.startswith(('--start', '--end'))]
        self.assertLess(*times(alert))
        self.log.unlink()
        self.assertEqual(self.guard('--close', RUNNING=OLD).returncode, 0)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'close', 'amtool']); self.assertEqual(len(set(times(self.events()[-1]))), 1)
        self.log.unlink()
        self.assertEqual(self.guard('--close', RUNNING=OLD).returncode, 0)
        self.assertEqual(self.steps(), ['cmp', 'sleep', 'cmp', 'close'])

    def test_an_alert_that_cannot_be_sent_is_said(self):
        result = self.guard('--close', RUNNING=OLD, SILENT='99', ROWS='1', ALARM_FAIL='1')
        self.assertEqual(result.returncode, 1); self.assertIn('alert could not be sent', result.stderr)
        self.assertNotIn('close', self.steps())

    def test_a_refused_rollback_changes_nothing_else(self):
        result = self.rollback(ROWS='3', CMP_FAIL='9')
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('did not start', result.stderr)
        self.assertEqual([call for call in self.compose() if not call.startswith('pull')],
                         ['stop --timeout 360 native-grader', 'restart --timeout 360 native-grader', 'start native-grader'])
        self.assertEqual((self.root / 'deployment.env').read_text(), self.current); self.log.unlink()
        # A grader that somebody had stopped on purpose stays stopped.
        self.assertEqual(self.rollback(ROWS='3', CONTAINER='').returncode, 1)
        self.assertEqual([call for call in self.compose() if not call.startswith('pull')], ['stop --timeout 360 native-grader'])

    def test_a_rollback_saves_the_configuration_before_the_grader_stops(self):
        self.assertEqual(self.rollback(INSTALL_FAIL='state/failed-deployment.env').returncode, 1)
        self.assertTrue(all(call.startswith('pull') for call in self.compose()), self.compose())

    def test_a_rollback_interrupted_at_the_check_starts_the_grader_again(self):
        self.target.write_text(self.target.read_text().replace('"', ''))
        script = subprocess.Popen(['bash', str(self.root / 'scripts/rollback.sh')], env={**self.env, 'SLOW': '1'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        # Only the rollback ends. The check stops the grader and is content.
        self.until('sleep'); script.terminate(); self.assertEqual(script.wait(20), 1)
        self.assertEqual(self.compose()[-2:], ['stop --timeout 360 native-grader', 'start native-grader'])
        self.assertNotIn('stop --timeout 30 studio', self.compose())
        self.assertEqual((self.root / 'deployment.env').read_text(), self.current)

    def test_a_release_that_works_is_not_taken_back(self):
        result = self.deploy(LATER=json.dumps([[2, NEW]]), ROWS='0')
        self.assertEqual(result.returncode, 0, result.output)
        self.assertEqual([call.split()[0] for call in self.compose()], ['pull', 'pull', 'up', 'stop', 'up'])
        self.assertEqual((self.root / 'state/current-deployment.env').read_text(), self.current); self.log.unlink()
        # Not even when the connection is lost while old work is closed.
        script = self.deploy(wait=False, LATER=json.dumps([[2, NEW]]), SLOW='1')
        self.until('cmp'); script.stdout.close(); script.stderr.close(); script.terminate(); script.wait(20)
        self.assertEqual(self.compose()[-1], 'up -d --remove-orphans')
        self.assertEqual((self.root / 'deployment.env').read_text(), self.current)

    def test_an_automatic_rollback_that_docker_refuses_still_ends_with_a_grader(self):
        # Third start: the previous release, after the smoke test of the new one failed.
        result = self.deploy(BREAK='smoke.sh', UP_FAIL_FROM='3', LATER=json.dumps([[2, NEW]]))
        self.assertEqual(result.returncode, 1); self.assertIn('did not start completely', result.output)
        self.assertEqual(self.compose()[-5:], ['stop --timeout 360 native-grader', 'up -d --remove-orphans', 'up -d --no-deps native-grader', 'start native-grader', 'start studio'])
        self.assertEqual((self.root / 'deployment.env').read_text(), self.old)
        self.assertEqual(self.steps()[-1], 'amtool'); self.assertNotIn('close', self.steps()); self.log.unlink()
        # The older release has no grader of its own: the one that exists goes on.
        result = self.deploy(old='API_IMAGE=ghcr.io/test/api:old\n', CONTAINER='c', BREAK='smoke.sh', UP_FAIL_FROM='3', RUNNING=NEW)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.compose()[-3:], ['up -d --remove-orphans', 'start native-grader', 'start studio'])

    def test_a_release_that_is_interrupted_restores_the_previous_one(self):
        for how in ('terminated', 'connection lost'):
            with self.subTest(how):
                script = self.deploy(wait=False, SLOW='1', **({'ROWS': '3'} if how == 'connection lost' else {}))
                # The old grader is stopped and the new one does not run yet.
                self.until('sleep')
                if how == 'terminated': script.terminate()
                script.stdout.close(); script.stderr.close()
                self.assertEqual(script.wait(30), 1)
                self.assertEqual(self.compose()[-1], 'up -d --remove-orphans')
                self.assertEqual((self.root / 'deployment.env').read_text(), self.old)
                self.assertEqual(self.steps()[-1], 'close')
                self.assertIn('attempting application rollback', self.recovery()); self.log.unlink()

    def test_an_automatic_rollback_that_must_stop_leaves_the_site_running(self):
        for broken in ('drain-turtle-browser.sh', 'publish-turtle-browser.sh'):
            with self.subTest(broken):
                result = self.deploy(BREAK=broken) if broken.startswith('publish') else self.deploy(BREAK=broken, UP_FAIL='1')
                self.assertEqual(result.returncode, 1)
                self.assertEqual(self.compose()[-2:], ['start native-grader', 'start studio']); self.log.unlink()

    def test_a_rollback_downloads_everything_before_it_stops_anything(self):
        for number, name in ((1, 'studio'), (2, 'native-grader')):
            with self.subTest(name):
                self.assertEqual(self.rollback(PULL_BREAKS=str(number)).returncode, 1)
                calls = self.compose(); self.assertEqual(len(calls), number)
                self.assertTrue(all(call.startswith('pull') for call in calls)); self.assertIn(name, calls[-1])
                self.assertEqual((self.root / 'deployment.env').read_text(), self.current); self.log.unlink()
        self.assertEqual(self.rollback(LATER=json.dumps([[2, OLD]])).returncode, 0)
        self.assertEqual([call.split()[0] for call in self.compose()], ['pull', 'pull', 'stop', 'stop', 'up'])
        self.assertEqual((self.root / 'deployment.env').read_text(), self.target.read_text())

    def test_a_rollback_that_fails_before_the_switch_starts_the_current_release_again(self):
        for broken in ('drain-turtle-browser.sh', 'publish-turtle-browser.sh'):
            with self.subTest(broken):
                result = self.rollback(BREAK=broken)
                self.assertEqual(result.returncode, 1); self.assertIn('before anything was replaced', result.stderr)
                self.assertEqual(self.compose()[-2:], ['start native-grader', 'start studio'])
                self.assertFalse(any(call.startswith('up') for call in self.compose()))
                self.assertEqual((self.root / 'deployment.env').read_text(), self.current); self.log.unlink()

    def test_a_rollback_that_fails_halfway_still_ends_with_a_grader(self):
        # The switch works at the second try.
        result = self.rollback(UP_FAIL='1', RUNNING=NEW, LATER=json.dumps([[2, OLD]]), ROWS='0')
        self.assertEqual(result.returncode, 1); self.assertIn('failed halfway', result.stderr)
        self.assertEqual(self.compose()[-2:], ['up -d --remove-orphans'] * 2); self.assertIn('close', self.steps()); self.log.unlink()
        (self.root / 'deployment.env').write_text(self.current)
        # It never does: the grader that exists starts, and nothing is closed.
        result = self.rollback(UP_FAIL='9')
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.compose()[-4:], ['up -d --remove-orphans', 'up -d --no-deps native-grader', 'start native-grader', 'start studio'])
        self.assertNotIn('close', self.steps()); self.assertEqual(self.steps()[-1], 'amtool')

    def test_every_switch_is_checked_before_and_cleaned_up_after(self):
        deploy, rollback = (SCRIPTS / 'deploy.sh').read_text(), (SCRIPTS / 'rollback.sh').read_text()
        self.assertLess(deploy.index('--wait-timeout'), deploy.index('check-native-queues.sh" "$deployment_env"\n'))
        self.assertIn('check-native-queues.sh" "$deployment_env"\ncompose up -d --remove-orphans\n', deploy)
        self.assertIn('check-native-queues.sh" "$state_dir/previous-deployment.env" --warn || true\n    start_release ||', deploy)
        self.assertIn('scripts/rollback.sh.\\n\' >&2\n    "$script_dir/check-native-queues.sh" "$deployment_env" --close || true\n', deploy)
        self.assertLess(deploy.rindex('"$script_dir/smoke.sh"'), deploy.rindex('--close || true'))
        self.assertLess(rollback.rindex('"$script_dir/smoke.sh"'), rollback.index('check-native-queues.sh" "$previous" --close || true'))


if __name__ == '__main__':
    unittest.main()
