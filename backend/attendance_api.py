"""Authenticated personal classroom reminders."""
import base64
import binascii
import html
import hmac
import json
import os
import re
import secrets
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

try:
    from .admin_api import Fault
    from .study_api import STUDY_APP, _code_hash, _email, smtp_delivery
except ImportError:
    from admin_api import Fault
    from study_api import STUDY_APP, _code_hash, _email, smtp_delivery


SCHEMA = '''
CREATE TABLE IF NOT EXISTS attendance_email(
    user INTEGER PRIMARY KEY,email TEXT NOT NULL,salt TEXT NOT NULL,code_hash TEXT NOT NULL,
    expires INTEGER NOT NULL,verified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS attendance_mail(
    user INTEGER NOT NULL,event TEXT NOT NULL,course TEXT NOT NULL,kind TEXT NOT NULL,
    created INTEGER NOT NULL,state TEXT NOT NULL,PRIMARY KEY(user,event)
);
CREATE INDEX IF NOT EXISTS attendance_mail_course ON attendance_mail(user,course,created);
CREATE INDEX IF NOT EXISTS attendance_mail_created ON attendance_mail(created);
CREATE TABLE IF NOT EXISTS attendance_alert(
    user INTEGER NOT NULL,event TEXT NOT NULL,course TEXT NOT NULL,email TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,created INTEGER NOT NULL,observed INTEGER NOT NULL,expires INTEGER NOT NULL,
    minutes INTEGER NOT NULL,next_at INTEGER,state TEXT NOT NULL,closed INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,position INTEGER,PRIMARY KEY(user,event)
);
CREATE INDEX IF NOT EXISTS attendance_alert_course ON attendance_alert(user,course,closed,created);
CREATE INDEX IF NOT EXISTS attendance_alert_due ON attendance_alert(next_at) WHERE next_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_alert_created ON attendance_alert(created);
CREATE TABLE IF NOT EXISTS attendance_stop(
    user INTEGER NOT NULL,course TEXT NOT NULL,observed INTEGER NOT NULL,PRIMARY KEY(user,course)
);
CREATE INDEX IF NOT EXISTS attendance_stop_observed ON attendance_stop(observed);
CREATE TABLE IF NOT EXISTS attendance_repeat(user INTEGER NOT NULL,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attendance_repeat_created ON attendance_repeat(created);
CREATE INDEX IF NOT EXISTS attendance_repeat_user ON attendance_repeat(user,created);
'''
SUBJECTS = {'start': '开始签到', 'resume': '恢复签到', 'cancel': '取消签到', 'end': '签到结束'}
ALERT_DURATION = 3600
POLL_SECONDS = 5
FEEDBACK_DURATION = 7 * 86400
FEEDBACK_PATH = '/v1/attendance/feedback'
MAX_IMAGE_LENGTH = 500000
MAX_IMAGES = 3
MAX_REPLAY_POSITION = 359999
IMAGE_TYPES = {'jpeg': b'\xff\xd8\xff', 'png': b'\x89PNG\r\n\x1a\n', 'webp': b'RIFF'}
CHOICES = {'ack': ('确认收到', '已确认收到。'), 'false_positive': ('标为误报', '已记录为误报。')}


def _classroom_link(raw, position=None):
    if not isinstance(raw, str) or len(raw) > 360:
        return ''
    try:
        url = urlsplit(raw)
        if url.scheme != 'https':
            return ''
        direct_hosts = ('classroom.zju.edu.cn', 'onlineroom.cmc.zju.edu.cn', 'classroom.hzcu.edu.cn')
        direct_paths = ('/livingpage', '/livingroom', '/videoroom', '/livingroom_alb', '/portalroom')
        if url.netloc == 'classroom.hzcu.edu.cn':
            direct_paths += ('/livingroomnew',)
        interactive_paths = ('/replay',) if position is not None else ('/studentsrs', '/studentsrssimple', '/live')
        if url.netloc in direct_hosts and url.path.rstrip('/') in direct_paths and not url.fragment:
            query, fragment = url.query, ''
        elif (url.path in ('', '/') and url.fragment.partition('?')[0] in interactive_paths
              and url.netloc in ('interactivemeta.cmc.zju.edu.cn', 'interactivemeta.hzcu.edu.cn')):
            fragment, _, query = url.fragment.partition('?')
        else:
            return ''
        params = dict(parse_qsl(query, max_num_fields=16))
        keys = ('course_id', 'sub_id', 'tenant_code')
        clean = urlencode([(key, params[key]) for key in keys if re.fullmatch(r'[0-9]{1,24}', params.get(key, ''))])
        if not clean or 'course_id=' not in clean or 'sub_id=' not in clean:
            return ''
        if position is not None:
            clean += '&' + urlencode({'zy_attendance_t': position})
        return urlunsplit(('https', url.netloc, url.path or '/', '' if fragment else clean, fragment + '?' + clean if fragment else ''))
    except ValueError:
        return ''


