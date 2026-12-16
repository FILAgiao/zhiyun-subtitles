const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const native = process.argv.includes('--extension');
const bilingual = process.argv.includes('--translation');
const extension = path.resolve('dist/extension');
const defaultBrowser = native ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || defaultBrowser;
const hzcu = process.argv.includes('--hzcu');
const spokenBody = hzcu ? 'spoken-language-body-new' : 'spoken-language-body';
const lesson = hzcu
  ? 'https://classroom.hzcu.edu.cn/livingroomnew?course_id=transcript&sub_id=first&tenant_code=21'
  : 'https://classroom.zju.edu.cn/livingroom?course_id=transcript&sub_id=first';
const row = text => '<div class="video-trans-item"><p>' + text + '</p></div>';
const list = text => '<div class="live-spoken-body">' + text + '</div>';
const fixture = '<style>body{margin:0}video{display:block;width:880px;height:480px;background:#123}</style><span id="lesson-state" class="header-status-living">直播中</span><div class="player-wrapper"><div class="cmc-main"><video id="cmc_player_video" muted></video></div></div><div class="component_wrap" style="display:none"><div class="spoken-language-body">' + list(row('已保存的历史第一句') + row('已保存的历史最后一句')) + '</div></div><div class="search-results">' + list(row('不属于课堂实时转写的搜索结果')) + '</div>';

function mockMedia() {
  const video = document.querySelector('#cmc_player_video');
  Object.assign(video.dataset, { time: '99', paused: 'false', ready: '3' });
  Object.defineProperties(video, {
    duration: { get: () => 3600 },
    currentTime: { get: () => Number(video.dataset.time) },
    paused: { get: () => video.dataset.paused === 'true' },
    readyState: { get: () => Number(video.dataset.ready) },
    seekable: { get: () => ({ length: 1, start: () => 70, end: () => 100 }) }
  });
}

function mockTranslation(native) {
  globalThis.liveTranslationFixture = { calls: [], releases: {}, unexpected: [] };
  const request = async (url, options) => {
    const state = liveTranslationFixture, endpoint = new URL(url).pathname;
    if (endpoint.endsWith('/me')) return { status: 200, body: { username: 'fixture', usage: { requests: 0, request_limit: 100 }, permissions: { translation: true }, membership: { active: true, plan: 'pro' } } };
    if (endpoint.endsWith('/prompts')) return { status: 404, body: {} };
    if (endpoint.endsWith('/activity')) return { status: 200, body: {} };
    if (!endpoint.endsWith('/responses')) { state.unexpected.push(endpoint); throw Error('unexpected request: ' + endpoint); }
    const { model, input, seed_batch } = JSON.parse(options.body || options.data);
    const { text, translation_options } = input[0].content[0];
    const index = state.calls.length;
    state.calls.push({ text, model, translation_options, seed_batch });
    if (index === 2) await new Promise(resolve => { state.releases[index] = resolve; });
    const result = ['老师正在讲解', '老师正在讲解课堂练习。', '这是一句返回太慢的旧句。', '这是现在正在说的新句。'][index] || '额外的例句译文';
    return { status: 200, body: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: result }] }] } };
  };
  if (native) globalThis.fetch = async (url, options) => {
    const response = await request(url, options);
    return new Response(JSON.stringify(response.body), { status: response.status, headers: { 'Content-Type': 'application/json' } });
  };
  else globalThis.GM_xmlhttpRequest = options => {
    request(options.url, options).then(response => options.onload?.({ status: response.status, responseText: JSON.stringify(response.body) }), options.onerror);
    return { abort() {} };
  };
}

