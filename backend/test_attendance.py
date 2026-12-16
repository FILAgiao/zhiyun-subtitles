import os
import re
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Thread
from pathlib import Path
from urllib.parse import urlsplit
from urllib.error import HTTPError
from urllib.request import urlopen, Request
from unittest.mock import patch

from .admin_api import Fault
from .attendance_api import _classroom_link
from .server import Gateway, make_server


class AttendanceMailTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.gateway = Gateway(Path(self.directory.name) / 'gateway.db')
        self.gateway.add_user('attendee@example.test', 'attendance-test', 'zhiyun-subtitles')
        self.outbox = []
        self.gateway.attendance_mailer = lambda *message, **extra: self.outbox.append((*message, extra))
        self.headers = {'X-App-Id': 'zhiyun-subtitles'}
        _, _, login = self.gateway.handle('POST', '/v1/auth/login', self.headers,
                                          {'email': 'attendee@example.test', 'password': 'attendance-test'}, 'test')
        self.headers['Authorization'] = 'Bearer ' + login['token']

    def call(self, body=None):
        return self.gateway.handle('GET' if body is None else 'POST', '/v1/attendance/mail',
                                   self.headers, {} if body is None else body, 'test')[2]

    def event(self, kind='start', suffix='1111', **extra):
        return {'action': 'event', 'id': 'attendance-test-' + suffix, 'course': 'live-session',
                'title': 'Test lecture', 'kind': kind, 'text': 'Synthetic teacher cue', 'at': int(time.time()), **extra}

    def verify_email(self):
        self.assertEqual(self.call({'action': 'test'})['state'], 'code_sent')
        code = re.search(r'[0-9]{6}', self.outbox[-1][2]).group()
        self.assertEqual(self.call({'action': 'verify', 'code': code})['state'], 'verified')

    def test_hzcu_links_keep_campus_and_lesson_without_session_data(self):
        query = '?course_id=83&sub_id=16&tenant_code=21'
        room = 'https://classroom.hzcu.edu.cn/livingroomnew' + query
        interactive = 'https://interactivemeta.hzcu.edu.cn/#/studentsrs' + query
        self.assertEqual(_classroom_link(room + '&session=private'), room)
        self.assertEqual(_classroom_link(room, 24), room + '&zy_attendance_t=24')
        self.assertEqual(_classroom_link(interactive), interactive)
        self.assertEqual(_classroom_link(interactive, 24), '')
        self.assertEqual(_classroom_link(room.replace('.cn/', '.cn.example.test/')), '')
        self.assertEqual(_classroom_link(room.replace('/livingroomnew', '/coursepage')), '')
        simple = interactive.replace('/studentsrs', '/studentsrssimple')
        self.assertEqual(_classroom_link(simple), simple)
        self.assertEqual(_classroom_link(simple, 24), '')
        alias = 'https://onlineroom.cmc.zju.edu.cn/videoroom' + query
        self.assertEqual(_classroom_link(alias, 24), alias + '&zy_attendance_t=24')
        self.assertEqual(_classroom_link(alias.replace('/videoroom', '/portalroom').split('&')[0]), '')

    def test_verification_idempotency_and_reversal(self):
        self.assertEqual(self.call(), {'email': 'a•••@example.test', 'verified': False})
        with self.assertRaises(Fault):
            self.call(self.event())
        self.verify_email()
        self.assertEqual(self.call()['verified'], True)
        self.assertEqual(self.call(self.event('cancel'))['state'], 'sent')
        self.assertEqual(self.call(self.event('cancel'))['state'], 'sent')
        self.assertEqual(self.call(self.event('cancel', '2222'))['state'], 'duplicate')
        self.assertEqual(self.call(self.event('resume', '3333'))['state'], 'sent')
        self.assertEqual([mail[0] for mail in self.outbox], ['attendee@example.test'] * 3)
        self.assertIn('恢复签到', self.outbox[-1][1])

    def test_no_recipient_override_or_stale_event(self):
        self.verify_email()
        for payload in (self.event(recipient='other@example.test'), self.event(at=int(time.time())-300)):
            with self.assertRaises(Fault):
                self.call(payload)
        self.assertEqual(len(self.outbox), 1)

    def test_ppt_evidence_is_labeled_and_uses_the_same_deduplication(self):
        self.verify_email()
        with self.assertRaises(Fault):
            self.call(self.event(source='unknown'))
        self.assertEqual(self.call(self.event(source='ppt'))['state'], 'sent')
        self.assertIn('PPT 识别文字：Synthetic teacher cue', self.outbox[-1][2])
        self.assertEqual(self.call(self.event(suffix='2222'))['state'], 'duplicate')
        self.assertEqual(len(self.outbox), 2)

    def test_evidence_and_feedback_control_persistent_repeats(self):
        self.enterContext(patch.dict(os.environ, {'PUBLIC_ORIGIN': '', 'ALLOWED_ORIGINS': ''}))
        self.verify_email()
        picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII='
        event = self.event(source='ppt', reason='课件明确显示手势签到。', context=['附近字幕'],
                           repeat_minutes=5, images=[picture, picture],
                           url='https://classroom.zju.edu.cn/livingroom?course_id=93&sub_id=18&unrelated=hidden')
        self.assertEqual(self.call(event)['state'], 'sent')
        _, _, content, extras = self.outbox[-1]
        self.assertIn('AI 判断依据：课件明确显示手势签到。', content)
        self.assertIn('附近字幕', content)
        self.assertIn('打开课堂：https://classroom.zju.edu.cn/livingroom?course_id=93&sub_id=18', content)
        self.assertNotIn('unrelated', content)
        self.assertEqual(len(extras['attachments']), 1)
        self.assertEqual(extras['attachments'][0][1:], ('png', 'classroom-1.png'))
        with self.gateway.db(readonly=True) as db:
            alert = db.execute('SELECT token,next_at FROM attendance_alert').fetchone()
        self.assertEqual(self.gateway.attendance_feedback('GET', {'token': alert['token'], 'choice': 'ack'})[0], 200)
        self.gateway.attendance_repeat_due(alert['next_at'] - 1)
        self.assertEqual(len(self.outbox), 2)
        # A restarted service still sees the due event, and only one sweep claims it.
        restarted = Gateway(self.gateway.path)
        restarted.attendance_mailer = self.gateway.attendance_mailer
        restarted.attendance_repeat_due(alert['next_at'])
        self.gateway.attendance_repeat_due(alert['next_at'])
        self.assertEqual(len(self.outbox), 3)
        self.assertIn('再次提醒', self.outbox[-1][1])
        self.assertEqual(self.outbox[-1][3], extras)

        server = make_server(self.gateway, port=0)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            target = urlsplit(next(line.split('：', 1)[1] for line in content.splitlines() if line.startswith('标为误报：')))
            address = f'http://127.0.0.1:{server.server_port}' + target.path.removeprefix('/gateway') + '?' + target.query
            with urlopen(address) as response:
                self.assertIn('提交', response.read().decode())
                self.assertEqual(response.headers['Referrer-Policy'], 'no-referrer')
            headers = {'Content-Type': 'application/x-www-form-urlencoded', 'Origin': 'null'}
            form_url = address.partition('?')[0]
            with self.assertRaises(HTTPError) as rejected:
                urlopen(Request(form_url, data=target.query.encode(), headers=headers))
            self.assertEqual(rejected.exception.code, 403)
            rejected.exception.close()
            req = Request(form_url, data=target.query.encode(), headers={
                **headers, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate'})
            with urlopen(req) as response:
                self.assertIn('已记录为误报', response.read().decode())
            req = Request(form_url, data=target.query.encode(), headers={
                **headers, 'Origin': f'{target.scheme}://{target.netloc}'})
            with urlopen(req) as response:
                self.assertIn('已记录为误报', response.read().decode())
        finally:
            server.shutdown()
            worker.join()
            server.server_close()
        restarted.attendance_repeat_due(alert['next_at'] + 300)
        with self.gateway.db(readonly=True) as db:
            self.assertEqual(tuple(db.execute('SELECT state,next_at,payload FROM attendance_alert').fetchone()), ('false_positive', None, ''))
        self.assertEqual(len(self.outbox), 3)

    def test_one_course_round_across_tabs_and_close_allows_a_new_round(self):
        self.verify_email()
        event = self.event(reason='确认正在签到', repeat_minutes=1)
        self.assertEqual(self.call(event)['state'], 'sent')
        self.assertEqual(self.call(dict(event, id='attendance-new-id'))['state'], 'duplicate')
        with self.gateway.db(readonly=True) as db:
            first = db.execute('SELECT token,next_at FROM attendance_alert').fetchone()
        self.gateway.attendance_feedback('POST', {'token': first['token'], 'choice': 'ack'})
        self.gateway.attendance_repeat_due(first['next_at'] + 10)
        self.assertEqual(len(self.outbox), 2)
        self.assertEqual(self.call(dict(event, id='attendance-still-same'))['state'], 'duplicate')
        self.assertEqual(self.call({'action': 'close', 'course': event['course'], 'at': event['at']})['state'], 'closed')
        self.assertEqual(self.call(dict(event, id='attendance-second-round', kind='resume'))['state'], 'sent')
        with self.gateway.db(readonly=True) as db:
            self.assertEqual([tuple(row) for row in db.execute('SELECT closed,state FROM attendance_alert ORDER BY rowid')], [(1, 'ack'), (0, 'pending')])
        self.assertEqual(self.call(self.event('end', 'end-event', reason='已结束'))['state'], 'sent')
        self.gateway.attendance_repeat_due(first['next_at'] + 20)
        self.assertEqual(len(self.outbox), 4)

    def test_invalid_attachments_are_rejected_and_expired_delivery_is_skipped(self):
        self.verify_email()
        for images in (['data:image/svg+xml;base64,AAAA'], ['data:image/jpeg;base64,AAAA'], ['a'] * 4):
            with self.assertRaises(Fault):
                self.call(self.event(images=images))
        self.assertEqual(self.call(self.event(reason='正在签到', repeat_minutes=5))['state'], 'sent')
        with self.gateway.db(readonly=True) as db:
            expires = db.execute('SELECT expires FROM attendance_alert').fetchone()['expires']
        self.gateway.attendance_repeat_due(expires + 6)
        self.assertEqual(len(self.outbox), 2)
        with self.gateway.db(readonly=True) as db:
            self.assertEqual(tuple(db.execute('SELECT state,next_at,payload FROM attendance_alert').fetchone()), ('expired', None, ''))

    def test_unconfirmed_first_delivery_waits_for_the_configured_retry(self):
        self.verify_email()
        mailer = self.gateway.attendance_mailer
        event = self.event(reason='课件显示正在签到', repeat_minutes=7)

        def unavailable(*args, **kwargs):
            raise OSError('SMTP temporarily unavailable')

        self.gateway.attendance_mailer = unavailable
        with self.assertRaises(Fault) as error:
            self.call(event)
        self.assertIn('按设置的间隔再试', error.exception.message)
        with self.gateway.db(readonly=True) as db:
            due = db.execute('SELECT next_at FROM attendance_alert').fetchone()['next_at']
        self.gateway.attendance_mailer = mailer
        self.gateway.attendance_repeat_due(due - 1)
        self.assertEqual(len(self.outbox), 1)
        self.gateway.attendance_repeat_due(due)
        self.assertIn('再次提醒', self.outbox[-1][1])
        self.assertEqual(len(self.outbox), 2)
        self.assertEqual(self.call(event)['state'], 'sent')

    def test_close_after_insert_suppresses_an_initial_email_before_smtp(self):
        self.verify_email()
        event = self.event(at=int(time.time() * 1000) - 100, reason='课堂提示签到', repeat_minutes=5)
        ready, closed = Event(), Event()
        real_check = self.gateway._attendance_can_deliver

        def check(*args):
            ready.set()
            self.assertTrue(closed.wait(10))
            return real_check(*args)

        with patch.object(self.gateway, '_attendance_can_deliver', side_effect=check), ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(self.call, event)
            try:
                self.assertTrue(ready.wait(10))
                self.assertEqual(self.call({'action': 'close', 'course': event['course'], 'at': event['at'] + 1})['state'], 'closed')
            finally:
                closed.set()
            self.assertEqual(future.result(timeout=10)['state'], 'duplicate')
        self.gateway.attendance_repeat_due(event['at'] // 1000 + 310)
        self.assertEqual(len(self.outbox), 1, 'only the verification mail was sent')
        with self.gateway.db(readonly=True) as db:
            uid = db.execute('SELECT id FROM users').fetchone()['id']
            self.assertEqual(self.gateway._attendance_mail_count(db, uid, int(time.time())), 0)

    def test_replay_uses_the_same_delivery_flow_with_an_independent_round(self):
        self.verify_email()
        at = int(time.time() * 1000) - 1000
        live = self.event(at=at, repeat_minutes=7)
        replay = self.event(suffix='replay', at=at, scope='replay', position=3723, repeat_minutes=5,
                            reason='当前画面明确展示签到', url='https://classroom.zju.edu.cn/livingpage?course_id=97&sub_id=2&zy_attendance_t=999&other=ignore')
        self.assertEqual(self.call(live)['state'], 'sent')
        self.assertEqual(self.call(replay)['state'], 'sent')
        self.assertEqual(self.call(dict(replay, id='attendance-replay-new-tab'))['state'], 'duplicate')
        last = self.outbox[-1]
        self.assertIn('录播测试', last[1])
        self.assertIn('视频点位：01:02:03', last[2])
        self.assertIn('https://classroom.zju.edu.cn/livingpage?course_id=97&sub_id=2&zy_attendance_t=3723', last[2])
        self.assertNotIn('other=ignore', last[2])
        close = {'action': 'close', 'course': replay['course'], 'at': at + 100, 'scope': 'replay'}
        self.assertEqual(self.call(dict(close, position=75))['state'], 'duplicate')
        self.assertEqual(self.call(dict(replay, kind='end', id='attendance-replay-old-end', position=75, at=at+100))['state'], 'duplicate')
        with self.gateway.db(readonly=True) as db:
            due = db.execute('SELECT next_at FROM attendance_alert WHERE position=3723').fetchone()['next_at']
        self.gateway.attendance_repeat_due(due)
        self.assertIn('录播测试 · 再次提醒', self.outbox[-1][1])
        self.assertEqual(self.call(dict(close, position=3800))['state'], 'closed')
        self.assertEqual(self.call(dict(replay, id='attendance-replay-late-request'))['state'], 'duplicate')
        with self.gateway.db(readonly=True) as db:
            self.assertEqual([tuple(row) for row in db.execute('SELECT closed,position FROM attendance_alert ORDER BY rowid')], [(0, None), (1, 3723)])

    def test_worker_recovers_an_initial_send_interrupted_before_smtp_result(self):
        self.verify_email()
        event = self.event(repeat_minutes=5)
        self.assertEqual(self.call(event)['state'], 'sent')
        with self.gateway.db() as db:
            db.execute("UPDATE attendance_alert SET state='sending'")
            db.execute("UPDATE attendance_mail SET state='sending'")
            due = db.execute('SELECT next_at FROM attendance_alert').fetchone()['next_at']
        restarted = Gateway(self.gateway.path)
        restarted.attendance_mailer = self.gateway.attendance_mailer
        restarted.attendance_repeat_due(due)
        self.assertEqual(len(self.outbox), 3)
        self.assertIn('再次提醒', self.outbox[-1][1])
        self.assertEqual(self.call(event)['state'], 'sent')
