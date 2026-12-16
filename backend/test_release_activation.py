import shlex
import unittest

from .release_activation import GATEWAY, RELEASE_LABEL, activate_gateway


class ReleaseActivationTests(unittest.TestCase):
    def setUp(self):
        self.containers = {GATEWAY: ('previous-id', None)}
        self.bytes = 'old code and env'
        self.steps = []

    def docker(self, command):
        _, action, *args = shlex.split(command)
        self.steps.append((action, args))
        if action == 'ps':
            match = self.containers.get(GATEWAY)
            if not match or any(arg.startswith('label=') and arg.split('=', 1)[1] != match[1] for arg in args):
                return ''
            return match[0]
        if action == 'rename':
            key = next(name for name, container in self.containers.items() if container[0] == args[0])
            self.containers[args[1]] = self.containers.pop(key)
        if action == 'rm':
            self.assertEqual(self.containers[GATEWAY][0], args[-1])
            del self.containers[GATEWAY]
        return ''

    def activate(self, install=None, verify=None):
        def publish():
            self.assertNotIn(GATEWAY, self.containers)
            self.bytes = 'new code and env'
            if install:
                install()

        def start_candidate():
            self.containers[GATEWAY] = ('candidate-id', RELEASE_LABEL + '=this-release')

        def restore():
            self.assertNotIn(GATEWAY, self.containers)
            self.bytes = 'old code and env'

        def check_previous():
            self.assertEqual(self.containers[GATEWAY][0], 'previous-id')
            self.assertEqual(self.bytes, 'old code and env')
            self.steps.append(('healthy', []))

        return activate_gateway(self.docker, previous_id='previous-id', parked_name='parked',
                                release_tag='this-release', install_files=publish,
                                start_candidate=start_candidate, verify_candidate=verify or (lambda: 'verified'),
                                restore_files=restore, verify_restored=check_previous)

    def test_success_parks_old_container_until_public_checks_finish(self):
        self.assertEqual(self.activate(), 'verified')
        self.assertEqual(self.containers[GATEWAY][0], 'candidate-id')
        self.assertEqual(self.containers['parked'][0], 'previous-id')
        self.assertEqual(self.bytes, 'new code and env')

    def test_verification_failure_discards_only_this_candidate_and_restores_old_gateway(self):
        def fail():
            raise ValueError('public artifact differs')

        with self.assertRaisesRegex(RuntimeError, 'restored and is healthy') as result:
            self.activate(verify=fail)
        self.assertIsInstance(result.exception.__cause__, ValueError)
        self.assertIn(('rm', ['-f', 'candidate-id']), self.steps)
        self.assertEqual(self.steps[-1][0], 'healthy')

    def test_partial_publish_restores_files_without_starting_candidate(self):
        def fail():
            raise OSError('second rename failed')

        with self.assertRaisesRegex(RuntimeError, 'restored and is healthy'):
            self.activate(install=fail)
        self.assertNotIn('rm', [step for step, _ in self.steps])
        self.assertEqual(self.steps[-1][0], 'healthy')

    def test_rollback_leaves_a_container_owned_by_another_release_alone(self):
        def fail():
            self.containers[GATEWAY] = ('another-id', RELEASE_LABEL + '=another-release')
            raise ValueError('lost ownership')

        with self.assertRaisesRegex(RuntimeError, 'activation and rollback failed'):
            self.activate(verify=fail)
        self.assertEqual(self.containers[GATEWAY][0], 'another-id')
        self.assertNotIn('rm', [step for step, _ in self.steps])
