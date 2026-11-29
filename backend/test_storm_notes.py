import json
import threading
import time
import unittest

from backend import test_server as fixture
from backend.analytics_api import day_of
from backend.server import Gateway
from backend.storm_notes import NOTE_PATH, STATUS_PATH


class StormNotesTests(unittest.TestCase):
    setUp = fixture.Tests.setUp
    call = fixture.Tests.call
    fails = fixture.Tests.fails

    def upstream(self, url, headers, body):
        self.events.append(body)
        self.release.wait(3)
        result = {'summary': '老师解释了学习率。', 'paragraphs': [
            {'text': '学习率决定步长。', 'cues': [2 if self.invalid else 1]},
        ]}
        return 200, {}, {'status': 'completed', 'output': [
            {'content': [{'type': 'output_text', 'text': json.dumps(result, ensure_ascii=False)}]},
        ], 'usage': {'input_tokens': 90, 'output_tokens': 30, 'total_tokens': 120}}

    def prepare(self):
        self.invalid = False
        self.release = threading.Event()
        self.addCleanup(lambda: self.gateway.wait_for_drain(3))
        self.addCleanup(self.release.set)
        self.input = {'lesson': 'course-a/sub-1', 'page': '1:54.0', 'terms': '学习率',
                      'cues': ['就是那个，学习率决定步长。']}
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=1 WHERE user=1')

    def await_state(self, task, target):
        for _ in range(100):
            data = self.call(STATUS_PATH, {'id': task})[2]
            if data['state'] == target:
                return data
            time.sleep(.02)
        self.fail(f'{task} did not reach {target}')

    def test_single_settlement_uses_ai_limit_and_survives_restart(self):
        self.prepare()
        self.assertEqual(self.call(NOTE_PATH, self.input | {'generate': False})[2]['state'], 'missing')
        status, _, job = self.call(NOTE_PATH, self.input)
        self.assertEqual(status, 202)
        self.assertEqual(self.call(NOTE_PATH, self.input)[2], job)
        self.fails(429, lambda: self.call('/v1/ark/responses', self.question))
        self.release.set()
        completed = self.await_state(job['id'], 'complete')
        self.assertEqual(completed['note']['paragraphs'][0]['cues'], [1])
        self.assertEqual(len(self.events), 1)
        usage = self.call('/v1/me', method='GET')[2]['usage']
        self.assertEqual((usage['requests'], usage['storm_pages'], usage['total_tokens']), (1, 1, 120))
        copy = Gateway(self.gateway.path, self.upstream)
        self.assertEqual(copy.handle('POST', NOTE_PATH, self.headers, self.input, 'local')[2], completed)
        self.assertEqual(len(self.events), 1)
        report = self.gateway.analytics_overview('zhiyun-subtitles', day_of(time.time()), day_of(time.time()))
        self.assertEqual(report['summary']['completed_storm_calls'], 1)
        self.assertEqual(report['trend'][0]['completed_ai_calls'], 1)
        self.assertEqual(self.gateway.history()['calls'][0]['feature'], 'storm_reading')
        copy.add_user('b@example.test','other-test-password','zhiyun-subtitles',1,0)
        basic = {'X-App-Id': 'zhiyun-subtitles'}
        second = copy.handle('POST', '/v1/auth/login', basic, {
            'email':'b@example.test','password':'other-test-password',
        }, 'local')[2]['token']
        other = copy.handle('POST', STATUS_PATH, basic | {'Authorization': 'Bearer '+second},
                            {'id':job['id']}, 'local')[2]
        self.assertEqual(other['state'], 'missing')

    def test_invalid_references_release_allowance_and_keep_admin_attempt(self):
        self.prepare()
        self.invalid = True
        self.release.set()
        job = self.call(NOTE_PATH, self.input)[2]
        self.await_state(job['id'], 'failed')
        usage = self.call('/v1/me', method='GET')[2]['usage']
        self.assertEqual((usage['requests'], usage['storm_pages']), (0, 0))
        call = self.gateway.history()['calls'][0]
        self.assertEqual((call['state'], call['total_tokens']), ('released', 120))
        self.invalid = False
        self.assertEqual(self.call(NOTE_PATH, self.input)[2]['id'], job['id'])
        self.await_state(job['id'], 'complete')
        report = self.gateway.analytics_overview('zhiyun-subtitles', day_of(time.time()), day_of(time.time()))
        self.assertEqual((report['summary']['completed_storm_calls'], report['summary']['failed_storm_calls']), (1, 1))
