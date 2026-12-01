const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const native=process.argv.includes('--extension');
const schoolSlide='https://ppt.cmc.zju.edu.cn/layout/2.png';
const slidePng='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAWQAAAAASUVORK5CYII=';
const courseOffsetKey='ppt-offset:'+JSON.stringify(['layout-update','1',null]);
(async()=>{
 let browser;const viewport={width:1440,height:1000},executablePath=native?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
 const context=native?await chromium.launchPersistentContext(path.resolve('.test-media/classroom-layout-'+Date.now()),{headless:true,executablePath,viewport,args:['--disable-extensions-except='+path.resolve(process.env.ZY_TEST_EXTENSION_DIR||'dist/extension'),'--load-extension='+path.resolve(process.env.ZY_TEST_EXTENSION_DIR||'dist/extension')]}):await(browser=await chromium.launch({headless:true,executablePath})).newContext({viewport});
 try{
  const worker=native?(context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')):null;
  const account={id:87,username:'Layout fixture',membership:{active:true,plan:'pro',expires:Math.floor(Date.now()/1000)+86400},permissions:{learning:true,learning_records:true,translation:true,speech:false}};
  const settings={'cache-auto':false,'gateway-guide-no-remind-v2':true,'gateway-account-v1':{url:'https://47.77.182.216.sslip.io/gateway',token:'layout-fixture'},[courseOffsetKey]:-60};
  const aiAnswer={state:'complete',text:'当前课件讲解完成。',response:{output:[{type:'message',content:[{type:'output_text',text:'当前课件讲解完成。'}]}]}};
  if(worker)await worker.evaluate(async({account,settings,schoolSlide,slidePng,aiAnswer})=>{
   globalThis.explanationRequests=[];
   globalThis.fetch=async(url,options)=>{
    if(url===schoolSlide)return new Response(Uint8Array.from(atob(slidePng),c=>c.charCodeAt(0)),{headers:{'Content-Type':'image/png'}});
    let body={conversations:[]};
    if(url.endsWith('/me'))body=account;
    if(url.endsWith('/prompts'))body={prompts:[]};
    if(url.endsWith('/learning/jobs/create')){explanationRequests.push(JSON.parse(options.body));body={id:'layout-test-job'};}
    if(url.endsWith('/learning/jobs/poll'))body=aiAnswer;
    return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
   };
   await chrome.storage.local.set(settings);
  },{account,settings,schoolSlide,slidePng,aiAnswer});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
  const classroomHTML='<style>body{margin:0;background:#273441}.cmc-main{position:relative;left:100px;top:110px;width:1000px;height:620px}.cmc-main:not(:fullscreen){transform:translateZ(0)}.cmc-main:fullscreen{left:0;top:0;width:100vw;height:100vh;background:#111}.cmc-player{position:absolute;inset:0}.player-content{position:relative;height:calc(100% - 50px)}.cmc-video{position:absolute;inset:0}video{width:100%;height:100%;background:#19232e}.control-content{position:absolute;bottom:0;width:100%;height:50px;background:#dedede}#pane-voice,#pane-ppt{position:absolute;top:1800px}</style><div class="cmc-main" id="cmc_video"><div class="cmc-player"><div class="player-content"><div class="cmc-video"><video controls></video></div></div><div class="control-content">School controls</div></div></div><div id="pane-voice"><div class="trans-item"><div class="item-title">00:00:00</div><div class="trans-lan"><div>Layout lesson subtitle</div></div></div></div><div id="pane-ppt"><div class="tab-ppt"><span class="time">00:00:00</span><img src="https://slides.test/1.svg"></div></div>';
  await page.route('https://interactivemeta.cmc.zju.edu.cn/**',r=>r.fulfill({contentType:'text/html',body:classroomHTML}));
  await page.route('https://slides.test/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#fff9df"/><text x="80" y="120" font-size="50">Layout lesson</text></svg>'}));
  await page.route(schoolSlide,r=>r.fulfill({contentType:'image/png',body:Buffer.from(slidePng,'base64')}));

  await page.goto('https://interactivemeta.cmc.zju.edu.cn/#/replay?course_id=layout-update&sub_id=1');
  if(native)await page.locator('#cmc_video video').evaluate(async(v,src)=>{v.src=src;v.muted=true;await v.play();v.pause();},'data:video/mp4;base64,'+fs.readFileSync('.test-media/lecture.mp4').toString('base64'));
  if(!native)await page.evaluate(({account,settings,schoolSlide,slidePng,aiAnswer})=>{
   window.values=settings;window.explanationRequests=[];
   window.GM_getValue=(k,d)=>values[k]??d;window.GM_setValue=(k,v)=>values[k]=v;window.GM_deleteValue=k=>delete values[k];window.GM_registerMenuCommand=()=>{};
   window.GM_xmlhttpRequest=o=>{
    let aborted=false;
    queueMicrotask(()=>{
     if(aborted)return;
     if(o.url===schoolSlide){o.onload({status:200,response:new Blob([Uint8Array.from(atob(slidePng),c=>c.charCodeAt(0))],{type:'image/png'})});return;}
     let body={conversations:[]};
     if(o.url.endsWith('/me'))body=account;
     if(o.url.endsWith('/prompts'))body={prompts:[]};
     if(o.url.endsWith('/learning/jobs/create')){explanationRequests.push(JSON.parse(o.data));body={id:'layout-test-job'};}
     if(o.url.endsWith('/learning/jobs/poll'))body=aiAnswer;
     o.onload?.({status:200,responseText:JSON.stringify(body)});
    });
    return {abort(){aborted=true;}};
   };
   const v=document.querySelector('video');Object.defineProperties(v,{duration:{get:()=>3600},currentTime:{get:()=>10},paused:{get:()=>true},readyState:{get:()=>3},videoWidth:{get:()=>1920},videoHeight:{get:()=>1080}});
  },{account,settings,schoolSlide,slidePng,aiAnswer});
  if(!native)await page.addScriptTag({content:fs.readFileSync(process.env.CLASSROOM_SCRIPT||'zhiyun-subtitles.user.js','utf8').replace(/const DEFAULT_ORIGIN=[^;]+;/,'const DEFAULT_ORIGIN="";')});
  const ui=page.locator('#zy-subtitle-host');await ui.locator('#classroom-caption-source').waitFor();await page.waitForTimeout(650);if(!native)await ui.locator('[data-login-required]').evaluateAll(nodes=>nodes.forEach(n=>{n.dataset.loginRequired='false';n.setAttribute('aria-disabled','false');}));
  assert.equal(await ui.locator('#classroom-source-retry,#slide-explain').count(),0);assert.match(await ui.locator('#classroom-translation-source').textContent(),/译关/);assert.match(await ui.locator('#classroom-caption-source').textContent(),/字幕 1/);assert.match(await ui.locator('#classroom-ppt-source').textContent(),/PPT 1/);
  const statusTops=await ui.locator('#classroom-sources > span').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().top));assert.ok(Math.max(...statusTops)-Math.min(...statusTops)<2,'all source counts share a line');
  await ui.locator('#collapse').click();const launcher=ui.locator('#compact-launcher');assert.ok(await launcher.isVisible());assert.deepEqual(await launcher.locator(':scope > button').evaluateAll(nodes=>nodes.map(n=>n.id)),['compact','compact-explain','compact-history']);
  let box=await launcher.boundingBox();
  assert.ok(box.x>1000&&box.x+box.width<1440,'launcher starts at the top right');
  const explain=ui.locator('#compact-explain');
  const compact=ui.locator('#compact');
  async function dragShortcut(button,x,y){
   const start=await button.boundingBox();
   await page.mouse.move(start.x+start.width/2,start.y+start.height/2);
   await page.mouse.down();
   await page.mouse.move(x,y,{steps:8});
   await page.mouse.up();
   return launcher.boundingBox();
  }
  const covered=await explain.boundingBox();
  const coveredPoint={x:covered.x+covered.width/2,y:covered.y+covered.height/2};
  await page.evaluate(({x,y})=>{
   const control=document.createElement('button');
   control.id='covered-classroom-control';
   control.textContent='原网页控件';
   Object.assign(control.style,{position:'fixed',left:(x-45)+'px',top:(y-14)+'px'});
   control.onclick=()=>control.dataset.clicked='true';
   document.body.append(control);
   const explain=document.getElementById('zy-subtitle-host').shadowRoot.getElementById('compact-explain');
   explain.addEventListener('click',()=>explain.dataset.clicked='true');
  },coveredPoint);
  box=await dragShortcut(explain,360,320);
  assert.ok(box.x<400&&box.y>200,'dragging the PPT shortcut moves the whole launcher');
  assert.equal(await explain.getAttribute('data-clicked'),null,'dragging does not request an explanation');
  assert.ok(await ui.locator('#ai-learning').isHidden());
  await page.mouse.click(coveredPoint.x,coveredPoint.y);
  assert.equal(await page.locator('#covered-classroom-control').getAttribute('data-clicked'),'true','the underlying classroom control is usable again');
  box=await dragShortcut(compact,1439,999);
  assert.ok(box.x>1000&&box.y>850&&box.x+box.width<=1433&&box.y+box.height<=993,'the entire launcher fits at the bottom right edge');
  assert.ok(await ui.locator('#panel').isHidden(),'dragging the classroom shortcut does not expand it');
  const saved=native
   ?await context.serviceWorkers()[0].evaluate(async()=>(await chrome.storage.local.get('classroom-launcher-position-v1'))['classroom-launcher-position-v1'])
   :await page.evaluate(()=>values['classroom-launcher-position-v1']);
  assert.ok(Math.abs(saved.x-box.x)<1&&Math.abs(saved.y-box.y)<1,'the last drag position is stored');
  await page.setViewportSize({width:900,height:620});
  await page.waitForFunction(()=>{
   const rect=document.getElementById('zy-subtitle-host').shadowRoot.getElementById('compact-launcher').getBoundingClientRect();
   return rect.width&&rect.right<=innerWidth-7&&rect.bottom<=innerHeight-7;
  });
  await page.setViewportSize(viewport);
  const expected=box;
  await ui.locator('#compact-history').click();
  await ui.locator('#ai-learning').waitFor({state:'visible'});
  await ui.locator('#ai-close').click();
  await launcher.waitFor({state:'visible'});
  box=await launcher.boundingBox();
  assert.ok(Math.abs(box.x-expected.x)<1&&Math.abs(box.y-expected.y)<1,'resizing and opening AI keep the chosen position');
  const click=await compact.boundingBox();
  await page.mouse.move(click.x+click.width/2,click.y+click.height/2);
  await page.mouse.down();await page.mouse.move(click.x+click.width/2+2,click.y+click.height/2+1);await page.mouse.up();
  assert.ok(await ui.locator('#panel').isVisible(),'an ordinary click with slight pointer movement still expands the panel');
  await ui.locator('#show-slides').click();await ui.locator('#slide-image').evaluate(img=>img.decode());await page.waitForTimeout(180);
  let ppt=await ui.locator('#slides').boundingBox(),video=await page.locator('#cmc_video video').boundingBox();assert.ok(Math.abs(ppt.width-video.width)<3,'PPT and video receive equal width');assert.ok(video.width>480&&video.width<505,'video occupies half of the original classroom');assert.ok(Math.abs(video.width/video.height-16/9)<.01,'video keeps its intrinsic aspect ratio');assert.ok(ppt.x+ppt.width<=video.x,'side by side media do not overlap');await ui.locator('#collapse').click();await page.screenshot({path:'.test-media/classroom-layout-'+(native?'extension':'userscript')+'-split.png'});await ui.locator('#compact').click();
  assert.ok(await ui.locator('#slide-close').isHidden());await ui.locator('#slides').hover();await ui.locator('#ppt-sync-toggle').click();assert.equal(await ui.locator('#ppt-sync-toggle').textContent(),'−');assert.equal(await ui.locator('#slide-toolbar').evaluate(e=>[...e.children].filter(n=>!n.hidden).at(-1).id),'ppt-sync-toggle','minus is the rightmost visible toolbar control');await ui.locator('#ppt-sync-toggle').click();
  await ui.locator('#show-slides').click();assert.equal(await ui.locator('#show-slides').textContent(),'收起 PPT');const ordinary=await ui.locator('#slides').boundingBox();await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='cmc_video');await page.waitForTimeout(250);const enlarged=await ui.locator('#slides').boundingBox();assert.ok(enlarged.width>ordinary.width+100,'focus PPT enlarges with fullscreen');
  const insetVideo=await page.locator('#cmc_video .cmc-video > video').boundingBox();
  assert.ok(enlarged.x<20&&enlarged.y<20&&enlarged.width>viewport.width*.6,'focus PPT is large and anchored to the upper left');
  assert.ok(insetVideo.width<enlarged.width*.6&&insetVideo.x>enlarged.x+enlarged.width,'focus video is smaller and to the right of the slide');
  assert.ok(insetVideo.y>viewport.height*.5&&viewport.height-(insetVideo.y+insetVideo.height)<100,'focus video sits just above the bottom controls');
  assert.ok(viewport.width-(insetVideo.x+insetVideo.width)<20,'focus video is anchored to the right edge');
  assert.ok(Math.abs(enlarged.width/enlarged.height-16/9)<.02,'focus slide frame follows the picture');
  const assertFocusCaption=async slide=>{
   const caption=await ui.locator('#caption').boundingBox();
   assert.ok(caption && caption.y>=slide.y+slide.height && caption.y<slide.y+slide.height+16,'subtitles are directly below the slide');
   assert.ok(Math.abs(caption.x+caption.width/2-slide.x-slide.width/2)<2,'subtitles are centered on the slide');
  };
  await assertFocusCaption(enlarged);
  await ui.locator('#placement').evaluate(select=>select.value='overlay');
  await page.waitForTimeout(160);
  await assertFocusCaption(enlarged);
  await ui.locator('#placement').evaluate(select=>select.value='below');
  await ui.locator('#collapse').click();
  await page.screenshot({path:'.test-media/classroom-focus-'+(native?'extension':'userscript')+'.png'});
  await ui.locator('#compact').click();
  assert.equal(await ui.locator('#slide-image').evaluate(img=>getComputedStyle(img).objectFit),'contain');
  const resize=await ui.locator('#slide-resize').boundingBox();await page.mouse.move(resize.x+10,resize.y+10);await page.mouse.down();await page.mouse.move(resize.x+260,resize.y+180,{steps:5});await page.mouse.up();
  assert.equal(await ui.locator('#slide-image').evaluate(img=>getComputedStyle(img).objectFit),'contain','a manual resize keeps the full slide visible');
  await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>!document.fullscreenElement);await page.waitForTimeout(250);
  const restored=await ui.locator('#slides').boundingBox();assert.ok(Math.abs(restored.width-ordinary.width)<3,'exiting fullscreen drops oversized fullscreen geometry');assert.ok(restored.x>=0&&restored.y>=0&&restored.x+restored.width<=1440&&restored.y+restored.height<=1000,'restored PPT fits the page');assert.equal(await ui.locator('#focus-fullscreen').textContent(),'课堂全屏');await ui.locator('#collapse').click();await page.screenshot({path:'.test-media/classroom-layout-'+(native?'extension':'userscript')+'-exit.png'});await ui.locator('#compact').click();
  await assertFocusCaption(restored);
  await ui.locator('#show-slides').click();assert.ok(await ui.locator('#slides').isHidden());assert.equal(await page.locator('#cmc_video video').getAttribute('data-zy-moved-video'),null,'closing restores website video positioning');
  await page.locator('#pane-ppt').evaluate((pane,url)=>pane.insertAdjacentHTML('beforeend','<div class="tab-ppt"><span class="time">00:01:00</span><img src="'+url+'"></div>'),schoolSlide);
  await ui.locator('#focus-fullscreen').click();
  await page.waitForFunction(()=>document.fullscreenElement?.id==='cmc_video');
  const videoLocator=page.locator('#cmc_video .cmc-video > video');
  const fullscreenVideo=await videoLocator.boundingBox();
  await ui.locator('#collapse').click();
  await explain.click();
  await ui.locator('#ai-learning').waitFor({state:'visible'});
  assert.ok(await ui.locator('#slides').isHidden(),'explaining a slide must not open the side-by-side layout');
  await ui.locator('#ai-log').getByText(aiAnswer.text).waitFor();
  assert.equal(await page.evaluate(()=>document.fullscreenElement?.id),'cmc_video');
  assert.deepEqual(await videoLocator.boundingBox(),fullscreenVideo,'explaining a slide keeps the video maximized');
  const requests=()=>worker?worker.evaluate(()=>explanationRequests):page.evaluate(()=>explanationRequests);
  const [request]=await requests();
  const content=request.input.at(-1).content;
  assert.match(content.filter(item=>item.type==='input_text').map(item=>item.text).join('\n'),/PPT 第 2 页/);
  assert.match(content.find(item=>item.type==='input_image').image_url,/^data:image\/jpeg;base64,/);
  await page.evaluate(()=>document.exitFullscreen());
  await page.waitForFunction(()=>!document.fullscreenElement);
  const windowedVideo=await videoLocator.boundingBox();
  await ui.getByRole('button',{name:'添加 PPT 到对话'}).click();
  await ui.locator('#ai-attachment').getByText('PPT 第 2 页已添加').waitFor();
  assert.ok(await ui.locator('#slides').isHidden(),'attaching a slide also leaves the PPT pane hidden');
  assert.deepEqual(await videoLocator.boundingBox(),windowedVideo,'attaching a slide keeps the windowed video geometry');
  assert.equal((await requests()).length,1,'attaching does not send a new model request');
  await ui.locator('#ai-close').click();
  if(native){
   await page.reload();
   await launcher.waitFor({state:'visible'});
   box=await launcher.boundingBox();
   assert.ok(Math.abs(box.x-expected.x)<1&&Math.abs(box.y-expected.y)<1,'the extension restores the position after reload');
  }
  await compact.press('Enter');
  assert.ok(await ui.locator('#panel').isVisible(),'keyboard activation still opens the panel');
  assert.deepEqual(errors,[]);console.log('PASS: '+(native?'Edge MV3':'Chrome userscript')+' classroom launcher, split/fullscreen layout, and background PPT explanation and attachment with video geometry preserved.');
 }finally{await context.close();if(browser)await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
