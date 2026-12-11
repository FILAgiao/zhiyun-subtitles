const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');

const COURSE = 'screenshot-actions-course';
const artifactVersion = process.env.SCREENSHOT_VERSION || JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const source = fs.readFileSync('warm-theme.js', 'utf8') + '\n' + fs.readFileSync('ai-learning.js', 'utf8');

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const errors = [];
  fs.mkdirSync('.test-media', {recursive: true});
  async function mount({session = null, saved = {}, delayedPrompts = false, ocr = null, captureScale = 1} = {}) {
    const page = await browser.newPage({viewport: {width: 1200, height: 900}});
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://screenshot-actions.test/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>截图交互验收</title><style>body{margin:0;background:#fff}#host{position:fixed;inset:0;pointer-events:none}</style><div id="host"></div>'}));
    await page.goto('https://screenshot-actions.test/lesson');
    await page.addScriptTag({content: source});
    await page.evaluate(({course, session, saved, delayedPrompts, ocr, captureScale}) => {
      window.saved = saved;
      window.course = course;
      const catalog = {prompts: [{id: 'default', label: '默认讲解', prompt: '解释图片内容。', scope: 'official'}]};
      const promptStore = delayedPrompts ? {account: () => 'local-owner', list: () => new Promise(resolve => {window.resolveCatalog = () => resolve(catalog);})} : null;
      window.calls = [];
      window.ocrImages = [];
      window.captureCalls = 0;
      window.shares = 0;
      if (session) sessionStorage.setItem('zhiyun-ai-tab-v1:' + course, JSON.stringify(session));
      const shadow = document.querySelector('#host').attachShadow({mode: 'open'});
      shadow.innerHTML = '<style>[hidden]{display:none!important}</style>';
      const frame = document.createElement('canvas');
      frame.width = 1200 * captureScale; frame.height = 900 * captureScale;
      const context = frame.getContext('2d');
      context.scale(captureScale, captureScale);
      context.fillStyle = '#fff7df'; context.fillRect(0, 0, frame.width, frame.height);
      context.fillStyle = '#325b70'; context.font = '32px sans-serif'; context.fillText('Native screenshot fixture', 140, 180);
      window.ZYNativeCapture = {capture: async () => {captureCalls++; return frame.toDataURL('image/png');}};
      Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia: async () => {shares++; throw Error('Screenshot actions must not start sharing');}}, configurable: true});
      window.assistant = ZhiyunLearning.mountLearningAssistant({
        shadow, promptStore, getApiKey: () => 'local-mock-session', getCourseId: () => window.course, getCourseTitle: () => '截图交互测试课程',
        recognizeScreenshotText: ocr && (async (image, signal) => {
          ocrImages.push(image);
          if (ocr === 'error') throw Error('OCR unavailable');
          if (ocr === 'pending') await new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {once: true});
          });
          return {text: ocr};
        }),
        getValue: (key, fallback) => Object.hasOwn(window.saved, key) ? window.saved[key] : fallback,
        setValue: (key, value) => window.saved[key] = value,
        request: options => {
          calls.push(JSON.parse(options.data));
          if (window.failNextModel) {
            window.failNextModel = false;
            queueMicrotask(() => options.onload({status: 502, responseText: '{}'}));
            return {abort() {}};
          }
          queueMicrotask(() => options.onload({status: 200, responseText: JSON.stringify({output: [{type: 'message', content: [{type: 'output_text', text: '已直接收到截图并解释。'}]}]})}));
          return {abort() {}};
        }
      });
    }, {course: COURSE, session, saved, delayedPrompts, ocr, captureScale});
    return {page, host: page.locator('#host')};
  }
  async function crop(page, host, start = {x: 120, y: 100}, end = {x: Math.min(600, page.viewportSize().width - 24), y: 360}) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down({button: 'middle'});
    await host.locator('#ai-crop').waitFor({state: 'visible'});
    await page.mouse.move(end.x, end.y, {steps: 8});
    await page.mouse.up({button: 'middle'});
    await host.locator('#ai-crop-preview').waitFor();
    assert.equal(await host.locator('#ai-crop-send').innerText(), '新对话提问');
  }
  async function finished(page) {
    await page.waitForFunction(() => calls.length === 1 && document.querySelector('#host').shadowRoot.querySelector('#ai-learning').getAttribute('aria-busy') === 'false');
  }
  async function assertToolbarAlignment(host, hasHistory = false) {
    const aiActions = [...(hasHistory ? ['#ai-crop-use'] : []), '#ai-crop-send', '#ai-crop-translate'];
    const [close, draw, collection, ...ai] = await Promise.all([
      '#ai-crop-cancel', '#ai-crop-draw', '.ai-clip-favorite', ...aiActions
    ].map(selector => host.locator(selector).boundingBox()));
    const right = box => box.x + box.width;
    const bottom = box => box.y + box.height;
    const near = (a, b) => Math.abs(a - b) < 1;
    assert.ok(ai.every(box => near(box.width, ai[0].width) && near(box.y, ai[0].y)));
    assert.ok(near(draw.x, ai[0].x) && near(right(collection), right(ai.at(-1))), 'both rows share their outer edges');
    assert.ok(near(draw.width, collection.width) && near(draw.y, collection.y));
    assert.ok(ai.every(box => near(box.height, draw.height)) && near(draw.height, collection.height), 'all actions have the same height');
    assert.ok(near(right(close), right(collection)) && bottom(close) < ai[0].y, 'close is in its own row');
    assert.ok(near(ai[0].y - bottom(close), draw.y - bottom(ai[0])), 'vertical gaps match');
    if (!hasHistory) assert.ok(near(collection.x, ai[1].x), 'both rows share their columns');
  }
  const history = marker => [{role: 'user', text: marker + '_QUESTION'}, {role: 'assistant', text: marker + '_ANSWER'}];
  const indexed = (id, origin = COURSE) => ({id, origin, title: id, course: '测试课程', source: '文字提问', updated: Date.now()});
  try {
    // The right edge follows the crop, and the panel stays reachable near viewport edges.
    {
      const {page, host} = await mount();
      const toolbar = host.locator('.ai-crop-head');
      await crop(page, host);
      let panel = await toolbar.boundingBox();
      assert.deepEqual([panel.x + panel.width, panel.y], [600, 368]);
      await assertToolbarAlignment(host);
      await host.locator('#ai-crop-cancel').click();

      await crop(page, host, {x: 720, y: 610}, {x: 1198, y: 890});
      panel = await toolbar.boundingBox();
      assert.deepEqual([panel.x + panel.width, panel.y + panel.height], [1192, 602]);
      await host.locator('#ai-crop-draw').click();
      await host.locator('#ai-crop-circle').waitFor();
      panel = await toolbar.boundingBox();
      assert.equal(panel.y + panel.height, 602, 'expanded tools stay above the selection');
      await host.locator('#ai-crop-cancel').click();

      await crop(page, host, {x: 10, y: 10}, {x: 580, y: 890});
      panel = await toolbar.boundingBox();
      assert.equal(panel.x, 588, 'a tall crop leaves the drawing area clear when there is room to the right');
      assert.ok(panel.y + panel.height <= 892);
      await page.setViewportSize({width: 320, height: 480});
      await page.waitForFunction(() => {
        const panel = document.querySelector('#host').shadowRoot.querySelector('.ai-crop-head').getBoundingClientRect();
        return panel.left >= 8 && panel.top >= 8 && panel.right <= 312 && panel.bottom <= 472;
      });
      await host.locator('#ai-crop-cancel').click();
      await page.close();
    }

    // A small crop stays at the gesture coordinates, even on a scrolled page.
    {
      const {page, host} = await mount();
      const toolbar = host.locator('.ai-crop-head');
      await page.evaluate(() => {
        document.body.style.height = '3000px';
        window.scrollTo(0, 1200);
      });
      await crop(page, host, {x: 670, y: 205}, {x: 650, y: 190});
      let panel = await toolbar.boundingBox();
      assert.deepEqual([panel.x + panel.width / 2, panel.y], [660, 213]);
      assert.deepEqual(await host.locator('#ai-crop-preview').boundingBox(), {x: 650, y: 190, width: 20, height: 15});
      await host.locator('#ai-crop-cancel').click();

      await crop(page, host, {x: 620, y: 210}, {x: 625, y: 215});
      panel = await toolbar.boundingBox();
      assert.deepEqual([panel.x + panel.width / 2, panel.y], [622.5, 223]);
      assert.deepEqual(await host.locator('#ai-crop-preview').boundingBox(), {x: 620, y: 210, width: 5, height: 5});
      await host.locator('#ai-crop-cancel').click();

      await page.mouse.click(620, 210, {button: 'middle'});
      await host.locator('#ai-crop-image').waitFor();
      assert.equal(await host.locator('.ai-crop-actions').isHidden(), true, 'manual selection shows only its prompt and close button');
      await host.locator('#ai-crop-cancel').click();

      await crop(page, host, {x: 1160, y: 860}, {x: 1180, y: 875});
      panel = await toolbar.boundingBox();
      assert.deepEqual([panel.x + panel.width, panel.y + panel.height], [1192, 852]);
      await host.locator('#ai-crop-cancel').click();

      await page.setViewportSize({width: 385, height: 245});
      await crop(page, host, {x: 170, y: 103}, {x: 188, y: 120});
      panel = await toolbar.boundingBox();
      assert.equal(panel.y, 128, 'a compact menu uses the free space below the crop in a short viewport');
      assert.ok(panel.y + panel.height <= 237);
      await toolbar.locator('#ai-crop-draw').click();
      await toolbar.locator('#ai-crop-circle').click();
      await toolbar.locator('#ai-crop-cancel').click();
      await page.close();
    }

    // There is always a working new-conversation action, with no dead continuation button.
    {
      const {page, host} = await mount();
      await crop(page, host);
      assert.equal(await host.locator('#ai-crop-use').isHidden(), true, 'no conversation means no continue action');
      assert.equal(await host.locator('#ai-crop-send').isEnabled(), true);
      await host.locator('#ai-crop-send').click();
      await finished(page);
      assert.equal(await host.locator('#ai-crop').count(), 0);
      assert.equal(await host.locator('#ai-attachment').isVisible(), false, 'no second composer submission is needed');
      assert.equal(await page.evaluate(() => calls[0].input.at(-1).content.filter(item => item.type === 'input_image').length), 1);
      await page.close();
    }
    // A draft, attached image, or assistant-only session is not a real previous conversation.
    {
      const {page, host} = await mount();
      await page.evaluate(() => assistant.capturePage());
      await host.locator('#ai-attachment').waitFor();
      await host.locator('#ai-question').fill('尚未发送的草稿');
      await crop(page, host);
      assert.equal(await host.locator('#ai-crop-use').isHidden(), true, 'unsent content does not enable continue');
      await host.locator('#ai-crop-cancel').click();
      assert.equal(await page.evaluate(() => calls.length), 0);
      await page.close();
      const assistantOnly = await mount({session: {history: [{role: 'assistant', text: '没有用户提问'}], open: false}});
      await crop(assistantOnly.page, assistantOnly.host);
      assert.equal(await assistantOnly.host.locator('#ai-crop-use').isHidden(), true);
      await assistantOnly.page.keyboard.press('Escape');
      assert.equal(await assistantOnly.page.evaluate(() => calls.length), 0);
      await assistantOnly.page.close();
    }
    // Index entries alone cannot enable continuation.
    {
      const {page, host} = await mount({saved: {
        'ai-question-index-v1': [indexed('missing'), indexed('empty'), indexed('other', 'other-course')],
        'ai-question-v1:empty': {history: [], origin: COURSE},
        'ai-question-v1:other': {history: history('OTHER_COURSE'), origin: 'other-course'}
      }});
      await crop(page, host);
      assert.equal(await host.locator('#ai-crop-use').isHidden(), true, 'stale index cannot expose a dead continue action');
      await host.locator('#ai-crop-cancel').click();
      assert.equal(await page.evaluate(() => calls.length), 0);
      await page.close();
    }
    // Current history resumes immediately, including when its panel was closed.
    {
      const {page, host} = await mount({session: {history: history('CURRENT_HISTORY'), conversationTitle: '当前问题', open: false}});
      await crop(page, host);
      assert.equal(await host.locator('#ai-crop-use').isVisible(), true);
      assert.equal(await host.locator('#ai-crop-use').isEnabled(), true);
      await host.locator('#ai-crop-use').click();
      await finished(page);
      const input = await page.evaluate(() => JSON.stringify(calls[0].input));
      assert.match(input, /CURRENT_HISTORY_QUESTION/);
      assert.match(input, /CURRENT_HISTORY_ANSWER/);
      assert.equal(await host.locator('#ai-learning').isVisible(), true);
      assert.equal(await host.locator('#ai-crop').count(), 0);
      await page.close();
    }
    // A broken newest index entry must not hide a usable archive from this course.
    {
      const {page, host} = await mount({saved: {
        'ai-question-index-v1': [indexed('missing'), indexed('other', 'other-course'), indexed('valid')],
        'ai-question-v1:other': {history: history('OTHER_COURSE'), origin: 'other-course'},
        'ai-question-v1:valid': {history: history('SAME_COURSE_ARCHIVE'), title: '同课程旧问题', origin: COURSE, course: '测试课程'}
      }});
      await crop(page, host);
      assert.equal(await host.locator('#ai-crop-use').isEnabled(), true);
      await host.locator('#ai-crop-use').click();
      await finished(page);
      const input = await page.evaluate(() => JSON.stringify(calls[0].input));
      assert.match(input, /SAME_COURSE_ARCHIVE_QUESTION/);
      assert.doesNotMatch(input, /OTHER_COURSE/);
      await page.close();
    }
    // Both the default pen and the explicit circle tool are composited into requests.
    for (const translate of [false, true]) {
      const {page, host} = await mount({
        session: {history: history('OLD_HISTORY'), conversationTitle: '旧问题', open: false},
        ocr: 'Should not scan an annotated selection'
      });
      await crop(page, host);
      const tools = host.locator('#ai-crop-tools');
      assert.equal(await tools.isHidden(), true);
      const actions = await Promise.all(['use', 'send', 'translate'].map(id => host.locator('#ai-crop-' + id).boundingBox()));
      assert.ok(actions.every(action => action.y === actions[0].y && Math.abs(action.width - actions[0].width) < 2));
      assert.ok(actions[0].x < actions[1].x && actions[1].x < actions[2].x);
      if (!translate) {
        await host.locator('#ai-crop-draw').click();
        await host.locator('#ai-crop-circle').click();
      }
      const box = await host.locator('#ai-crop-preview').boundingBox();
      await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down();
      await page.mouse.move(box.x + 280, box.y + 170, {steps: 6}); await page.mouse.up();
      const action = host.locator(translate ? '#ai-crop-translate' : '#ai-crop-send');
      if (translate) {
        assert.equal(await action.innerText(), '翻译');
        assert.equal(await tools.isHidden(), true, 'drawing does not require expanding the tools');
      }
      await action.evaluate(button => {button.click(); button.click();});
      await finished(page);
      const request = await page.evaluate(() => calls[0]);
      if (translate) {
        assert.deepEqual(request.input.map(item => item.role), ['system', 'user']);
        assert.match(request.input.at(-1).content[0].text, /红色标注的所有文字翻译成中文/);
        assert.match(request.input[0].content, /覆盖所有标记和被标记的多行内容/);
        assert.doesNotMatch(request.input[0].content, /大学课程学习助手|最小例子/);
        assert.equal(request.max_output_tokens, 4096);
        assert.equal(await page.evaluate(() => ocrImages.length), 0);
      } else {
        assert.doesNotMatch(JSON.stringify(request.input), /OLD_HISTORY/);
      }
      const image = request.input.at(-1).content.find(item => item.type === 'input_image').image_url;
      const pixels = await page.evaluate(async src => {
        const image = new Image(); image.src = src; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data; let red = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 110 && data[i + 2] < 110) red++;
        return {width: canvas.width, height: canvas.height, red};
      }, image);
      assert.deepEqual([pixels.width, pixels.height], [480, 260], 'submitted image preserves the selected bounds');
      assert.ok(pixels.red > 100, 'the AI request includes composited red annotation pixels');
      assert.equal(await page.evaluate(() => calls.length), 1, 'repeated clicks submit exactly once');
      assert.equal(await host.locator('#ai-attachment').isVisible(), false);
      await page.close();
    }
    {
      const {page, host} = await mount();
      await crop(page, host);
      await host.locator('#ai-crop-draw').click();
      await host.locator('#ai-crop-cancel').click();
      assert.equal(await page.evaluate(() => calls.length), 0, 'cancelling never submits a model request');
      assert.equal(await page.evaluate(() => shares), 0);
      await page.close();
    }
    // Optional notes stay beside collection, remain usable on narrow screens, and Escape dismisses them first.
    {
      const {page, host} = await mount({session: {history: history("NARROW_HISTORY"), open: false}});
      await page.setViewportSize({width: 320, height: 844});
      await crop(page, host);
      await assertToolbarAlignment(host, true);
      const aiRow = await host.locator('.ai-crop-ai-actions').boundingBox();
      const drawButton = await host.locator('#ai-crop-draw').boundingBox();
      assert.ok(aiRow.y + aiRow.height <= drawButton.y, 'AI actions get a full row on narrow screens');
      assert.equal(await host.locator('#ai-clip-title').isHidden(), true);
      assert.equal(await host.locator('#ai-clip-note').isHidden(), true);
      assert.equal(await host.locator('#ai-clip-details summary').innerText(), '备注');
      const summary = await host.locator('#ai-clip-details summary').boundingBox();
      const favorite = await host.locator('#ai-crop-save').boundingBox();
      assert.ok(Math.abs((summary.y + summary.height / 2) - (favorite.y + favorite.height / 2)) < 15, 'notes are alongside collection');
      await page.screenshot({path: '.test-media/screenshot-actions-' + artifactVersion + '.png'});
      await host.locator('#ai-clip-details summary').click();
      await host.locator('#ai-clip-title').fill('窄屏可选标题');
      await host.locator('#ai-clip-note').fill('窄屏可选备注');
      const editor = await host.locator('.ai-clip-editor').boundingBox();
      assert.ok(editor.x >= 0 && editor.y >= 0 && editor.x + editor.width <= 321 && editor.y + editor.height <= 845, 'notes editor fits the narrow viewport');
      assert.equal(await host.locator('.ai-crop-actions').evaluate(node => node.scrollWidth <= node.clientWidth), true, 'action controls are not clipped');
      await page.screenshot({path: '.test-media/screenshot-notes-' + artifactVersion + '.png'});
      await page.keyboard.press('Escape');
      assert.equal(await host.locator('#ai-clip-details').evaluate(node => node.open), false);
      assert.equal(await host.locator('#ai-crop-preview').isVisible(), true, 'first Escape closes only notes');
      await host.locator('#ai-clip-details summary').click();
      assert.equal(await host.locator('#ai-clip-title').inputValue(), '窄屏可选标题');
      assert.equal(await host.locator('#ai-clip-note').inputValue(), '窄屏可选备注');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      assert.equal(await host.locator('#ai-crop').count(), 0);
      assert.equal(await page.evaluate(() => calls.length), 0);
      await page.close();
    }
    {
      const {page, host} = await mount();
      await page.setViewportSize({width: 493, height: 700});
      await crop(page, host);
      await assertToolbarAlignment(host);
      await page.screenshot({path: '.test-media/screenshot-menu-' + artifactVersion + '.png'});
      await host.locator('#ai-crop-translate').click();
      await finished(page);
      const question = await page.evaluate(() => calls[0].input.at(-1).content[0].text);
      assert.match(question, /截图选区中的文字完整翻译成中文/);
      await page.close();
    }
    // A dense selection uses the original crop for both OCR and visual translation.
    {
      const ocrText = 'Randomized experiments\nFirst paragraph\nSecond paragraph\nThird paragraph\nFourth paragraph';
      const {page, host} = await mount({
        delayedPrompts: true, ocr: ocrText, captureScale: 2,
        saved: {'ai-learning-settings-v1': {mode: 'gossip'}}
      });
      await crop(page, host, {x: 40, y: 65}, {x: 1100, y: 680});
      await host.locator('#ai-crop-translate').click();
      await finished(page);
      const result = await page.evaluate(async () => {
        const [system, user] = calls[0].input;
        const image = new Image();
        image.src = user.content.find(item => item.type === 'input_image').image_url;
        await image.decode();
        return {system: system.content, content: user.content.slice(0, 2),
          sameCrop: ocrImages.length === 1 && ocrImages[0] === image.src,
          isLossless: image.src.startsWith('data:image/png;'),
          size: [image.naturalWidth, image.naturalHeight]};
      });
      assert.match(result.system, /所有可读文字.*每一个段落.*每一条列表项/);
      assert.match(result.system, /保留公式/);
      assert.doesNotMatch(result.system, /吃瓜|最小例子|本次讲解方式/);
      assert.ok(result.content[1].text.endsWith(ocrText));
      assert.ok(result.sameCrop && result.isLossless);
      assert.deepEqual(result.size, [2120, 1230]);
      await page.close();
    }
    // The model can translate without OCR, including on an ordinary compose retry.
    {
      const {page, host} = await mount({ocr: 'error'});
      await page.evaluate(() => {window.failNextModel = true;});
      await crop(page, host);
      await host.locator('#ai-crop-translate').click();
      await finished(page);
      assert.equal(await host.locator('#ai-attachment').isVisible(), true);
      await host.locator('#ai-send').click();
      await page.waitForFunction(() => calls.length === 2);
      const inputs = await page.evaluate(() => calls.map(call => call.input));
      for (const input of inputs) {
        assert.deepEqual(input.map(item => item.role), ['system', 'user']);
        assert.deepEqual(input[1].content.map(item => item.type), ['input_text', 'input_image']);
        assert.match(input[0].content, /翻译整张截图上的所有可读文字/);
      }
      assert.equal(inputs[0][1].content[1].image_url, inputs[1][1].content[1].image_url);
      await page.close();
    }
    {
      const {page, host} = await mount({ocr: 'pending'});
      await crop(page, host);
      await host.locator('#ai-crop-translate').click();
      await page.waitForFunction(() => ocrImages.length === 1);
      await host.locator('#ai-stop').click();
      assert.equal(await page.evaluate(() => calls.length), 0, 'stopping OCR prevents the model request');
      await page.close();
    }
    // An awaited prompt catalog cannot resurrect a screenshot after reset, course change, or teardown.
    for (const action of ['stop', 'collapse', 'reset', 'switch', 'destroy']) {
      const {page, host} = await mount({delayedPrompts: true});
      await crop(page, host);
      await host.locator('#ai-crop-send').click();
      assert.equal(await page.evaluate(() => calls.length), 0);
      if (action === 'stop') await host.locator('#ai-stop').click();
      else if (action === 'collapse') await host.locator('#ai-close').click();
      else await page.evaluate(action => {
        if (action === 'reset') assistant.resetCourse();
        if (action === 'switch') {window.course = 'changed-course'; assistant.switchCourse();}
        if (action === 'destroy') assistant.destroy();
      }, action);
      await page.evaluate(async () => {resolveCatalog(); await new Promise(resolve => setTimeout(resolve, 0));});
      assert.equal(await page.evaluate(() => calls.length), 0, action + ' prevents a late screenshot submission');
      if (action === 'collapse') assert.equal(await host.locator('#ai-learning').isVisible(), false, 'late prompt catalog keeps the conversation closed');
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('PASS: screenshot actions hide unavailable history, validate same-course archives, draw immediately, send annotated pixels once, translate within the crop, start clean new conversations, and cancel without model requests. All AI replies are local mocks.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});

