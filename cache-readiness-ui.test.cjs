const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

function threeSecondClip(){
 const sampleRate=8000, samples=3*sampleRate, wav=Buffer.alloc(44+samples*2);
 wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(sampleRate,24);wav.writeUInt32LE(sampleRate*2,28);
 wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
 wav.write('data',36);wav.writeUInt32LE(samples*2,40);
 return wav;
}

(async()=>{
 const native=process.argv.includes('--extension');
 const extension=path.resolve('dist/extension');
 const chromePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
 const edgePath='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
 const browser=native?null:await chromium.launch({executablePath:chromePath,headless:true});
 const context=native?await chromium.launchPersistentContext('',{
  executablePath:edgePath,headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]
 }):await browser.newContext();
 const origin='https://interactivemeta.cmc.zju.edu.cn';
 const short=threeSecondClip(),lecture=fs.readFileSync('.test-media/lecture.mp4');
 const coursePath=id=>'/#/replay?course_id=cache-ready&sub_id='+id;
 const key=id=>JSON.stringify(['cache-ready',String(id),null]);
 try{
  const worker=native?(context.serviceWorkers()[0]||await context.waitForEvent('serviceworker')):null;
  const installDownloadMock=async target=>target.evaluate(({origin,body},isWorker=typeof window==='undefined')=>{
   const realFetch=globalThis.fetch.bind(globalThis), bytes=Uint8Array.fromBase64(body);
   globalThis.downloads=[];
   function mediaResponse(url,headers){
    downloads.push(new URL(url).pathname);
    const match=new Headers(headers).get('range').match(/bytes=(\d+)-(\d+)/);
    const start=+match[1],end=Math.min(+match[2],bytes.length-1);
    return new Response(bytes.slice(start,end+1),{status:206,headers:{
     'Content-Type':'video/mp4','Content-Range':'bytes '+start+'-'+end+'/'+bytes.length,ETag:'"fixture"'
    }});
   }
   if(isWorker){
    globalThis.fetch=(url,init)=>String(url).startsWith(origin+'/')&&String(url).endsWith('.mp4')
     ?Promise.resolve(mediaResponse(url,init.headers)):realFetch(url,init);
    return chrome.storage.local.set({'cache-auto':true,'gateway-guide-no-remind-v2':true});
   }
   const values={'cache-auto':true,'gateway-guide-no-remind-v2':true};
   window.GM_getValue=(key,fallback)=>values[key]??fallback;
   window.GM_setValue=(key,value)=>{values[key]=value;};
   window.GM_deleteValue=key=>{delete values[key];};
   window.GM_registerMenuCommand=()=>{};
   window.GM_xmlhttpRequest=options=>{
    if(!options.url.endsWith('.mp4'))return {abort(){}};
    const response=mediaResponse(options.url,options.headers);
    response.blob().then(blob=>options.onload({status:206,response:blob,responseHeaders:
     'Content-Range: '+response.headers.get('content-range')+'\nETag: '+response.headers.get('etag')}));
    return {abort(){options.onabort?.();}};
   };
  },{origin,body:lecture.toString('base64')});
  if(worker)await installDownloadMock(worker);

  await context.route(origin+'/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/')return route.fulfill({
    contentType:'text/html',body:'<title>Cache readiness</title><video muted preload="metadata" style="width:800px;height:450px" src="/opening.mp4"></video>'
   });
   if(!pathname.endsWith('.mp4'))return route.abort();
   const placeholder=pathname==='/opening.mp4',bytes=placeholder?short:lecture;
   const range=route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
   const start=+(range?.[1]||0),end=range?.[2]?Math.min(+range[2],bytes.length-1):bytes.length-1;
   return route.fulfill({status:range?206:200,contentType:placeholder?'audio/wav':'video/mp4',
    headers:{'Accept-Ranges':'bytes',...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length}:{})},
    body:bytes.subarray(start,end+1)});
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+coursePath(1),{waitUntil:'domcontentloaded'});
  if(!worker){
   await installDownloadMock(page);
   await page.addScriptTag({path:'zhiyun-subtitles.user.js'});
  }
  const ui=page.locator('#zy-subtitle-host');
  const click=id=>ui.locator('#'+id).evaluate(button=>button.click());
  const status=()=>ui.locator('#cache-status').textContent();
  const downloads=()=> (worker||page).evaluate(()=>globalThis.downloads);
  const source=file=>page.locator('body > video').evaluate((video,name)=>{video.src='/'+name+'.mp4';},file);
  const waitDuration=(expected,file)=>page.waitForFunction(({expected,file})=>{
   const v=document.querySelector('video');
   return v.readyState>=1 && v.currentSrc.endsWith('/'+file+'.mp4') && Math.abs(v.duration-expected)<.25;
  },{expected,file});
  const storage=async (key,value)=>page.evaluate(async ({key,value})=>{
   const request=indexedDB.open('zhiyun-video-cache',2);
   const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
   try{
    return await new Promise((resolve,reject)=>{
     const tx=db.transaction('videos-v2',value?'readwrite':'readonly'),store=tx.objectStore('videos-v2');
     const action=value?store.put(value.bytes?new Blob([Uint8Array.fromBase64(value.bytes)],{type:'audio/wav'}):value,key):store.get(key);
     tx.oncomplete=()=>resolve(action.result);tx.onerror=()=>reject(tx.error);
    });
   }finally{db.close();}
  },{key,value});
  const waitStatus=part=>page.waitForFunction(part=>document.querySelector('#zy-subtitle-host').shadowRoot.getElementById('cache-status').textContent.includes(part),part);
  const waitLabel=part=>page.waitForFunction(part=>document.querySelector('#zy-subtitle-host').shadowRoot.getElementById('cache-download').textContent.includes(part),part);

  await ui.locator('#cache-download').waitFor();
  await waitDuration(3,'opening');
  await storage(key(1),{bytes:short.toString('base64')});
  await click('cache-download');
  await waitLabel('等待课程视频');
  await page.waitForTimeout(1400);
  assert.deepEqual(await downloads(),[]);
  assert.equal(await storage('seen:'+key(1)),undefined);
  assert.match(await page.locator('body > video').evaluate(video=>video.src),/\/opening\.mp4$/);
  await click('cache-download');
  await waitStatus('缓存已取消');
  await source('lesson1');
  await waitDuration(45,'lesson1');
  await waitStatus('请重新缓存');
  assert.deepEqual(await downloads(),[],'cancelled intent must not download the later source');
  assert.match(await page.locator('body > video').evaluate(video=>video.src),/\/lesson1\.mp4$/);

  await page.evaluate(path=>{location.hash=path.split('#')[1];},coursePath(2));
  await click('cache-download');
  await waitLabel('等待课程视频');
  await page.waitForTimeout(250);
  assert.deepEqual(await downloads(),[],'previous lesson is still in the player');
  await page.evaluate(path=>{location.hash=path.split('#')[1];},coursePath(3));
  await waitLabel('缓存当前视频');
  await source('lesson3');
  await waitDuration(45,'lesson3');
  assert.deepEqual(await downloads(),[],'changing lessons cancels the pending intent');

  await ui.locator('#cache-progressive').evaluate(input=>{input.checked=false;});
  await source('opening');
  await waitDuration(3,'opening');
  await click('cache-download');
  await waitLabel('等待课程视频');
  assert.match(await status(),/就绪后自动缓存/);
  await source('lesson3');
  await waitStatus('缓存完成');
  assert.deepEqual(await downloads(),['/lesson3.mp4']);
  assert.equal((await storage(key(3))).size,lecture.length);
  assert.equal(await storage(key(2)),undefined);
  await page.waitForFunction(key=>new Promise(resolve=>{
   const open=indexedDB.open('zhiyun-video-cache',2);
   open.onsuccess=()=>{const db=open.result,tx=db.transaction('videos-v2');const get=tx.objectStore('videos-v2').get(key);
    tx.oncomplete=()=>{db.close();resolve(!!get.result?.sourceConfirmed);};};
  }),'seen:'+key(3));

  const staleKey=key(9);
  await storage('seen:'+staleKey,{key:staleKey,source:origin+'/opening.mp4',title:'旧课次',visited:Date.now()});
  await click('batch-refresh');
  await ui.locator('#batch-list .cache-course').filter({hasText:'旧课次'}).locator('input').evaluate(input=>input.click());
  await click('batch-start');
  const expired=ui.locator('#batch-list .cache-course').filter({hasText:'旧课次'});
  await expired.getByText(/地址指向加载短片/).waitFor({state:'attached'});
  assert.equal(await expired.locator('input').isDisabled(),true);
  assert.deepEqual(await downloads(),['/lesson3.mp4'],'old catalog entries must be checked before fetching video bytes');
  assert.deepEqual(errors,[]);
  console.log('PASS: '+(native?'Edge MV3':'Chrome')+' waits for the lesson, cancels cleanly, skips the previous source, rejects old loading clips and caches the requested video.');
 }finally{await context.close();await browser?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
