const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const extension = path.resolve('dist/extension');
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const hzcu = 'https://interactivemeta.hzcu.edu.cn';
const zju = 'https://interactivemeta.cmc.zju.edu.cn';
const query = '?course_id=83&sub_id=16&tenant_code=21&seek=42';
const fixture = `<!doctype html><html><head><script>
  // The school's hash router reads its initial route before rendering the player.
  document.documentElement.dataset.startupHash = location.hash;
  if (!location.hash) history.replaceState(history.state, '', location.href + '#/');
</script></head><body>
<video id="cmc_player_video" style="width:800px;height:450px" muted></video>
</body></html>`;

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiyun-navigation-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || edge,
      headless: true,
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    await worker.evaluate(() => chrome.storage.local.set({ 'gateway-guide-no-remind-v2': true, 'cache-auto': false }));
    await context.route('**/*', route => {
      if (!route.request().isNavigationRequest()) return route.abort();
      const url = new URL(route.request().url());
      if (url.hostname === 'livingroom.cmc.zju.edu.cn') {
        return route.fulfill({ status: 301, headers: { Location: 'https://classroom.zju.edu.cn/livingroom' + url.search } });
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const ui = page.locator('#zy-subtitle-host');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    for (const host of [hzcu, zju]) {
      await page.goto(host + '/replay' + query);
      assert.equal(await page.locator('html').getAttribute('data-startup-hash'), '#/replay' + query,
        'The school router must see the lesson before it falls back to its home route');
      assert.equal(await page.evaluate(() => location.pathname + location.search + location.hash), '/#/replay' + query);
      await ui.locator('#show-slides').waitFor();
    }

    await page.goto(hzcu + '/replay?tenant_code=21');
    assert.equal(await page.locator('html').getAttribute('data-startup-hash'), '');
    await page.locator('#zy-subtitle-host[data-zy-web-launcher]').waitFor();
    await page.goto(hzcu + '/#/studentsrssimple' + query);
    assert.equal(await page.locator('html').getAttribute('data-startup-hash'), '#/studentsrssimple' + query);
    await ui.locator('#show-slides').waitFor();

    for (const host of ['https://course.hzcu.edu.cn', 'https://interactivemeta.hzcu.edu.cn.example.test']) {
      await page.goto(host + '/replay' + query);
      assert.equal(await page.locator('html').getAttribute('data-startup-hash'), '');
      await page.locator('#zy-subtitle-host[data-zy-web-launcher]').waitFor();
    }

    await page.goto('http://livingroom.cmc.zju.edu.cn/' + query);
    assert.equal(new URL(page.url()).hostname, 'classroom.zju.edu.cn');
    await ui.locator('#show-slides').waitFor();

    await page.goto('https://classroom.hzcu.edu.cn/coursepage?tenant_code=21');
    await page.locator('#zy-subtitle-host[data-zy-web-launcher]').waitFor();
    await page.evaluate(url => history.pushState({}, '', url), '/videoroom' + query);
    await ui.locator('#show-slides').waitFor();
    await page.evaluate(() => history.pushState({}, '', '/coursepage?tenant_code=21'));
    await page.locator('#zy-subtitle-host[data-zy-web-launcher]').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: Edge MV3 normalized both legacy replay URLs before site startup, preserved normal links, respected domain boundaries, handled the old redirect and detected URL-only transitions.');
  } finally {
    await context?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
