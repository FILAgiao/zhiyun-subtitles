const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const dir=path.resolve(process.env.ZY_TEST_EXTENSION_DIR||'dist/extension'),context=await chromium.launchPersistentContext(path.resolve('.test-media/live-extension-'+Date.now()),{headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',viewport:{width:1920,height:1080},args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
 try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');await worker.evaluate(async()=>{globalThis.fetch=async()=>{throw Error('Live test must not call paid services');};await chrome.storage.local.set({'cache-auto':false,'gateway-guide-no-remind-v2':true});});
  await context.route('https://interactivemeta.cmc.zju.edu.cn/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:fs.readFileSync('fixtures/live-classroom.html','utf8')}));
  await context.route('https://ppt.cmc.zju.edu.cn/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><rect width="1200" height="675" fill="#fff9e9"/><text x="80" y="110" font-size="45">LIVE PPT / 02</text><text x="80" y="200" font-size="28">Event Study Estimates</text></svg>'}));
  await context.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{const canvas=document.createElement('canvas');canvas.width=1100;canvas.height=620;const ctx=canvas.getContext('2d');ctx.fillStyle='#263d4c';ctx.fillRect(0,0,1100,620);ctx.fillStyle='#fff';ctx.font='40px sans-serif';ctx.fillText('Local live MediaStream',40,100);const v=document.querySelector('#live-video');v.srcObject=canvas.captureStream(25);v.muted=true;v.play();window.liveSource=v.srcObject;window.livePaint=setInterval(()=>{ctx.fillStyle='#73a994';ctx.fillRect(20,600,Math.floor(performance.now()/30)%1050,8);},40); }));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('https://interactivemeta.cmc.zju.edu.cn/#/live?course_id=causal&sub_id=20261020');const ui=page.locator('#zy-subtitle-host');await ui.locator('#video-edit-box').waitFor();await page.waitForTimeout(200);
  const video=page.locator('#live-video'),before=await video.boundingBox(),handle=await ui.locator('#video-edit-box').boundingBox();await page.mouse.move(handle.x+40,handle.y+10);await page.mouse.down();await page.mouse.move(handle.x+65,handle.y+30,{steps:5});await page.mouse.up();const after=await video.boundingBox();assert.ok(Math.abs(after.x-before.x-25)<1&&Math.abs(after.y-before.y-20)<1);
  await ui.locator('#show-slides').click();await ui.locator('#slide-image').evaluate(e=>e.decode());assert.equal(await ui.locator('#slide-page').textContent(),'2 / 2');assert.match(await ui.locator('#slide-image').getAttribute('src'),/\/200.jpg$/);assert.equal(await ui.locator('#show-slides').textContent(),'放大 PPT');
  assert.equal(await video.evaluate(v=>v.controls),true);assert.ok(await ui.locator('#zy-playback').isHidden());await page.keyboard.press('Space');assert.equal(await video.evaluate(v=>v.paused),true);await page.keyboard.press('Space');await page.waitForFunction(()=>!document.querySelector('video').paused);assert.equal(await video.evaluate(v=>v.srcObject===window.liveSource),true);
  await ui.locator('#show-slides').click();
  await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>!!document.fullscreenElement);await ui.locator('#slide-image').evaluate(e=>e.decode());assert.ok(await ui.locator('#slides').isVisible());assert.ok(await ui.locator('#zy-playback').isHidden());assert.equal(await video.evaluate(v=>v.controls),true);assert.equal(await video.evaluate(v=>v.srcObject===window.liveSource),true);
  await page.evaluate(()=>{
   document.body.insertAdjacentHTML('beforeend','<div id="pane-voice" hidden><div class="trans-item active"><div class="item-title">00:00:00</div><div class="trans-lan"><div>请看课件上的分类树。</div></div></div></div>');
  });
  const caption=ui.locator('#caption');
  await caption.getByText('请看课件上的分类树。').waitFor();
  const slide=await ui.locator('#slides').boundingBox(),picture=await video.boundingBox(),subtitle=await caption.boundingBox();
  assert.ok(slide.x<20&&slide.y<20&&slide.width>1150,'1080p fullscreen keeps a large PPT at the upper left');
  assert.ok(picture.x>slide.x+slide.width&&picture.y>550&&picture.y+picture.height>950,'live video is docked to the lower right');
  assert.ok(subtitle.y>=slide.y+slide.height&&subtitle.y<slide.y+slide.height+16&&subtitle.x+subtitle.width<=slide.x+slide.width,'live subtitles sit under the PPT');
  await ui.locator('#collapse').click();await page.screenshot({path:'.test-media/live-focus-extension.png'});await ui.locator('#compact').click();
  await page.evaluate(()=>document.exitFullscreen());await page.waitForTimeout(200);
  await ui.locator('#show-slides').click();await page.waitForTimeout(180);const restored=await video.boundingBox();for(const key of ['x','y','width','height'])assert.ok(Math.abs(restored[key]-after[key])<1);assert.equal(await video.evaluate(v=>v.srcObject===window.liveSource),true);assert.deepEqual(errors,[]);
  console.log('PASS: real Edge MV3 isolated content script with a real local MediaStream; no drag jump; first-click current full PPT; pause/resume without replacing stream; fullscreen PPT and native live controls; manual solo geometry restored.');
 }finally{await context.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