def _attendance_identity(course, scope, at, now):
    if (not isinstance(course, str) or not 1 <= len(course) <= 256 or course.startswith('replay:')
            or scope not in ('live', 'replay') or type(at) is not int):
        raise Fault(400, '课程提醒参数无效。', 'attendance_invalid')
    observed = at * 1000 if at < 100000000000 else at
    if not (now - 120) * 1000 <= observed < (now + 121) * 1000:
        raise Fault(400, '课程提醒已过期。', 'attendance_invalid')
    return ('replay:' + course if scope == 'replay' else course), observed


def _valid_position(value):
    return type(value) is int and 0 <= value <= MAX_REPLAY_POSITION


def migrate_attendance(db):
    if 'position' not in {row[1] for row in db.execute('PRAGMA table_info(attendance_alert)')}:
        db.execute('ALTER TABLE attendance_alert ADD COLUMN position INTEGER')


def _attendance_images(images):
    if not isinstance(images, list) or len(images) > MAX_IMAGES:
        raise Fault(400, '课程画面参数无效。', 'attendance_invalid')
    seen, encoded, attachments = set(), [], []
    for image in images:
        if not isinstance(image, str) or len(image) > MAX_IMAGE_LENGTH:
            raise Fault(400, '课程画面过大或格式无效。', 'attendance_invalid')
        header, _, data = image.partition(',')
        match = re.fullmatch(r'data:image/(jpeg|png|webp);base64', header)
        try:
            pixels = base64.b64decode(data, validate=True)
            kind = match[1] if match else ''
            if not kind or not pixels.startswith(IMAGE_TYPES[kind]) or kind == 'webp' and pixels[8:12] != b'WEBP':
                raise ValueError()
        except (ValueError, binascii.Error):
            raise Fault(400, '课程画面格式无效。', 'attendance_invalid') from None
        if pixels in seen:
            continue
        seen.add(pixels)
        encoded.append(image)
        attachments.append((pixels, kind, f'classroom-{len(encoded)}.{"jpg" if kind == "jpeg" else kind}'))
    return encoded, attachments


def feedback_origin():
    return (os.environ.get('PUBLIC_ORIGIN') or 'https://47.77.182.216.sslip.io').rstrip('/')


def _feedback_link(token, choice):
    return feedback_origin() + '/gateway' + FEEDBACK_PATH + '?' + urlencode({'token': token, 'choice': choice})


