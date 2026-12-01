const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
  await page.route('https://interactivemeta.cmc.zju.edu.cn/**',route=>route.fulfill({body:'<!doctype html><html><title>真实课件截图集成回归</title><body></body></html>',contentType:'text/html'}));await page.goto('https://interactivemeta.cmc.zju.edu.cn/#/replay?course_id=fixture&sub_id=1');
  const sourceURL=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=1600;c.height=900;const ctx=c.getContext('2d');for(const [color,x,y] of [['rgb(220,40,40)',0,0],['rgb(40,180,70)',800,0],['rgb(30,90,220)',0,450],['rgb(245,200,30)',800,450]]){ctx.fillStyle=color;ctx.fillRect(x,y,800,450);}ctx.fillStyle='#fff';ctx.fillRect(0,0,24,900);ctx.fillRect(1576,0,24,900);return c.toDataURL();});
  const png=Buffer.from(sourceURL.split(',')[1],'base64');
  // Cross-origin school images have no CORS header, matching the legacy HTTP classroom.
  for(const scheme of ['http','https'])await page.route(scheme+'://ppt.cmc.zju.edu.cn/**',route=>route.fulfill({body:png,contentType:'image/png'}));
  await page.setContent('<style>body{margin:0;background:#19251f}#player{position:relative;width:1200px;height:760px;background:#111}#player:fullscreen{width:100vw;height:100vh}#mainVideo{width:100%;height:100%}#pane-ppt,#pane-voice{display:none}</style><main id="player"><video id="mainVideo" autoplay muted playsinline></video></main><div id="pane-voice"><div class="trans-item"><div class="item-title">00:00:00</div><div class="trans-lan"><div>本页有四种颜色，代表课程图表的四个象限。</div></div></div></div><div id="pane-ppt"><div class="tab-ppt"><img src="http://ppt.cmc.zju.edu.cn/fixture/course-ppt.png"><span class="time">00:00:00</span></div></div>');
  await page.evaluate(async ({sourceURL,promptCatalog,replayVideo})=>{
   for(const img of document.querySelectorAll('#pane-ppt img'))Object.defineProperty(img,'currentSrc',{get:()=>img.src}); // Preserve legacy HTTP course metadata even when Chrome upgrades its load.
   window.sourceURL=sourceURL;window.schoolBlob=await (await fetch(sourceURL)).blob();window.values={'cache-auto':false,'gateway-guide-no-remind-v2':true,'gateway-account-v1':{url:'https://fixture-gateway.test',token:'fixture-session'}};
   window.GM_getValue=(k,d)=>values[k]??d;window.GM_setValue=(k,v)=>values[k]=v;window.GM_deleteValue=k=>delete values[k];window.GM_registerMenuCommand=()=>{};
   window.aiBodies=[];window.schoolReads=[];window.shares=0;window.nativeCalls=0;window.otherRequests=[];
   window.GM_xmlhttpRequest=o=>{let aborted=false;queueMicrotask(()=>{if(aborted)return;
    if(o.method==='GET'&&o.url==='https://ppt.cmc.zju.edu.cn/fixture/course-ppt.png'){schoolReads.push(o.url);o.onload({status:200,response:schoolBlob});return;}
    if(o.url==='https://fixture-gateway.test/v1/learning/jobs/create'){aiBodies.push(JSON.parse(o.data));o.onload({status:200,responseText:JSON.stringify({id:'fixture-job-'+aiBodies.length})});return;}
    if(o.url==='https://fixture-gateway.test/v1/learning/jobs/poll'){o.onload({status:200,responseText:JSON.stringify({state:'complete',text:'本地模拟 AI 已识别四个色块。',response:{output:[{type:'message',content:[{type:'output_text',text:'本地模拟 AI 已识别四个色块。'}]}]}})});return;}
    if(o.url==='https://fixture-gateway.test/v1/prompts'){o.onload({status:200,responseText:JSON.stringify({prompts:promptCatalog.map(p=>({...p,scope:'official',revision:1}))})});return;}
    if(o.url==='https://fixture-gateway.test/v1/me'){o.onload({status:200,responseText:JSON.stringify({username:'fixture',permissions:{learning:true,translation:true,speech:true},usage:{month:'2026-10',requests:0,request_limit:100,total_tokens:0,audio_seconds:0,audio_limit:100}})});return;}
    if(o.url==='https://fixture-gateway.test/v1/activity'){o.onload?.({status:200,responseText:'{}'});return;}
    otherRequests.push(o.url);o.onerror?.(Error('No external requests allowed in integration fixture'));
   });return{abort(){aborted=true;o.onabort?.();}};};
   Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getDisplayMedia:async()=>{shares++;throw Error('Classroom screenshot must not request sharing');}}});
   const video=document.querySelector('#mainVideo');video.src=replayVideo;await video.play();video.pause();Object.defineProperties(video,{duration:{get:()=>3600},currentTime:{get:()=>0},paused:{get:()=>true}});
  },{sourceURL,replayVideo:'data:video/mp4;base64,'+fs.readFileSync('.test-media/lecture.mp4').toString('base64'),promptCatalog:JSON.parse(fs.readFileSync('backend/official-prompts.json','utf8'))});
  await page.addScriptTag({content:fs.readFileSync('zhiyun-subtitles.user.js','utf8').replace(/const DEFAULT_ORIGIN=[^;]+;/,'const DEFAULT_ORIGIN="";')});
  const ui=page.locator('#zy-subtitle-host'),preview=ui.locator('#ai-crop-preview');await ui.locator('#show-slides').waitFor();await page.waitForTimeout(500);await ui.locator('#show-slides').click();await ui.locator('#slide-image').evaluate(e=>e.decode());await ui.locator('#show-slides').click();await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='player');await page.waitForTimeout(180);
  const layout=()=>page.evaluate(()=>{const host=document.querySelector('#zy-subtitle-host'),shadow=host.shadowRoot;return{fullscreen:document.fullscreenElement?.id,hostVisible:getComputedStyle(host).visibility,window:[innerWidth,innerHeight],slide:shadow.querySelector('#slides').getBoundingClientRect().toJSON(),image:shadow.querySelector('#slide-image').getBoundingClientRect().toJSON(),video:document.querySelector('#mainVideo').getBoundingClientRect().toJSON(),slideStyle:shadow.querySelector('#slides').getAttribute('style'),bodyWidth:document.body.scrollWidth};});
  const before=await layout();assert.equal(before.fullscreen,'player');assert.equal(before.hostVisible,'visible');assert.equal(await ui.locator('#show-slides').textContent(),'收起 PPT');
  assert.match(await ui.locator('#slide-image').getAttribute('src'),/^http:\/\/ppt\.cmc\.zju\.edu\.cn/);
  const pixels=async (source,points=[[.2,.2],[.8,.2],[.2,.8],[.8,.8]])=>page.evaluate(({source,points})=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const ctx=c.getContext('2d');ctx.drawImage(i,0,0);resolve({size:[c.width,c.height],colors:points.map(([x,y])=>[...ctx.getImageData(Math.floor(c.width*x),Math.floor(c.height*y),1,1).data].slice(0,3))});};i.onerror=reject;i.src=source;}),{source,points});
  const expectColors=value=>{const expected=[[220,40,40],[40,180,70],[30,90,220],[245,200,30]];for(let i=0;i<4;i++)for(let channel=0;channel<3;channel++)assert.ok(Math.abs(value.colors[i][channel]-expected[i][channel])<15,'PPT pixels '+i+': '+value.colors[i]);};
  const imageRect=before.image,center={x:imageRect.x+imageRect.width/2,y:imageRect.y+imageRect.height/2};
  const checkFocus=({slide,video},stageWidth)=>{
   assert.ok(slide.x<20&&slide.y<20&&slide.width>stageWidth*.6);
   assert.ok(Math.abs(slide.height-slide.width*9/16)<2);
   assert.ok(video.x>=slide.right&&video.y>slide.y&&video.right<=stageWidth);
  };
  checkFocus(before,1440);
  const rendered=await ui.locator('#slide-viewport').screenshot();
  const edges=await pixels('data:image/png;base64,'+rendered.toString('base64'),[[.01,.45],[.99,.45]]);
  assert.ok(edges.colors.every(rgb=>rgb.every(channel=>channel>245)),'both white edges of the wide slide remain visible in the taller viewport');
  await page.mouse.move(center.x-100,center.y-100);await page.mouse.down({button:'middle'});await ui.locator('#ai-crop-selection').waitFor();await page.mouse.move(center.x+100,center.y+100,{steps:10});await page.mouse.up({button:'middle'});await preview.waitFor();expectColors(await pixels(await preview.evaluate(c=>c.toDataURL())));assert.deepEqual(await layout(),before,'actual userscript middle drag preserves fullscreen and classroom layout');assert.equal(await page.evaluate(()=>shares),0);assert.equal(await page.evaluate(()=>nativeCalls),0);assert.ok(await page.evaluate(()=>schoolReads.length)>=1,'tainted HTTP school image was read via GM HTTPS Blob');
  assert.equal(await ui.locator('#ai-crop-use').isHidden(),true,'first screenshot has no previous conversation');await ui.locator('#ai-crop-send').click();await page.waitForFunction(()=>aiBodies.length===1);expectColors(await pixels(await page.evaluate(()=>aiBodies[0].input.at(-1).content.find(x=>x.type==='input_image').image_url)));await ui.locator('#ai-log').getByText('本地模拟 AI 已识别四个色块。').waitFor();assert.deepEqual(await layout(),before);await ui.locator('#ai-close').click();
  // A normal middle click in the actual fullscreen classroom also selects the PPT immediately.
  await page.mouse.click(center.x,center.y,{button:'middle'});await preview.waitFor();expectColors(await pixels(await preview.evaluate(c=>c.toDataURL())));const pageBounds=await ui.locator('#slide-viewport').boundingBox();assert.deepEqual(await preview.boundingBox(),pageBounds);assert.equal(await page.evaluate(()=>shares),0);assert.equal(await page.evaluate(()=>nativeCalls),0);await ui.locator('#ai-crop-cancel').click();assert.deepEqual(await layout(),before);
  // Middle capture must not leave the slide viewport in its left-button drag state.
  const manualGeometry=await page.evaluate(()=>values['ppt-free-window-v2']??null);
  await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement);await page.waitForTimeout(180);
  let windowed=await layout();assert.equal(windowed.fullscreen,undefined);checkFocus(windowed,1200);assert.equal(await ui.evaluate(host=>host.parentElement===document.body),true);
  await page.setViewportSize({width:1000,height:700});await page.waitForTimeout(180);windowed=await layout();checkFocus(windowed,1000);
  await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(180);await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='player');await page.waitForTimeout(180);assert.deepEqual(await layout(),before,'re-entering fullscreen restores current PPT and video geometry');assert.deepEqual(await page.evaluate(()=>values['ppt-free-window-v2']??null),manualGeometry,'capture and fullscreen transitions preserve manual PPT geometry');
  // Exercise the shared launcher action and actual getSlide callback from the full installer.
  await ui.locator('#collapse').click();await ui.locator('#compact-explain').click();await page.waitForFunction(()=>aiBodies.length===2);const original=await pixels(await page.evaluate(()=>aiBodies[1].input.at(-1).content.find(x=>x.type==='input_image').image_url));assert.deepEqual(original.size,[1600,900]);expectColors(original);assert.doesNotMatch(await ui.locator('#ai-status').textContent(),/未授权|尚未授权/);assert.deepEqual(await layout(),before);assert.equal(await page.evaluate(()=>shares),0);assert.equal(await page.evaluate(()=>nativeCalls),0);assert.deepEqual(await page.evaluate(()=>otherRequests),[]);assert.ok((await page.evaluate(()=>schoolReads)).every(url=>url.startsWith('https://')));assert.deepEqual(errors,[]);
  await ui.getByRole('button',{name:'添加 PPT 到对话'}).click();
  const attachment=ui.locator('#ai-attachment');
  await attachment.getByText('PPT 第 1 页已添加').waitFor();
  expectColors(await pixels(await attachment.locator('img').getAttribute('src')));
  assert.equal(await page.evaluate(()=>aiBodies.length),2);
  assert.equal(await preview.count(),0);
  await ui.getByRole('button',{name:'移除 PPT'}).click();
  assert.equal(await attachment.isHidden(),true);
  await page.screenshot({path:'.test-media/classroom-ppt-integration-regression.png'});
  await ui.locator('#ai-close').click();
  await ui.locator('#slides').hover();
  const zoom=ui.getByRole('slider',{name:'PPT 缩放'});
  await zoom.press('End');
  assert.equal(await zoom.inputValue(),'300');
  assert.deepEqual((await layout()).slide,before.slide);
  const zoomed=await layout();
  await page.mouse.move(center.x,center.y);
  await page.mouse.down();
  await page.mouse.move(center.x+52,center.y-38,{steps:5});
  await page.mouse.up();
  assert.notEqual((await layout()).image.x,zoomed.image.x);
  assert.deepEqual((await layout()).slide,before.slide,'dragging a zoomed image moves content within its window');
  await page.mouse.click(center.x,center.y,{button:'middle'});
  await preview.waitFor();
  assert.deepEqual(await preview.boundingBox(),await ui.locator('#slide-viewport').boundingBox());
  await ui.locator('#ai-crop-cancel').click();
  await ui.locator('#slides').hover();
  await ui.getByRole('button',{name:'适应整页',exact:true}).click();
  assert.equal(await zoom.inputValue(),'100');
  assert.deepEqual(await layout(),before);
  console.log('PASS: complete userscript classroom focus/fullscreen, actual getSlide and middle drag/compact-explain, real PPT pixels via HTTP-to-HTTPS GM Blob, local mock AI, no sharing or native capture and no layout change.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
