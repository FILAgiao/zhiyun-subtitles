import json
import threading
import time
import unittest

from backend import test_server as fixture
from backend.analytics_api import day_of
from backend.server import Gateway
from backend.storm_notes import DELETE_PATH, NOTE_FORMAT, NOTE_PATH, PAGES_PATH, STATUS_PATH, stable_hash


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
        content = json.loads(body['input'][-1]['content'])
        if 'pages' in content:
            result = {'pages':[
                {'page':entry['page'], 'summary':f"第 {entry['page']} 页的概括",
                 'paragraphs':[{'text':entry['cues'][0][1],
                                'cues':[2 if self.invalid and entry['page']==2 else 1]}]}
                for entry in reversed(content['pages'])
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
        prompt = self.events[0]['input'][0]['content']
        self.assertIn('最多 24 个字', prompt)
        self.assertIn('省去「本页讲什么」「本页说明」「说明了」', prompt)
        self.assertIn('Markdown 的 **加粗**', prompt)
        self.assertIn('普通整理的正文写成 Markdown 纲要', prompt)
        self.assertIn('每个 paragraphs 项只收纳一个小主题及其字幕引用', prompt)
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
        failed = self.await_state(job['id'], 'failed')
        self.assertEqual(failed['error'], '模型的原字幕引用编号无效，可以重试。')
        usage = self.call('/v1/me', method='GET')[2]['usage']
        self.assertEqual((usage['requests'], usage['storm_pages']), (0, 0))
        call = self.gateway.history()['calls'][0]
        self.assertEqual((call['state'], call['total_tokens']), ('released', 120))
        self.invalid = False
        self.assertEqual(self.call(NOTE_PATH, self.input)[2]['id'], job['id'])
        self.await_state(job['id'], 'complete')
        report = self.gateway.analytics_overview('zhiyun-subtitles', day_of(time.time()), day_of(time.time()))
        self.assertEqual((report['summary']['completed_storm_calls'], report['summary']['failed_storm_calls']), (1, 1))

    def test_delete_is_owner_scoped_and_preserves_usage(self):
        self.prepare()
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=4 WHERE user=1')
        first = self.call(NOTE_PATH, self.input)[2]['id']
        self.fails(409, lambda: self.call(DELETE_PATH, {'id':first}))
        self.release.set()
        self.await_state(first, 'complete')
        other_input = self.input | {'page':'2:62.0'}
        second = self.call(NOTE_PATH, other_input)[2]['id']
        self.await_state(second, 'complete')
        self.gateway.add_user('b@example.test','other-test-password','zhiyun-subtitles',1,0)
        basic = {'X-App-Id':'zhiyun-subtitles'}
        token = self.gateway.handle('POST','/v1/auth/login',basic,
                                    {'email':'b@example.test','password':'other-test-password'},'local')[2]['token']
        self.gateway.handle('POST',DELETE_PATH,basic | {'Authorization':'Bearer '+token}, {'id':first},'local')
        self.assertEqual(self.call(STATUS_PATH, {'id':first})[2]['state'], 'complete')
        self.fails(400, lambda: self.call(DELETE_PATH, {'id':'bad'}))
        for _ in range(2):
            self.assertEqual(self.call(DELETE_PATH, {'id':first})[2], {'id':first,'state':'missing'})
        copy = Gateway(self.gateway.path, self.upstream)
        page_key = stable_hash([self.input['lesson'],self.input['page'],self.input['cues']])
        self.assertEqual(copy.handle('POST',PAGES_PATH,self.headers,{'pages':[page_key]},'local')[2], {'pages':{}})
        self.assertEqual(self.call(NOTE_PATH, self.input | {'generate':False})[2]['state'], 'missing')
        self.assertEqual(self.call(STATUS_PATH, {'id':second})[2]['state'], 'complete')
        self.assertEqual(self.call('/v1/me', method='GET')[2]['usage']['storm_pages'], 2)
        regenerated = self.call(NOTE_PATH, self.input)[2]['id']
        self.await_state(regenerated, 'complete')

    def test_default_and_prompt_revisions_survive_edits_and_reuses(self):
        self.prepare()
        self.release.set()
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=5 WHERE user=1')
        preset = self.call('/v1/prompts/save', {'label':'我的复习稿','prompt':'用条理清楚的复习口吻。','revision':0})[2]
        selection = {'scope':'personal','id':preset['id'],'revision':1}
        plain = self.await_state(self.call(NOTE_PATH, self.input)[2]['id'], 'complete')
        with self.gateway.db() as db:
            db.execute("UPDATE storm_notes SET page_key='' WHERE id=?", (plain['id'],))
        self.assertEqual(self.call(NOTE_PATH, self.input | {'generate':False})[2]['id'], plain['id'])
        first = self.await_state(self.call(NOTE_PATH, self.input | {'preset':selection})[2]['id'], 'complete')
        self.assertIn('用条理清楚的复习口吻', self.events[-1]['input'][0]['content'])
        self.assertNotIn('普通整理的正文写成 Markdown 纲要', self.events[-1]['input'][0]['content'])
        self.assertNotEqual(first['id'], plain['id'])
        self.assertEqual(self.call(NOTE_PATH, self.input | {'terms':'新 OCR 术语'})[2]['id'], plain['id'])
        self.assertEqual(self.call(NOTE_PATH, self.input | {'preset':selection})[2]['id'], first['id'])
        improved_input = self.input | {'preset':selection, 'format':'reading-v2'}
        self.assertEqual(self.call(NOTE_PATH, improved_input | {'generate':False})[2]['state'], 'missing')
        improved = self.await_state(self.call(NOTE_PATH, improved_input)[2]['id'], 'complete')
        self.assertNotEqual(improved['id'], first['id'])
        self.assertEqual(improved['label'], '我的复习稿 · v1 · 新版')
        self.assertEqual(self.call(NOTE_PATH, improved_input)[2]['id'], improved['id'])
        self.call('/v1/prompts/save', {'id':preset['id'],'label':'我的复习稿','prompt':'换一种说明方式。','revision':1})
        self.fails(409, lambda:self.call(NOTE_PATH,self.input | {'preset':selection}))
        second = self.await_state(self.call(NOTE_PATH, self.input | {'preset':selection | {'revision':2}})[2]['id'], 'complete')
        self.call('/v1/prompts/delete', {'id':preset['id'],'revision':2})
        key = stable_hash([self.input[field] for field in ('lesson','page','cues')])
        versions = self.call(PAGES_PATH, {'pages':[key]})[2]['pages'][key]
        self.assertEqual({row['id'] for row in versions}, {plain['id'],first['id'],improved['id'],second['id']})
        self.assertEqual(self.call(STATUS_PATH, {'id':first['id']})[2]['label'],'我的复习稿 · v1')
        self.assertEqual(self.call('/v1/me', method='GET')[2]['usage']['requests'],4)

    def test_short_drama_and_personal_style_reach_model_without_outline_rules(self):
        self.prepare()
        self.release.set()
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=8 WHERE user=1')
            db.execute('''INSERT INTO prompt_templates(app,owner,id,label,prompt,revision,enabled,updated)
                VALUES('zhiyun-subtitles',0,'short-drama','短剧模式',?,1,1,0)''',
                ('用角色「同学甲」「同学乙」对话，写出提问、误会和解答。',))
        personal_text = '用反向采访整理，用「提问：」「回答：」开头。'
        personal = self.call('/v1/prompts/save', {'label':'采访', 'prompt':personal_text, 'revision':0})[2]
        drama = {'scope':'official', 'id':'short-drama', 'revision':1}
        interview = {'scope':'personal', 'id':personal['id'], 'revision':1}
        plain = self.await_state(self.call(NOTE_PATH, self.input)[2]['id'], 'complete')
        legacy = self.await_state(self.call(NOTE_PATH, self.input | {'preset':drama,'format':'reading-v2'})[2]['id'], 'complete')
        prior_input = self.input | {'preset':drama,'format':'reading-v3'}
        prior = self.await_state(self.call(NOTE_PATH, prior_input)[2]['id'], 'complete')
        capabilities = self.call('/v1/me', method='GET')[2]['capabilities']
        self.assertEqual(capabilities['storm_note_format'], 'reading-v3')
        self.assertEqual(capabilities['storm_note_format_latest'], NOTE_FORMAT)
        self.assertIn('普通整理的正文写成 Markdown 纲要', self.events[0]['input'][0]['content'])
        for preset, style_text in [(drama,'用角色「同学甲」「同学乙」对话，写出提问、误会和解答。'),
                                   (interview,personal_text)]:
            request = self.input | {'preset':preset, 'format':NOTE_FORMAT}
            status, _, job = self.call(NOTE_PATH, request)
            self.assertEqual(status, 202)
            finished = self.await_state(job['id'], 'complete')
            self.assertNotIn(finished['id'], (plain['id'],legacy['id'],prior['id']))
            system, transcript = self.events[-1]['input']
            self.assertEqual(transcript, self.events[0]['input'][1])
            self.assertIn(style_text, system['content'])
            self.assertIn('不能用整段原字幕代替讲稿', system['content'])
            self.assertIn('每次发言单独换行', system['content'])
            for default_rule in ('Markdown 纲要', '## 小标题', '并列观点用无序列表'):
                self.assertNotIn(default_rule, system['content'])
            self.assertIn('只引用实际存在的本页字幕编号', system['content'])
            before = len(self.events)
            self.assertEqual(self.call(NOTE_PATH, request)[2]['id'], finished['id'])
            self.assertEqual(len(self.events), before)
        self.assertEqual(self.call(STATUS_PATH, {'id':legacy['id']})[2]['label'], '短剧模式 · v1 · 新版')
        self.assertEqual(self.call(NOTE_PATH, prior_input)[2], prior)

        pages = [{'page':str(index), 'cues':self.input['cues'], 'terms':self.input['terms']}
                 for index in (2,3)]
        _, _, grouped = self.call(NOTE_PATH, {'lesson':self.input['lesson'], 'pages':pages,
                                             'preset':interview,'format':NOTE_FORMAT})
        self.await_state(grouped['results'][0]['id'], 'complete')
        group_prompt = self.events[-1]['input'][0]['content']
        self.assertIn(personal_text, group_prompt)
        self.assertIn('summary 开头直接写知识点、对象或结论', group_prompt)
        self.assertIn('每次发言单独换行', group_prompt)
        self.assertIn('分别写成两个 paragraphs 项', group_prompt)
        self.assertIn('只引用同一页的字幕', group_prompt)
        self.assertNotIn('**学习率**决定更新步长', group_prompt)

    def test_historical_presets_use_distinct_prompts_and_saved_versions(self):
        self.prepare()
        self.release.set()
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=4 WHERE user=1')
        choices = self.call('/v1/me', method='GET')[2]['capabilities']['storm_historical_presets']
        self.assertEqual([item['label'] for item in choices], ['原话讲稿（143）', '重点讲稿（149）'])
        first, second = ({'scope': 'historical', 'id': item['id'], 'revision': item['revision']} for item in choices)
        _, _, first_job = self.call(NOTE_PATH, self.input | {'preset': first})
        first_note = self.await_state(first_job['id'], 'complete')
        first_prompt = self.events[-1]['input'][0]['content']
        self.assertIn('summary 是一到三句中文', first_prompt)
        self.assertIn('summary 开头直接写知识点、对象或结论', first_prompt)
        self.assertIn('去掉明显口头填充', first_prompt)
        self.assertNotIn('最多 24 个字', first_prompt)

        pages = [{key: self.input[key] for key in ('page', 'cues', 'terms')}]
        pages.append({'page': '2:80', 'cues': ['第二页原话。'], 'terms': ''})
        _, _, grouped = self.call(NOTE_PATH, {'lesson': self.input['lesson'], 'pages': pages, 'preset': second})
        second_note = self.await_state(grouped['results'][0]['id'], 'complete')
        second_prompt = self.events[-1]['input'][0]['content']
        self.assertIn('优先 6 到 18 个字，最多 24 个字', second_prompt)
        self.assertIn('summary 开头直接写知识点、对象或结论', second_prompt)
        self.assertIn('**加粗**', second_prompt)
        self.assertIn('只引用同一页的字幕', second_prompt)
        self.assertNotIn('Markdown 纲要', second_prompt)
        self.assertNotEqual(first_note['id'], second_note['id'])
        self.assertEqual([first_note['label'], second_note['label']], [item['label'] for item in choices])
        key = stable_hash([self.input['lesson'], self.input['page'], self.input['cues']])
        saved = self.call(PAGES_PATH, {'pages': [key]})[2]['pages'][key]
        self.assertEqual({item['style'] for item in saved}, {first['id'], second['id']})
        self.assertEqual(self.call(NOTE_PATH, self.input | {'preset': first})[2], first_note)
        self.assertEqual(len(self.events), 2)

    def test_one_model_call_settles_only_the_successful_pages_and_reuses_them(self):
        self.prepare()
        self.invalid = True
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=3 WHERE user=1')
        pages = [{'page':str(index), 'cues':[f'课件 {index} 的原话'], 'terms':''} for index in range(1,4)]
        payload = {'lesson':self.input['lesson'],'pages':pages}
        _, _, submitted = self.call(NOTE_PATH,payload)
        ids = [note['id'] for note in submitted['results']]
        self.assertEqual(self.call(NOTE_PATH,payload)[2],submitted)
        self.assertEqual(self.call('/v1/me', method='GET')[2]['usage']['requests'],3)
        self.fails(429, lambda:self.call('/v1/ark/responses',self.question))
        self.release.set()
        self.await_state(ids[0],'complete')
        response = self.call(STATUS_PATH,{'ids':ids})[2]['results']
        self.assertEqual([result['state'] for result in response],['complete','failed','complete'])
        self.assertEqual(response[2]['note']['paragraphs'][0]['text'],'课件 3 的原话')
        self.assertEqual(len(self.events),1)
        prompt = self.events[0]['input'][0]['content']
        self.assertIn('最多 24 个字', prompt)
        self.assertIn('普通整理的正文写成 Markdown 纲要', prompt)
        self.assertIn('**学习率**决定更新步长', prompt)
        self.assertIn('每页稿件都要能单独阅读', prompt)
        self.assertIn('只引用同一页的字幕', prompt)
        self.assertEqual(len(json.loads(self.events[0]['input'][-1]['content'])['pages']),3)
        usage = self.call('/v1/me', method='GET')[2]['usage']
        self.assertEqual((usage['requests'],usage['storm_pages'],usage['total_tokens']),(2,2,120))
        call = self.gateway.history()['calls'][0]
        self.assertEqual((call['quota_units'],call['storm_pages_requested']),(2,3))
        report = self.gateway.analytics_overview('zhiyun-subtitles',day_of(time.time()),day_of(time.time()))
        self.assertEqual((report['trend'][0]['completed_ai_calls'],report['summary']['completed_storm_calls'],
                          report['summary']['failed_storm_calls']),(1,2,1))
        self.invalid = False
        self.call(NOTE_PATH,payload)
        self.await_state(ids[1],'complete')
        self.assertEqual(len(self.events),2,'Only the failed page should make a new model request')
        self.assertEqual(self.call('/v1/me',method='GET')[2]['usage']['requests'],3)
        self.assertEqual(self.call(NOTE_PATH,payload)[0],200)
        self.assertEqual(len(self.events),2)

    def test_group_reports_missing_pages_and_preserves_valid_results(self):
        self.prepare()
        self.release.set()
        with self.gateway.db() as db:
            db.execute('UPDATE grants SET requests=3 WHERE user=1')
        pages = [{'page': str(index), 'cues': ['课堂原话'], 'terms': ''} for index in range(3)]

        def missing_page(url, headers, body):
            status, response_headers, response = self.upstream(url, headers, body)
            output = response['output'][0]['content'][0]
            result = json.loads(output['text'])
            result['pages'] = [page for page in result['pages'] if page['page'] != 2]
            output['text'] = json.dumps(result)
            return status, response_headers, response

        gateway = Gateway(self.gateway.path, missing_page)
        response = gateway.handle('POST', NOTE_PATH, self.headers,
                                  {'lesson': self.input['lesson'], 'pages': pages}, 'local')[2]
        self.addCleanup(lambda: gateway.wait_for_drain(3))
        ids = [note['id'] for note in response['results']]
        failed = self.await_state(ids[1], 'failed')
        self.assertEqual(failed['error'], '模型没有返回这一页的稿件，可以重试。')
        self.assertEqual([self.await_state(task, 'complete')['state'] for task in (ids[0], ids[2])],
                         ['complete', 'complete'])

    def test_group_limit_and_insufficient_allowance_are_rejected_before_model_call(self):
        self.prepare()
        self.release.set()
        pages = [{'page':str(index),'cues':['讲稿'], 'terms':''} for index in range(2)]
        for empty in ([], ['   ']):
            self.fails(400, lambda: self.call(NOTE_PATH, self.input | {'cues': empty}))
            self.fails(400, lambda: self.call(NOTE_PATH, {'lesson': 'lesson', 'pages': [
                pages[0], pages[1] | {'cues': empty},
            ]}))
        self.fails(429,lambda:self.call(NOTE_PATH,{'lesson':'lesson','pages':pages}))
        oversized = [page | {'cues':['长'*5200]} for page in pages]
        self.fails(400,lambda:self.call(NOTE_PATH,{'lesson':'lesson','pages':oversized}))
        self.assertEqual(len(self.events),0)
        self.assertEqual(self.call('/v1/me',method='GET')[2]['usage']['requests'],0)