(async () => {
  let browser, context, worker;
  const requests = [], errors = [];
  try {
    const viewport = { width: 1440, height: 900 };
    if (native) {
      fs.mkdirSync('.test-media', { recursive: true });
      const profile = fs.mkdtempSync(path.resolve('.test-media/livingroom-transcript-'));
      context = await chromium.launchPersistentContext(profile, { headless: true, executablePath, viewport,
        args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension] });
      worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
      await worker.evaluate(bilingual => {
        globalThis.testRequests = [];
        globalThis.fetch = async input => { testRequests.push(String(input)); throw Error('unexpected extension request: ' + input); };
        const settings = { 'cache-auto': false, 'gateway-guide-no-remind-v2': true };
        if (bilingual) settings['gateway-account-v1'] = { url: 'https://47.77.182.216.sslip.io/gateway', token: 'fixture-live-translation' };
        return chrome.storage.local.set(settings);
      }, bilingual);
      if (bilingual) await worker.evaluate(code => (0, eval)('(' + code + ')(true)'), mockTranslation.toString());
    } else {
      browser = await chromium.launch({ headless: true, executablePath });
      context = await browser.newContext({ viewport });
    }
    await context.route('**/*', route => {
      const request = route.request();
      if (request.isNavigationRequest() && request.url() === lesson) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture.replace('spoken-language-body', spokenBody) });
      requests.push(request.url());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    const worlds = new Map();
    const session = native ? await context.newCDPSession(page) : null;
    if (session) {
      session.on('Runtime.executionContextCreated', event => worlds.set(event.context.id, event.context));
      session.on('Runtime.executionContextsCleared', () => worlds.clear());
      await session.send('Runtime.enable');
    }
    await page.goto(lesson);
    if (native) {
      await page.locator('#zy-subtitle-host').waitFor();
      let world;
      for (const [id, info] of worlds) {
        if (info.auxData?.isDefault) continue;
        const result = await session.send('Runtime.evaluate', { contextId: id, expression: 'typeof ZYClassroomMedia', returnByValue: true }).catch(() => null);
        if (result?.result.value === 'object') { world = id; break; }
      }
      assert.ok(world, 'the production extension must run in an isolated world');
      const result = await session.send('Runtime.evaluate', { contextId: world, expression: '(' + mockMedia.toString() + ')()' });
      assert.equal(result.exceptionDetails, undefined);
    } else {
      await page.evaluate(mockMedia);
      await page.evaluate(bilingual => {
        window.values = { 'cache-auto': false, 'gateway-guide-no-remind-v2': true };
        if (bilingual) values['gateway-account-v1'] = { url: 'https://47.77.182.216.sslip.io/gateway', token: 'fixture-live-translation' };
        window.testRequests = [];
        window.GM_getValue = (key, fallback) => values[key] ?? fallback;
        window.GM_setValue = (key, value) => { values[key] = value; };
        window.GM_deleteValue = key => { delete values[key]; };
        window.GM_registerMenuCommand = () => {};
        window.GM_xmlhttpRequest = options => { testRequests.push(options.url); throw Error('unexpected userscript request: ' + options.url); };
      }, bilingual);
      if (bilingual) await page.evaluate(mockTranslation, false);
      await page.addScriptTag({ path: 'zhiyun-subtitles.user.js' });
    }
    const ui = page.locator('#zy-subtitle-host');
    const source = page.locator('.'+spokenBody+' > .live-spoken-body');
    const video = page.locator('#cmc_player_video');
    const caption = ui.locator('#caption');
    const status = ui.locator('#sync-live-status');
    const exact = (id, text) => page.waitForFunction(({ id, text }) => document.getElementById('zy-subtitle-host')?.shadowRoot.getElementById(id)?.textContent === text, { id, text });
    const add = text => source.evaluate((element, markup) => element.insertAdjacentHTML('beforeend', markup), row(text));
    const revise = text => source.locator('.video-trans-item > p').last().evaluate((element, value) => { element.textContent = value; }, text);
    const control = (key, value) => video.evaluate((element, pair) => { element.dataset[pair[0]] = String(pair[1]); }, [key, value]);
    const syncText = async text => {
      await ui.locator('#sync-toggle').click();
      await exact('sync-live-status', text);
      assert.ok(await status.isVisible());
      assert.ok(await ui.locator('#settings-dialog').isHidden());
    };

    await exact('classroom-caption-source', '💬 实时转写 2');
    assert.ok(await caption.isHidden(), 'saved rows must not appear as newly delivered captions');
    if (bilingual) {
      const read = (fn, arg) => (worker || page).evaluate(fn, arg);
      const calls = () => read(() => liveTranslationFixture.calls);
      await ui.locator('#translation').evaluate(element => {
        window.translationChanges = [];
        new MutationObserver(() => translationChanges.push(element.textContent)).observe(element, { childList: true });
      });
      await ui.locator('#mode').selectOption('both');
      await exact('translation-status', '翻译已开启');
      assert.deepEqual(await calls(), []);
      await add('The teacher is explaining');
      await exact('original', 'The teacher is explaining');
      await revise('The teacher is explaining how');
      await exact('original', 'The teacher is explaining how');
      await exact('translation', '片段译文：老师正在讲解');
      assert.equal((await calls())[0].text, 'The teacher is explaining');
      await revise('The teacher is explaining how the');
      await exact('original', 'The teacher is explaining how the');
      await revise('The teacher is explaining how the classroom');
      await exact('original', 'The teacher is explaining how the classroom');
      assert.equal((await calls()).length, 1, 'character updates must not each make a paid request');
      const complete = 'The teacher is explaining how the classroom exercise works.';
      await revise(complete);
      await exact('original', complete);
      await exact('translation', '老师正在讲解课堂练习。');

      const delayed = 'This translation will be late.';
      await add(delayed);
      await exact('original', delayed);
      const deadline = Date.now() + 4500;
      while (!(await read(() => !!liveTranslationFixture.releases[2])) && Date.now() < deadline) await page.waitForTimeout(30);
      assert.ok(await read(() => !!liveTranslationFixture.releases[2]), 'expected a held artificial response');
      await add('An obsolete next sentence is building');
      await exact('original', 'An obsolete next sentence is building');
      await revise('An obsolete next sentence is building slowly');
      await exact('original', 'An obsolete next sentence is building slowly');
      await page.waitForTimeout(240);
      const current = 'This is the sentence being spoken now.';
      await add(current);
      await exact('original', current);
      await exact('translation', '');
      await read(() => liveTranslationFixture.releases[2]());
      await exact('translation', '这是现在正在说的新句。');
      assert.ok(!(await page.evaluate(() => translationChanges)).includes('这是一句返回太慢的旧句。'));
      const sent = await calls();
      assert.deepEqual(sent.map(call => call.text), ['The teacher is explaining', complete, delayed, current]);
      assert.ok(sent.every(call => call.model==='doubao-seed-translation-250915' && call.translation_options.target_language==='zh' && !call.seed_batch));
      await control('time', 90);
      await caption.waitFor({ state: 'hidden' });
      await add('Do not translate while the viewer is behind live.');
      await exact('classroom-caption-source', '💬 实时转写 7');
      await page.waitForTimeout(350);
      assert.equal((await calls()).length, 4);
      await ui.locator('#mode').selectOption('original');
      await control('time', 99);
      await exact('original', 'Do not translate while the viewer is behind live.');
      await exact('translation', '');
      assert.equal((await calls()).length, 4);
      assert.deepEqual(await read(() => liveTranslationFixture.unexpected), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests.filter(url => !url.endsWith('/favicon.ico')), []);
      console.log('PASS: ' + (native ? 'Edge MV3' : 'Chrome userscript') + ' live fragment translation, refinement, coalescing, no cross-row leakage and DVR suppression');
      return;
    }
    await syncText('实时转写随直播更新，无需同步。');
    await ui.locator('#export').evaluate(element => element.click());
    assert.match(await ui.locator('#status').textContent(), /暂不导出 SRT/);
    await add('第一条新句');
    await exact('original', '第一条新句');
    const [captionBox, videoBox] = await Promise.all([caption.boundingBox(), video.boundingBox()]);
    assert.ok(captionBox.y > videoBox.y + videoBox.height / 2 && captionBox.y + captionBox.height < videoBox.y + videoBox.height);
    await revise('第一条新句修订');
    await exact('original', '第一条新句修订');
    await control('paused', true);
    await add('暂停时收到的句子');
    await exact('classroom-caption-source', '💬 实时转写 4');
    assert.equal(await ui.locator('#original').textContent(), '第一条新句修订');
    await control('paused', false);
    await exact('original', '暂停时收到的句子');
    await control('time', 90);
    await caption.waitFor({ state: 'hidden' });
    await control('time', 99);
    await exact('original', '暂停时收到的句子');
    await source.locator('.video-trans-item').last().evaluate(element => element.remove());
    await exact('classroom-caption-source', '💬 实时转写 3');
    await caption.waitFor({ state: 'hidden' });
    await source.evaluate((element, markup) => { element.outerHTML = markup; }, list(row('重新挂载时已有的旧句')));
    await exact('classroom-caption-source', '💬 实时转写 1');
    assert.ok(await caption.isHidden());
    await add('重新挂载后收到的新句');
    await exact('original', '重新挂载后收到的新句');

    await page.evaluate(() => history.replaceState(null, '', '?course_id=transcript&sub_id=second'));
    await exact('classroom-caption-source', '💬 实时转写 0');
    await caption.waitFor({ state: 'hidden' });
    await add('换课后旧列表迟到的句子');
    await page.waitForTimeout(650);
    assert.equal(await ui.locator('#classroom-caption-source').textContent(), '💬 实时转写 0');
    assert.ok(await caption.isHidden());
    await source.evaluate((element, markup) => { element.innerHTML = markup; }, row('新课程已存的语音转写'));
    await exact('classroom-caption-source', '💬 实时转写 1');
    assert.ok(await caption.isHidden());
    await add('新课程刚收到的语音转写');
    await exact('original', '新课程刚收到的语音转写');

    await page.locator('#lesson-state').evaluate(element => { element.className = ''; });
    await exact('classroom-caption-source', '💬 字幕 0');
    await caption.waitFor({ state: 'hidden' });
    await syncText('转写没有回放时间戳，无法同步。');
    await ui.locator('#export').evaluate(element => element.click());
    assert.match(await ui.locator('#status').textContent(), /还没有读取到字幕/);
    await source.evaluate(element => { element.innerHTML = ''; });
    await syncText('未读到字幕，请打开课堂「语音识别」。');
    await control('ready', 0);
    await syncText('视频尚未就绪，请先播放视频。');
    await control('ready', 3);
    await control('time', 12);
    await page.locator('.'+spokenBody).evaluate(element => element.insertAdjacentHTML('beforeend', '<div class="voice-body_wrap"><p class="item-time">00:00:10</p><div class="trans-item"><p class="item-origin">按回放时间显示的字幕</p></div></div>'));
    await exact('classroom-caption-source', '💬 字幕 1');
    await exact('original', '按回放时间显示的字幕');
    assert.deepEqual(errors, []);
    assert.deepEqual(requests.filter(url => !url.endsWith('/favicon.ico')), []);
    assert.deepEqual(await (worker || page).evaluate(() => testRequests), []);
    console.log('PASS: ' + (native ? 'Edge MV3' : 'Chrome userscript') + ' livingroom transcript, replay separation and sync hints');
  } finally {
    await context?.close();
    await browser?.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
