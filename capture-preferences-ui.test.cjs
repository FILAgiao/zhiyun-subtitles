const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const extension=path.resolve(process.env.ZY_TEST_EXTENSION_DIR||'dist/extension');
 const manifest=JSON.parse(fs.readFileSync(path.join(extension,'manifest.json'),'utf8'));
 const context=await chromium.launchPersistentContext(path.resolve('.test-media/capture-settings-'+Date.now()),{
  headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  viewport:{width:1200,height:800},args:['--disable-extensions-except='+extension,'--load-extension='+extension]
 });
 try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(async()=>{
   await chrome.storage.local.set({'gateway-guide-no-remind-v2':true,'gateway-account-v1':{url:'https://47.77.182.216.sslip.io/gateway',token:'fixture-settings'}});
   globalThis.fetch=async()=>new Response(JSON.stringify({username:'截图设置测试',permissions:{learning:true},capabilities:{}}),{headers:{'Content-Type':'application/json'}});
  });
  const fixture='<style>body{min-height:1400px;margin:0}a{display:inline-block}</style><h1>截图设置</h1><a href="/next">链接</a><main style="height:520px"></main>';
  for(const url of ['https://capture-settings.example/**','https://interactivemeta.cmc.zju.edu.cn/**']){
   await context.route(url,route=>route.fulfill({contentType:'text/html; charset=utf-8',body:fixture}));
  }
  const web=await context.newPage(),course=await context.newPage(),popup=await context.newPage(),errors=[];
  for(const page of [web,course,popup])page.on('pageerror',error=>errors.push(error.message));
  await web.goto('https://capture-settings.example/');
  await course.goto('https://interactivemeta.cmc.zju.edu.cn/#/replay?course_id=settings&sub_id=1');
  assert.equal(manifest.action.default_popup,'popup.html');
  await popup.goto(new URL(manifest.action.default_popup,worker.url()).href);
  // Keep the popup test tab open to check live preferences after each shortcut.
  await popup.evaluate(()=>{window.close=()=>{};});
  const scope=popup.getByRole('combobox',{name:'中键截图'}),toggle=popup.getByRole('switch',{name:'显示右下角工具条'});
  await popup.getByRole('heading',{name:'快捷设置'}).waitFor();
  const footerButtons=popup.locator('footer button');
  assert.deepEqual(await footerButtons.allTextContents(),['完整设置','我的账号','随意摘']);
  const buttonTops=await footerButtons.evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().top));
  assert.equal(new Set(buttonTops).size,1,'shortcuts share a row');
  await scope.waitFor();
  assert.equal(await scope.inputValue(),'classroom');assert.equal(await toggle.isChecked(),true);
  await popup.locator('main').screenshot({path:'dist/capture-settings-popup.png'});
  const webUi=web.locator('#zy-subtitle-host'),courseUi=course.locator('#zy-subtitle-host'),toolbar=webUi.locator('#panel');
  await toolbar.waitFor();
  assert.deepEqual(await toolbar.locator('button').allTextContents(),['','','']);
  assert.ok((await toolbar.boundingBox()).width<=118);
  const claims=(page,selector='main')=>page.locator(selector).evaluate(element=>{
   const event=new MouseEvent('mousedown',{button:1,bubbles:true,composed:true,cancelable:true,clientX:180,clientY:180});
   element.dispatchEvent(event);
   const crop=document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('#ai-crop');
   const result={prevented:event.defaultPrevented,overlay:crop?.getAttribute('aria-label')==='拖框截图'};
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,composed:true}));
   return result;
  });
  const unclaimed={prevented:false,overlay:false},claimed={prevented:true,overlay:true};
  assert.deepEqual(await claims(web),unclaimed);
  assert.deepEqual(await claims(course),claimed);
  await course.evaluate(()=>{location.hash='/home';});
  assert.deepEqual(await claims(course),unclaimed);
  await course.evaluate(()=>{location.hash='/live?course_id=settings';});
  assert.deepEqual(await claims(course),claimed);
  await scope.selectOption('all');
  await web.waitForFunction(()=>{const e=new MouseEvent('mousedown',{button:1,cancelable:true,bubbles:true,composed:true});document.querySelector('a').dispatchEvent(e);return !e.defaultPrevented;});
  await web.bringToFront();
  await web.mouse.move(180,180);await web.mouse.down({button:'middle'});
  await webUi.locator('#ai-crop[aria-label="拖框截图"]').waitFor();
  await web.keyboard.press('Escape');await web.mouse.up({button:'middle'});
  assert.deepEqual(await claims(web,'a[href="/next"]'),unclaimed);
  await webUi.getByRole('button',{name:'历史对话',exact:true}).click();
  await webUi.locator('#ai-questions').waitFor();
  await webUi.locator('#ai-questions-close').click();
  await popup.locator('#full-settings').evaluate(button=>button.click());
  const pageScope=webUi.getByRole('combobox',{name:'中键截图'});
  assert.equal(await pageScope.inputValue(),'all');
  await pageScope.selectOption('off');
  assert.equal(await scope.inputValue(),'off');
  assert.deepEqual(await claims(course),unclaimed);
  await webUi.locator('#settings-close').click();
  await webUi.locator('#web-page-ask').click();
  await webUi.locator('#ai-crop-image').waitFor();
  await web.keyboard.press('Escape');
  await toggle.uncheck();await toolbar.waitFor({state:'hidden'});
  await web.reload();await webUi.waitFor();assert.equal(await toolbar.isVisible(),false);
  await web.bringToFront();
  const tabCount=context.pages().length;
  await popup.locator('#open-account').evaluate(button=>button.click());
  await webUi.getByRole('heading',{name:'我的学习账号',exact:true}).waitFor();
  await webUi.locator('#settings-connection').waitFor();
  await webUi.locator('#gateway-usage').waitFor();
  assert.equal(context.pages().length,tabCount);
  await webUi.locator('#settings-close').click();

  await popup.locator('#open-capture').evaluate(button=>button.click());
  await webUi.locator('#ai-crop-image').waitFor();
  await web.keyboard.press('Escape');
  await webUi.locator('#ai-crop').waitFor({state:'hidden'});

  await popup.locator('#full-settings').evaluate(button=>button.click());
  await webUi.locator('#settings-capture').waitFor();
  await webUi.getByRole('switch',{name:'显示右下角工具条'}).check();
  await webUi.locator('#settings-close').click();await toolbar.waitFor();
  await course.bringToFront();await courseUi.locator('#settings-open').click();
  await courseUi.locator('#settings-tab-capture').click();
  const courseToggle=courseUi.getByRole('switch',{name:'显示右下角工具条'});
  const track=()=>courseToggle.evaluate(el=>getComputedStyle(el).backgroundColor);
  assert.notEqual(await track(),'rgb(255, 255, 255)');
  const enabledTrack=await track();
  await courseToggle.uncheck();assert.notEqual(await track(),enabledTrack);
  await courseToggle.check();
  await courseUi.getByRole('combobox',{name:'中键截图'}).selectOption('classroom');
  await courseUi.locator('#settings-card').screenshot({path:'dist/capture-settings-desktop.png'});
  await courseUi.locator('#settings-tab-ai').click();
  assert.equal(await courseUi.getByRole('combobox',{name:'默认讲解方式'}).isVisible(),true);
  assert.equal(await courseUi.locator('#ai-prompt-management').evaluate(node=>node.open),false);
  await courseUi.getByText('管理讲解方式和提示词',{exact:true}).click();
  assert.ok(await courseUi.locator('#ai-prompt-list').isVisible());
  await courseUi.locator('#settings-tab-translation').click();
  assert.equal(await courseUi.locator('#translation-batch-size').isVisible(),false);
  await courseUi.getByText('高级翻译设置',{exact:true}).click();
  assert.equal(await courseUi.locator('#translation-batch-size').isVisible(),true);
  await course.setViewportSize({width:360,height:740});
  await courseUi.locator('#settings-picker').selectOption('capture');
  const content=courseUi.locator('#settings-content');
  assert.equal(await content.evaluate(el=>el.scrollWidth>el.clientWidth),false);
  await courseUi.locator('#settings-card').screenshot({path:'dist/capture-settings-mobile.png'});
  await worker.evaluate(async()=>{await chrome.storage.local.remove('middle-capture-scope');await chrome.storage.local.set({'ai-learning-settings-v1':{middleClick:false}});});
  await course.waitForFunction(()=>document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('.zy-capture-row select').value==='off');
  await worker.evaluate(async()=>{await chrome.storage.local.remove('gateway-account-v1');});
  await web.bringToFront();
  await popup.locator('#open-account').evaluate(button=>button.click());
  await webUi.locator('#gateway-login-form').waitFor();
  assert.equal(await webUi.locator('#gateway-email').evaluate(input=>input.getRootNode().activeElement===input),true);
  assert.equal(context.pages().length,tabCount);
  assert.deepEqual(errors,[]);
  console.log('PASS: direct history, quick settings, in-page account, native screenshot with hidden launcher, preference sync, and compact settings.');
 }finally{await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
