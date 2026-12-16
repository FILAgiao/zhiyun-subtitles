const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const native=process.argv.includes('--extension'),source=process.env.PLAYER_LOADING_SOURCE||'zhiyun-subtitles.user.js';
const fixture=`<style>body{margin:0;background:#fff}.cmc-main{position:relative;width:960px;height:650px;background:#000}.cmc-main:fullscreen{width:100vw!important;height:100vh!important}.cmc-base{position:absolute;inset:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center}.cmc-player{display:block}.player-content{position:relative;width:100%;height:100%}.cmc-video{background:#000}.spoken-language-body,.note-scroll_body{display:none}</style><div class="cmc-main" id="player"><div class="cmc-base cmc-player"><div class="player-content"><div class="cmc-base cmc-video"><video id="cmc_player_video" width="100%" height="100%" controls muted preload="auto" src="https://media.test/loading.mp4" style="padding-bottom:7px!important;object-fit:contain;box-sizing:border-box"></video></div></div></div></div><div class="spoken-language-body"><div class="voice-body_wrap"><div class="trans-list_wrap"><p class="item-time">00:00:00</p><div class="trans-item"><div class="item-origin">A real delayed media source keeps its timeline at the bottom.</div></div></div></div></div><div class="note-scroll_body"><div class="note-ppt_item"><div class="ppt_wrap"><div class="ppt_order">1</div><div class="ppt_time">00:00:00</div><img src="https://media.test/slide.svg"></div></div></div>`;
(async()=>{
 const dir=path.resolve(process.env.PLAYER_LOADING_EXTENSION||'dist/extension');
 const browser=native?null:await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=native?await chromium.launchPersistentContext(path.resolve('.test-media/player-loading-edge-'+Date.now()),{headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',viewport:{width:1440,height:900},args:['--disable-extensions-except='+dir,'--load-extension='+dir]}):await browser.newContext({viewport:{width:1440,height:900}});
 let release;const gate=new Promise(r=>release=r),evidence=[];
 try{
  if(native){const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');await worker.evaluate(async()=>{await chrome.storage.local.set({'cache-auto':false,'gateway-guide-no-remind-v2':true});});}
  await context.route('**/*',async r=>{
   if(r.request().isNavigationRequest())return r.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
   if(r.request().url().endsWith('loading.mp4')){await gate;const body=fs.readFileSync('.test-media/lecture.mp4'),range=r.request().headers().range?.match(/bytes=(\d+)-(\d*)/),start=Number(range?.[1]||0),end=range?.[2]?Math.min(Number(range[2]),body.length-1):body.length-1;return r.fulfill({status:range?206:200,headers:{'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${body.length}`}:{})},contentType:'video/mp4',body:body.subarray(start,end+1)});}
   if(r.request().url().endsWith('slide.svg'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#eed0a0"/></svg>'});
   return r.abort();
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
  const session=await context.newCDPSession(page);await session.send('DOM.enable');
  await page.goto('https://classroom.zju.edu.cn/livingroom?course_id=player-loading&sub_id=1&tenant_code=112',{waitUntil:'domcontentloaded'});
  if(!native){await page.evaluate(()=>{const values={'cache-auto':false,'gateway-guide-no-remind-v2':true};window.GM_getValue=(k,d)=>values[k]??d;window.GM_setValue=(k,v)=>values[k]=v;window.GM_deleteValue=k=>delete values[k];window.GM_registerMenuCommand=()=>{};window.GM_xmlhttpRequest=()=>({abort(){}});});await page.addScriptTag({content:fs.readFileSync(source,'utf8').replace(/const DEFAULT_ORIGIN=[^;]+;/,'const DEFAULT_ORIGIN="";')});}
  const ui=page.locator('#zy-subtitle-host'),video=page.locator('#cmc_player_video');await ui.locator('#show-slides').waitFor();
  await page.waitForFunction(()=>document.querySelector('video').hasAttribute('data-zy-enhanced'));
  async function nativeBox(pseudo){
   const {root}=await session.send('DOM.getDocument',{depth:-1,pierce:true});const matches=[];let target;
   function select(n){const a=n.attributes||[];if(a.some((v,i)=>i%2===0&&v==='id'&&a[i+1]==='cmc_player_video'))target=n;for(const c of n.children||[])select(c);}select(root);assert.ok(target);
   function walk(n){const a=n.attributes||[];if(a.some((v,i)=>i%2===0&&v==='pseudo'&&a[i+1]===pseudo))matches.push(n);for(const c of [...(n.children||[]),...(n.shadowRoots||[])])walk(c);}walk(target);
   for(const n of matches){try{const {model}=await session.send('DOM.getBoxModel',{nodeId:n.nodeId});return {x:model.border[0],y:model.border[1],width:model.border[2]-model.border[0],height:model.border[5]-model.border[1],bottom:model.border[5]};}catch{}}throw Error('No visible native control: '+pseudo);
  }
  async function check(label){
   await video.hover({force:true});const v=await video.boundingBox(),p=await nativeBox('-webkit-media-controls-timeline');
   evidence.push({label,ready:await video.evaluate(v=>v.readyState),bottom:v.y+v.height,timelineBottom:p.bottom,padding:await video.evaluate(v=>getComputedStyle(v).paddingBottom)});
   assert.ok(Math.abs(v.y+v.height-p.bottom-parseFloat(await video.evaluate(v=>getComputedStyle(v).paddingBottom)))<2,label+': native timeline stays at video bottom; gap='+(v.y+v.height-p.bottom));return p;
  }
  assert.equal(await video.evaluate(v=>v.readyState),0);assert.equal(await video.evaluate(v=>v.videoHeight),0);await check('before metadata');
  await page.screenshot({path:'.test-media/player-loading-'+(native?'edge':'chrome')+'-before.png'});
  release();await page.waitForFunction(()=>document.querySelector('video').readyState>=2);await check('first decoded frame');
  const play=await nativeBox('-webkit-media-controls-play-button');await page.mouse.click(play.x+play.width/2,play.y+play.height/2);await page.waitForFunction(()=>!document.querySelector('video').paused);await page.mouse.click(play.x+play.width/2,play.y+play.height/2);await page.waitForFunction(()=>document.querySelector('video').paused);
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v.seekable.length&&v.seekable.end(v.seekable.length-1)>30;});const timeline=await check('native seek');await page.mouse.move(timeline.x+timeline.width*.25,timeline.y+timeline.height/2);await page.mouse.down();await page.mouse.move(timeline.x+timeline.width*.75,timeline.y+timeline.height/2,{steps:8});await page.mouse.up();await page.waitForFunction(()=>document.querySelector('video').currentTime>25);
  await page.evaluate(()=>{const p=document.getElementById('player');p.style.width='740px';p.style.height='360px';});await page.waitForFunction(()=>document.querySelector('video').getBoundingClientRect().height===360);await check('resized');
  await ui.locator('#focus-fullscreen').click();await page.waitForFunction(()=>!!document.fullscreenElement&&document.querySelector('video').getBoundingClientRect().height===900);await check('fullscreen');await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement&&document.querySelector('video').getBoundingClientRect().height===360);await check('exit fullscreen');
  // Use actual pointer input on the livingroom picture and keep the native PPT tab usable.
  await ui.locator('#collapse').click();
  const frame=ui.locator('#video-edit-box'),grip=ui.locator('#video-resize');
  const picture=await frame.boundingBox(),corner=await grip.boundingBox();
  const near=(a,b)=>assert.ok(Math.abs(a-b)<2,a+' differs from '+b);
  near(corner.x+corner.width,picture.x+picture.width);near(corner.y+corner.height,picture.y+picture.height);
  await page.mouse.move(corner.x+10,corner.y+10);await page.mouse.down();
  await page.mouse.move(corner.x-100,corner.y-50,{steps:6});await page.mouse.up();
  const resized=await frame.boundingBox();
  assert.ok(resized.width<picture.width-80);
  near(resized.height,resized.width*picture.height/picture.width);
  const x=resized.x+resized.width/2,y=resized.y+resized.height/2;
  await video.evaluate(v=>{v.dataset.clicks='0';v.addEventListener('click',()=>v.dataset.clicks=String(Number(v.dataset.clicks)+1));});
  await page.mouse.click(x,y);const clicks=await video.getAttribute('data-clicks');
  assert.equal(clicks,'1');
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+35,y+12,{steps:6});await page.mouse.up();
  assert.equal(await video.getAttribute('data-clicks'),clicks,'a drag does not click the video');
  const solo=await frame.boundingBox();near(solo.x,resized.x+35);near(solo.y,resized.y+12);
  await page.evaluate(()=>{
    const tab=document.createElement('button');tab.id='tab-ppt';tab.textContent='PPT';
    tab.style.cssText='position:fixed;top:400px;left:20px';
    tab.onclick=()=>{const p=document.getElementById('player');const open=p.style.width==='740px';p.style.width=open?'480px':'740px';p.style.marginLeft=open?'260px':'0';};
    document.body.append(tab);
  });
  await page.locator('#tab-ppt').click();
  await page.waitForFunction(()=>document.querySelector('video').getBoundingClientRect().left>=260);
  const shifted=await video.boundingBox();assert.ok(shifted.x+shifted.width<=741);
  near(shifted.width,Math.min(resized.width,480));
  assert.ok(await ui.locator('#slides').isHidden());
  await page.locator('#tab-ppt').click();await page.waitForTimeout(160);
  near((await frame.boundingBox()).width,solo.width);near((await frame.boundingBox()).x,solo.x);
  await ui.locator('#compact').click();
  await ui.locator('#show-slides').click();
  await ui.locator('#slide-image').evaluate(e=>e.decode());
  await page.waitForFunction(()=>{
    const slide=document.getElementById('zy-subtitle-host').shadowRoot.getElementById('slides');
    return Math.abs(slide.getBoundingClientRect().width-document.querySelector('video').getBoundingClientRect().width)<2;
  });
  await check('PPT split');
  await ui.locator('#placement').evaluate(e=>{e.value='overlay';e.dispatchEvent(new Event('change'));});
  assert.equal(await video.evaluate(v=>getComputedStyle(v).paddingBottom),'0px');
  await ui.locator('#placement').evaluate(e=>{e.value='below';e.dispatchEvent(new Event('change'));});
  await check('restored below');
  await ui.locator('#show-slides').click();
  await ui.locator('#focus-fullscreen').click();
  await page.waitForFunction(()=>!!document.fullscreenElement);
  await ui.locator('#collapse').click();
  await page.evaluate(()=>{
    const mask=document.createElement('div');
    mask.id='picture-mask';
    mask.style.cssText='position:fixed;inset:0;z-index:25';
    document.fullscreenElement.append(mask);
  });
  const focus=await video.boundingBox();
  assert.equal(await page.evaluate(({x,y,width,height})=>document.elementFromPoint(x+width/2,y+height/2).id,focus),'picture-mask');
  async function dragHandle(handle,dx,dy,target=video){
    await handle.hover();
    const {x,y,width,height}=await handle.boundingBox();
    await page.mouse.move(x+width/2,y+height/2);
    await page.mouse.down();
    await page.mouse.move(x+width/2+dx,y+height/2+dy,{steps:6});
    await page.mouse.up();
    await page.waitForTimeout(160);
    return target.boundingBox();
  }
  const moved=await dragHandle(ui.locator('#video-move'),-92,-56);
  near(moved.x,focus.x-92);near(moved.y,focus.y-56);
  const larger=await dragHandle(grip,55,30);
  assert.ok(larger.width>moved.width+40);
  near(larger.height,larger.width*moved.height/moved.width);
  const smaller=await dragHandle(grip,-45,-26);
  assert.ok(smaller.width<larger.width-35);
  near(smaller.x,moved.x);near(smaller.y,moved.y);
  const position=await video.evaluate(v=>{v.pause();return v.currentTime;});
  await ui.locator('#video-move').press('ArrowLeft');
  near((await video.boundingBox()).x,smaller.x-16);
  assert.equal(await video.evaluate(v=>v.currentTime),position);
  const slideWindow=ui.locator('#slides'),slideGrip=ui.locator('#slide-resize');
  const slideBefore=await slideWindow.boundingBox();
  const slideLarger=await dragHandle(slideGrip,55,30,slideWindow);
  const slideSmaller=await dragHandle(slideGrip,-45,-26,slideWindow);
  for(const key of ['width','height']){
    near(slideLarger[key]-slideBefore[key],larger[key]-moved[key]);
    near(slideSmaller[key]-slideLarger[key],smaller[key]-larger[key]);
  }
  near(slideSmaller.x,slideBefore.x);near(slideSmaller.y,slideBefore.y);
  await grip.press('ArrowRight');
  const keyboardVideo=await video.boundingBox();
  await slideGrip.press('ArrowRight');
  const keyboardSlide=await slideWindow.boundingBox();
  for(const key of ['width','height'])near(keyboardSlide[key]-slideSmaller[key],keyboardVideo[key]-smaller[key]);
  assert.equal(await video.evaluate(v=>v.currentTime),position);
  await page.evaluate(async()=>{document.getElementById('picture-mask').remove();await document.exitFullscreen();});
  await ui.locator('#compact').click();
  await ui.locator('#show-slides').click();await page.waitForTimeout(160);
  const restored=await frame.boundingBox();for(const key of ['x','y','width','height'])near(restored[key],solo[key]);
  await video.evaluate(v=>{window.previousVideo=v;v.remove();});
  await page.waitForFunction(()=>!window.previousVideo.hasAttribute('data-zy-moved-video'));
  assert.deepEqual(await page.evaluate(()=>[previousVideo.style.paddingBottom,previousVideo.style.getPropertyPriority('padding-bottom')]),['7px','important']);
  assert.deepEqual(errors,[]);fs.writeFileSync('.test-media/player-loading-'+(native?'edge':'chrome')+'-verification.json',JSON.stringify({mode:native?'real Edge MV3':'Chrome userscript',evidence,native_pause_resume:true,native_seek:true,style_restoration:true},null,2)+'\n');
  console.log('PASS: '+(native?'real Edge MV3':'Chrome userscript')+' native controls, video movement over a player overlay, matched PPT/video corner and keyboard resizing, and style restoration.');
 }finally{release();await context.close();await browser?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