class AttendanceMixin:
    def attendance_request(self, method, path, user, app, body):
        if app != STUDY_APP:
            raise Fault(403, '课程提醒仅用于上课爽。', 'attendance_app')
        try:
            email = _email(user['email'])
        except Fault:
            raise Fault(409, '账号没有可用的接收邮箱。', 'attendance_email_required') from None
        uid = user['id']
        with self.db(readonly=True) as db:
            verified = bool(db.execute('SELECT 1 FROM study_registrations WHERE user=? AND app=?', (uid, app)).fetchone()
                            or db.execute('SELECT 1 FROM attendance_email WHERE user=? AND email=? AND verified=1', (uid, email)).fetchone())
        if method == 'GET':
            local, domain = email.split('@', 1)
            return 200, {}, {'email': local[:1] + '•••@' + domain, 'verified': verified}
        if method != 'POST':
            raise Fault(405, '请求方式无效。', 'method_not_allowed')
        action = body.get('action')
        if action == 'test' and set(body) == {'action'}:
            return self._attendance_test_mail(uid, email, verified)
        if action == 'verify' and set(body) == {'action', 'code'}:
            return self._attendance_verify(uid, email, body['code'])
        scope = body.get('scope', 'live')
        close_fields = {'action', 'course', 'at'}
        if action == 'close' and close_fields <= set(body) <= close_fields | {'scope', 'position'}:
            course, observed = _attendance_identity(body['course'], scope, body['at'], int(time.time()))
            if 'position' in body and (scope != 'replay' or not _valid_position(body['position'])):
                raise Fault(400, '课程提醒点位无效。', 'attendance_invalid')
            with self.db() as db:
                db.execute('BEGIN IMMEDIATE')
                closed = self._close_attendance(db, uid, course, observed, body.get('position'))
            return 200, {}, {'ok': True, 'state': 'closed' if closed else 'duplicate'}
        event_fields = {'action', 'id', 'course', 'title', 'kind', 'text', 'at'}
        extras = {'source', 'reason', 'context', 'images', 'repeat_minutes', 'url', 'scope', 'position'}
        if action != 'event' or not event_fields <= set(body) <= event_fields | extras:
            raise Fault(400, '课程提醒参数无效。', 'attendance_invalid')
        if not verified:
            raise Fault(409, '请先在课程提醒设置里验证接收邮箱。', 'attendance_email_unverified')
        return self._attendance_event(uid, email, body)

    def _deliver_attendance(self, email, subject, text, attachments=()):
        try:
            deliver = getattr(self, 'attendance_mailer', None) or smtp_delivery()
            deliver(email, subject, text, **({'attachments': attachments} if attachments else {}))
        except Exception:
            raise Fault(502, '邮件服务未确认投递，请检查收件箱。', 'attendance_delivery_unknown') from None

    def _attendance_test_mail(self, user, email, verified):
        self.throttle('attendance:test:' + str(user), 1, 60)
        if verified:
            self._deliver_attendance(email, '上课爽 · 签到提醒测试', '你已成功收到上课爽的签到测试邮件。')
            return 200, {}, {'ok': True, 'state': 'sent'}
        code, salt = f'{secrets.randbelow(1000000):06d}', secrets.token_hex(16)
        with self.db() as db:
            db.execute('INSERT OR REPLACE INTO attendance_email VALUES(?,?,?,?,?,0)',
                       (user, email, salt, _code_hash(email, code, salt), int(time.time()) + 600))
        self._deliver_attendance(email, '上课爽 · 签到提醒邮箱验证码',
                                 '你的签到提醒邮箱验证码是：' + code + '\n\n验证码 10 分钟内有效。')
        return 200, {}, {'ok': True, 'state': 'code_sent'}

    def _attendance_verify(self, user, email, code):
        self.throttle('attendance:verify:' + str(user), 8, 900)
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT * FROM attendance_email WHERE user=? AND email=?', (user, email)).fetchone()
            if (not row or row['verified'] or row['expires'] <= int(time.time()) or not isinstance(code, str)
                    or not re.fullmatch(r'[0-9]{6}', code) or not hmac.compare_digest(row['code_hash'], _code_hash(email, code, row['salt']))):
                raise Fault(400, '验证码无效或已过期。', 'attendance_invalid_code')
            db.execute("UPDATE attendance_email SET verified=1,salt='',code_hash='',expires=0 WHERE user=?", (user,))
        return 200, {}, {'ok': True, 'state': 'verified'}

    def _attendance_event(self, user, email, body):
        event, course, title, kind, text, at = (body[key] for key in ('id', 'course', 'title', 'kind', 'text', 'at'))
        source = body.get('source', 'caption')
        now, scope = int(time.time()), body.get('scope', 'live')
        course, observed = _attendance_identity(course, scope, at, now)
        position = body.get('position')
        if (not isinstance(event, str) or not re.fullmatch(r'[a-zA-Z0-9-]{12,64}', event)
                or not isinstance(title, str) or not 1 <= len(title) <= 120
                or not isinstance(kind, str) or kind not in SUBJECTS
                or not isinstance(text, str) or not 1 <= len(text) <= 220
                or (scope == 'replay' and not _valid_position(position))
                or (scope == 'live' and 'position' in body)
                or source not in ('caption', 'ppt')):
            raise Fault(400, '课程提醒已过期或参数无效。', 'attendance_invalid')
        enhanced = scope == 'replay' or any(key in body for key in ('reason', 'context', 'images', 'repeat_minutes', 'url'))
        reason, context, repeat = body.get('reason', ''), body.get('context', []), body.get('repeat_minutes', 0)
        if (not isinstance(reason, str) or len(reason) > 180 or not isinstance(context, list) or len(context) > 3
                or any(not isinstance(line, str) or len(line) > 160 for line in context)
                or type(repeat) is not int or not 0 <= repeat <= 60):
            raise Fault(400, '课程提醒证据或间隔无效。', 'attendance_invalid')
        images, attachments = _attendance_images(body.get('images', []))
        payload = dict(title=title, kind=kind, text=text, at=observed // 1000, source=source, reason=reason,
                       context=context, images=images, url=_classroom_link(body.get('url', ''), position), position=position)
        opened = enhanced and kind in ('start', 'resume')
        token = secrets.token_urlsafe(24) if enhanced else ''
        if not opened:
            repeat = 0
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT state FROM attendance_mail WHERE user=? AND event=?', (user, event)).fetchone()
            if existing:
                return 200, {}, {'ok': True, 'state': existing['state']}
            if db.execute('SELECT 1 FROM attendance_alert WHERE user=? AND event=?', (user, event)).fetchone():
                return 200, {}, {'ok': True, 'state': 'duplicate'}
            if db.execute('SELECT 1 FROM attendance_stop WHERE user=? AND course=? AND observed>?', (user, course, observed)).fetchone():
                return 200, {}, {'ok': True, 'state': 'duplicate'}
            if kind in ('cancel', 'end') and not self._close_attendance(db, user, course, observed, position):
                return 200, {}, {'ok': True, 'state': 'duplicate'}
            latest = db.execute('SELECT kind,state FROM attendance_mail WHERE user=? AND course=? AND created>? ORDER BY created DESC,rowid DESC LIMIT 1', (user, course, now - 20)).fetchone()
            if opened and db.execute('''SELECT 1 FROM attendance_alert WHERE user=? AND course=? AND closed=0
                                        AND created>? AND (position IS NULL OR expires>=?)''', (user, course, now - 86400, now)).fetchone():
                return 200, {}, {'ok': True, 'state': 'duplicate'}
            if (latest and latest['state'] != 'unknown' and (not opened or kind != 'resume')
                    and (latest['kind'] == kind or {latest['kind'], kind} <= {'start', 'resume'})
                    and not (opened and db.execute('SELECT 1 FROM attendance_alert WHERE user=? AND course=? AND closed=1 AND created>?', (user, course, now - 20)).fetchone())):
                return 200, {}, {'ok': True, 'state': 'duplicate'}
            if self._attendance_mail_count(db, user, now) >= 36:
                db.commit()  # A cancellation still closes its earlier alert when mail is capped.
                raise Fault(429, '已达到今日签到邮件上限。', 'attendance_mail_limit')
            db.execute("INSERT INTO attendance_mail VALUES(?,?,?,?,?,'sending')", (user, event, course, kind, now))
            if enhanced:
                db.execute('''INSERT INTO attendance_alert(user,event,course,email,token,created,observed,expires,minutes,closed,next_at,state,payload,position)
                              VALUES(?,?,?,?,?,?,?,?,?,?,?,'sending',?,?)''',
                           (user, event, course, email, token, now, observed, now + ALERT_DURATION, repeat,
                            int(not opened), now + repeat * 60 if repeat else None,
                            json.dumps(payload, ensure_ascii=False) if repeat else '', position))
        if not self._attendance_can_deliver(user, course, observed, token):
            with self.db() as db:
                db.execute("UPDATE attendance_mail SET state='duplicate' WHERE user=? AND event=? AND state='sending'", (user, event))
            return 200, {}, {'ok': True, 'state': 'duplicate'}
        try:
            self._send_attendance_event(email, payload, token, repeat, attachments)
        except Fault:
            scheduled = False
            with self.db() as db:
                db.execute("UPDATE attendance_mail SET state='unknown' WHERE user=? AND event=? AND state='sending'", (user, event))
                if opened and repeat:
                    due = int(time.time()) + repeat * 60
                    scheduled = bool(db.execute("UPDATE attendance_alert SET state='pending',next_at=? WHERE token=? AND state='sending'", (due, token)).rowcount)
                elif enhanced:
                    db.execute("UPDATE attendance_alert SET state='delivery_unknown',payload='' WHERE token=? AND state='sending'", (token,))
            if scheduled:
                raise Fault(502, '首次邮件投递未确认，网关将按设置的间隔再试。', 'attendance_delivery_unknown') from None
            raise
        with self.db() as db:
            db.execute("UPDATE attendance_mail SET state='sent' WHERE user=? AND event=?", (user, event))
            if enhanced:
                delivered = int(time.time())
                due = delivered + repeat * 60 if repeat else None
                db.execute("UPDATE attendance_alert SET state='pending',expires=?,next_at=? WHERE token=? AND state='sending'",
                           (delivered + ALERT_DURATION, due, token))
        return 200, {}, {'ok': True, 'state': 'sent'}

    def _attendance_can_deliver(self, user, course, observed, token):
        with self.db(readonly=True) as db:
            if db.execute('SELECT 1 FROM attendance_stop WHERE user=? AND course=? AND observed>?', (user, course, observed)).fetchone():
                return False
            return not token or db.execute("SELECT 1 FROM attendance_alert WHERE token=? AND state='sending'", (token,)).fetchone() is not None

    @staticmethod
    def _close_attendance(db, user, course, observed, position=None):
        if position is not None and db.execute('''SELECT 1 FROM attendance_alert WHERE user=? AND course=? AND closed=0
                                                  AND position>? AND expires>=?''', (user, course, position, observed//1000)).fetchone():
            return False
        db.execute('''INSERT INTO attendance_stop VALUES(?,?,?) ON CONFLICT(user,course)
                   DO UPDATE SET observed=max(attendance_stop.observed,excluded.observed)''', (user, course, observed))
        db.execute("""UPDATE attendance_alert SET closed=1,next_at=NULL,payload='',
                   state=CASE WHEN state IN ('pending','sending') THEN 'closed' ELSE state END
                   WHERE user=? AND course=? AND closed=0 AND
                   (CASE WHEN observed<100000000000 THEN observed*1000 ELSE observed END)<=?""", (user, course, observed))
        return True

    @staticmethod
    def _attendance_mail_count(db, user, now):
        cutoff = now - 86400
        first = db.execute("SELECT count(*) FROM attendance_mail WHERE user=? AND created>? AND state<>'duplicate'", (user, cutoff)).fetchone()[0]
        repeated = db.execute('SELECT count(*) FROM attendance_repeat WHERE user=? AND created>?', (user, cutoff)).fetchone()[0]
        return first + repeated

    def _send_attendance_event(self, email, payload, token, repeat, attachments, followup=False):
        evidence = 'PPT 识别文字' if payload['source'] == 'ppt' else '课堂识别字幕'
        label = SUBJECTS[payload['kind']]
        clock = time.strftime('%H:%M:%S', time.gmtime(payload['at'] + 8 * 3600))
        position = payload.get('position')
        lines = [f'课程：{payload["title"]}', f'识别时间：{clock}（北京时间）']
        if position is not None:
            lines.extend(['本邮件来自你开启的录播签到测试。', f'视频点位：{position//3600:02}:{position//60%60:02}:{position%60:02}'])
        lines.append(f'{evidence}：{payload["text"]}')
        if payload['reason']:
            lines.append('AI 判断依据：' + payload['reason'])
        if payload['context']:
            lines.extend(['', '附近字幕', *payload['context']])
        if attachments:
            lines.extend(['', f'附件：本次识别附近的课堂画面 {len(attachments)} 张。'])
        if payload['url']:
            lines.extend(['', '打开课堂：' + payload['url']])
        if token:
            lines.extend(['', '确认收到：' + _feedback_link(token, 'ack'), '标为误报：' + _feedback_link(token, 'false_positive')])
            if repeat:
                lines.append(f'本轮未反馈时每 {repeat} 分钟提醒一次，最长 1 小时。')
        lines.extend(['', '请以课堂通知为准。'])
        subject = '上课爽 · ' + ('录播测试 · ' if position is not None else '') + ('再次提醒 · ' if followup else '') + label
        self._deliver_attendance(email, subject, '\n'.join(lines), attachments)

    def attendance_repeat_due(self, now=None):
        now = int(time.time()) if now is None else now
        with self.db(readonly=True) as db:
            rows = db.execute('SELECT token FROM attendance_alert WHERE next_at<=? ORDER BY next_at LIMIT 12', (now,)).fetchall()
        for row in rows:
            if self.draining:
                break
            token = row['token']
            with self.db() as db:
                db.execute('BEGIN IMMEDIATE')
                alert = db.execute("SELECT * FROM attendance_alert WHERE token=? AND state IN ('pending','sending') AND next_at<=?", (token, now)).fetchone()
                if not alert:
                    continue
                if alert['expires'] + POLL_SECONDS < now:
                    db.execute("UPDATE attendance_alert SET state='expired',next_at=NULL,payload='' WHERE token=?", (token,))
                    continue
                verified = db.execute('''SELECT 1 FROM users u JOIN grants g ON g.user=u.id AND g.app=?
                    WHERE u.id=? AND u.email=? AND (EXISTS(SELECT 1 FROM study_registrations r WHERE r.user=u.id AND r.app=g.app)
                    OR EXISTS(SELECT 1 FROM attendance_email m WHERE m.user=u.id AND m.email=u.email AND m.verified=1))''',
                                      (STUDY_APP, alert['user'], alert['email'])).fetchone()
                if not verified or self._attendance_mail_count(db, alert['user'], now) >= 36:
                    db.execute("UPDATE attendance_alert SET state='closed',next_at=NULL,payload='' WHERE token=?", (token,))
                    continue
                due = now + alert['minutes'] * 60
                if due > alert['expires']:
                    db.execute("UPDATE attendance_alert SET state='pending',next_at=NULL,payload='' WHERE token=?", (token,))
                else:
                    db.execute("UPDATE attendance_alert SET state='pending',next_at=? WHERE token=?", (due, token))
                db.execute('INSERT INTO attendance_repeat VALUES(?,?)', (alert['user'], now))
            with self.db(readonly=True) as db:
                if not db.execute("SELECT 1 FROM attendance_alert WHERE token=? AND state='pending' AND closed=0", (token,)).fetchone():
                    continue
            payload = json.loads(alert['payload'])
            _, attachments = _attendance_images(payload['images'])
            try:
                self._send_attendance_event(alert['email'], payload, token, alert['minutes'], attachments, followup=True)
            except Fault:
                continue  # SMTP acceptance can be ambiguous. Keep the normal interval.
            with self.db() as db:
                db.execute("UPDATE attendance_mail SET state='sent' WHERE user=? AND event=? AND state IN ('sending','unknown')",
                           (alert['user'], alert['event']))

    def attendance_cleanup(self):
        now = int(time.time())
        with self.db() as db:
            db.execute("UPDATE attendance_alert SET state='expired',next_at=NULL,payload='' WHERE expires<? AND state IN ('pending','sending')", (now - POLL_SECONDS,))
            db.execute('DELETE FROM attendance_alert WHERE created<?', (now - FEEDBACK_DURATION,))
            db.execute('DELETE FROM attendance_stop WHERE observed<?', ((now - 86400) * 1000,))
            db.execute('DELETE FROM attendance_mail WHERE created<?', (now - 86400,))
            db.execute('DELETE FROM attendance_repeat WHERE created<?', (now - 86400,))

    def attendance_feedback(self, method, fields):
        token, choice = fields.get('token', ''), fields.get('choice', '')
        def page(status, message, form=False):
            button = (f'<form method="post" action="feedback"><input type="hidden" name="token" value="{html.escape(token)}">'
                      f'<input type="hidden" name="choice" value="{choice}"><button>提交</button></form>') if form else ''
            body = f'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>上课爽 · 课堂提醒反馈</title><main><h1>课堂提醒反馈</h1><p>{message}</p>{button}</main></html>'
            return status, {'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
                            'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}, body.encode()
        if choice not in CHOICES or not re.fullmatch(r'[A-Za-z0-9_-]{32}', token):
            return page(404, '这条反馈链接无效或已过期。')
        cutoff = int(time.time()) - FEEDBACK_DURATION
        if method == 'POST':
            with self.db() as db:
                db.execute("UPDATE attendance_alert SET state=?,next_at=NULL,payload='' WHERE token=? AND created>=? AND state NOT IN ('ack','false_positive')", (choice, token, cutoff))
                row = db.execute('SELECT state FROM attendance_alert WHERE token=? AND created>=?', (token, cutoff)).fetchone()
        else:
            with self.db(readonly=True) as db:
                row = db.execute('SELECT state FROM attendance_alert WHERE token=? AND created>=?', (token, cutoff)).fetchone()
        if not row:
            return page(404, '这条反馈链接无效或已过期。')
        if row['state'] in CHOICES:
            return page(200, CHOICES[row['state']][1] + ' 本轮邮件提醒已停止。')
        return page(200, CHOICES[choice][0] + '后，本轮邮件提醒将停止。', form=True)
