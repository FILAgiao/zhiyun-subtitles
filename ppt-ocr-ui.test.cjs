const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {toDataURL}=require('qrcode');

const title='<!doctype html><meta charset="utf-8"><title>OCR classroom</title><style>video{display:block;width:940px;height:540px;background:#243346}.note-scroll_body,.ppt-section-wrapper{display:none}</style>';
const origin='https://interactivemeta.cmc.zju.edu.cn';
const liveFixture=title+'<div id="stream-list-wrapper"><video muted></video></div><div class="note-scroll_body"><div class="note-ppt_item"><img src="/page-a.png"></div></div><div class="ppt-section-wrapper"><div class="ppt-item-wrapper"><img src="/page-a.png"></div></div>';
const modernFixture=title+'<span class="header-status-living">直播中</span><div class="player-wrapper"><video id="cmc_player_video" muted></video></div><div class="spoken-language-body"><div class="live-spoken-body"></div></div><div class="ppt-section-wrapper"><div class="ppt-item-wrapper"><img src="'+origin+'/page-qr.png"></div></div>';
const replayFixture=title+'<div class="player-wrapper"><video id="cmc_player_video" muted></video></div><div id="pane-ppt"><div class="tab-ppt"><span class="time">00:00:00</span><img src="'+origin+'/page-qr.png"></div></div><div class="trans-contain"><div class="trans-item"><div class="trans-lan"><div>回放中的签到字幕</div></div></div></div>';

(async()=>{
 const executablePath=process.argv.includes('--chrome')?'C:/Program Files/Google/Chrome/Application/chrome.exe':'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
 const extension=path.resolve('dist/extension');
 const context=await chromium.launchPersistentContext(path.resolve('.test-media/ppt-ocr-scope-'+Date.now()),{executablePath,headless:true,viewport:{width:1440,height:900},args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
 try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(async()=>{
   await chrome.storage.local.set({'cache-auto':false,'gateway-guide-no-remind-v2':true,'gateway-account-v1':{url:'https://47.77.182.216.sslip.io/gateway',token:'ppt-ocr-fixture-session'}});
   globalThis.ocrRequests=[];globalThis.questions=[];globalThis.reviews=[];globalThis.events=[];globalThis.cloudAvailable=false;globalThis.ocrText='ALPHA STUDY CONCEPT';
   globalThis.fetch=async(url,init)=>{
    const p=new URL(url).pathname,reply=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
    if(globalThis.fixtureSlides?.[p])return new Response(fixtureSlides[p],{headers:{'Content-Type':'image/png'}});
    if(p.endsWith('/me'))return reply({id:71,username:'OCR fixture',membership:{active:true,plan:'pro'},permissions:{learning:true,learning_records:true},usage:{request_limit:100},capabilities:{learning_jobs:true,attendance_reminders:true,attendance_evidence:true,attendance_replay_mail:true,ppt_cloud_ocr:cloudAvailable}});
    if(p.endsWith('/prompts'))return reply({prompts:[]});
    if(p.endsWith('/ppt/ocr')){
     ocrRequests.push(JSON.parse(init.body));
     const text=ocrText;
     if(globalThis.holdOcr){globalThis.holdOcr=false;await new Promise(resolve=>{globalThis.releaseOcr=resolve;});}
     return reply({text});
    }
    if(p.endsWith('/learning/jobs/create')){questions.push(JSON.parse(init.body));return reply({id:'test-ocr-'+questions.length});}
    if(p.endsWith('/learning/jobs/poll'))return reply({state:'complete',text:'课件测试回答',response:{output:[{type:'message',content:[{type:'output_text',text:'课件测试回答'}]}]}});
    if(p.endsWith('/ark/responses')){
     const body=JSON.parse(init.body),content=body.input.at(-1).content;reviews.push(content);
     const candidates=JSON.parse(typeof content==='string'?content:content[0].text);
     return reply({output_text:JSON.stringify(candidates.map(({id,text,source,qrOnly})=>({id,kind:text.includes('结束')?'end':'start',reason:source==='ppt'?'课件有正在展示的签到二维码':'老师字幕明确说明签到状态',...(qrOnly?{cue:'课堂签到'}:{})})))});
    }
    if(p.endsWith('/attendance/mail')){
     if(!init?.body)return reply({email:'o•••@example.test',verified:true});
     const payload=JSON.parse(init.body);events.push(payload);return reply({state:payload.action==='close'?'closed':'sent'});
    }
    return reply({ok:true});
   };
  });
  const scene=await context.newPage();
  const makeSlide=async (label,qr)=>Buffer.from(await scene.evaluate(async ({label,qr})=>{
   const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=600;
   const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,1080,600);
   ctx.fillStyle='black';ctx.font='bold 58px Arial';ctx.fillText(label,65,170);
   if(qr){const image=new Image();image.src=qr;await image.decode();ctx.drawImage(image,420,195,260,260);}
   return canvas.toDataURL().split(',')[1];
  },{label,qr}),'base64');
  const files={'/page-a.png':await makeSlide('ALPHA STUDY CONCEPT'),'/page-b.png':await makeSlide('SECOND SLIDE TOPIC'),'/page-qr.png':await makeSlide('CLASS ATTENDANCE'),'/page-quiz.png':await makeSlide('QUIZ ONLY')};
  const codeText='fixture-private-code-only-for-local-decoding';
  files['/page-visual-qr.png']=await makeSlide('课堂签到',await toDataURL(codeText));
  await worker.evaluate(encoded=>{
   globalThis.fixtureSlides=Object.fromEntries(Object.entries(encoded).map(([name,image])=>[name,Uint8Array.from(atob(image),char=>char.charCodeAt(0))]));
  },Object.fromEntries(Object.entries(files).map(([name,image])=>[name,image.toString('base64')])));
  await scene.close();
  await context.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin&&files[url.pathname])return route.fulfill({body:files[url.pathname],contentType:'image/png'});
   const body=url.origin===origin?liveFixture:url.hostname==='classroom.zju.edu.cn'&&url.pathname==='/livingpage'?replayFixture:url.hostname==='classroom.zju.edu.cn'&&url.pathname==='/livingroom'?modernFixture:null;
   return body&&route.request().isNavigationRequest()?route.fulfill({body,contentType:'text/html; charset=utf-8'}):route.abort();
  });
  const errors=[],newPage=async url=>{const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(url);return page;};
  const legacy=await newPage(origin+'/#/studentsrs?course_id=ocr-fixture&sub_id=1');
  const state=name=>worker.evaluate(name=>globalThis[name],name);
  const setText=text=>worker.evaluate(text=>{ocrText=text;},text);
  async function waitForCount(name,count){
   for(let i=0;i<125;i++){const items=await state(name);if(items.length>=count)return items;await legacy.waitForTimeout(120);}
   throw Error('Expected '+name+' count '+count+'; saw '+(await state(name)).length);
  }
  const ui=page=>page.locator('#zy-subtitle-host');
  async function showOcr(host){
   const details=host.locator('#ppt-ocr-settings');
   if(!await details.evaluate(el=>el.open))await details.locator('summary').click();
  }
  const settings=async(page,tab='ai')=>{const host=ui(page);await host.locator('#settings-open').click();await host.locator('#settings-tab-'+tab).click();if(tab==='ai')await showOcr(host);return host;};
  const pageStatus=host=>host.locator('#ppt-ocr-status');
  const recognized=host=>pageStatus(host).getByText('已保存本页课件文字。').waitFor({state:'attached'});
  const changeSlide=(page,src)=>page.locator('.ppt-item-wrapper img').evaluate((node,src)=>{node.src=src},src);
  const getContents=body=>body.input.at(-1).content;

  let host=await settings(legacy);
  assert.equal(await host.locator('#ppt-ocr-enabled').isChecked(),false);
  assert.equal(await host.locator('#ppt-ocr-scope').inputValue(),'live');
  await host.locator('#ppt-ocr-check').click();
  await host.locator('#ppt-ocr-engine-status').getByText('当前网关尚未配置火山引擎在线 OCR。').waitFor();
  assert.equal((await state('ocrRequests')).length,0);
  await worker.evaluate(()=>{cloudAvailable=true;});
  await host.locator('#ppt-ocr-check').click();
  await host.locator('#ppt-ocr-engine-status').getByText('网关已配置在线 OCR。实际识别时核验密钥和服务权限。').waitFor();
  await host.locator('#ppt-ocr-enabled').check();
  await recognized(host);
  const [upload]=await waitForCount('ocrRequests',1);
  assert.deepEqual(Object.keys(upload),['image']);
  assert.match(upload.image,/^data:image\/jpeg;base64,/);
  await host.locator('#settings-close').click();
  await host.locator('#ai-open').click();
  const first=getContents((await waitForCount('questions',1))[0]);
  assert.match(first[0].text,/ALPHA STUDY CONCEPT/);
  assert.ok(first.some(item=>item.type==='input_image'));
  await host.locator('#ai-log').getByText('课件测试回答').waitFor();
  await setText('SECOND SLIDE TOPIC');
  await changeSlide(legacy,'/page-b.png');
  await waitForCount('ocrRequests',2);
  await legacy.waitForFunction(async()=>{
   const request=indexedDB.open('zy-ppt-ocr-v1',1);
   return new Promise(resolve=>{request.onerror=()=>resolve(false);request.onsuccess=()=>{
    const db=request.result,read=db.transaction('pages').objectStore('pages').getAll();
    read.onsuccess=()=>{db.close();resolve(read.result.some(record=>record.text==='SECOND SLIDE TOPIC'));};
   };});
  });
  await host.locator('#ai-question').fill('刚才那一页的术语是什么？');
  await host.locator('#ai-send').click();
  const follow=getContents((await waitForCount('questions',2))[1]);
  assert.match(follow[0].text,/ALPHA STUDY CONCEPT/);
  assert.doesNotMatch(follow[0].text,/SECOND SLIDE TOPIC/);
  assert.ok(follow.every(item=>item.type!=='input_image'));

  // The live selector excludes a known replay page even while metadata loads.
  const replayUrl='https://classroom.zju.edu.cn/livingpage?course_id=83&sub_id=18';
  const replay=await newPage(replayUrl);
  const replayHost=await settings(replay);
  await pageStatus(replayHost).getByText('当前课堂不在所选处理范围内。').waitFor();
  assert.equal((await state('ocrRequests')).length,2);
  assert.equal(await replayHost.locator('#attendance-inline').isHidden(),true);
  await setText('回放用手势签到测试');
  await replayHost.locator('#ppt-ocr-scope').selectOption('replay');
  await recognized(replayHost);
  await waitForCount('ocrRequests',3);
  assert.equal((await state('reviews')).length,0);
  assert.equal((await state('events')).length,0);
  await replay.reload();
  await replayHost.locator('#ppt-ocr-enabled').waitFor({state:'attached'});
  await recognized(replayHost);
  assert.equal((await state('ocrRequests')).length,3,'reload reuses the recorded page cache');
  await replayHost.locator('#settings-open').click();
  await replayHost.locator('#settings-tab-attendance').click();
  assert.equal(await replayHost.locator('#attendance-scope').inputValue(),'live');
  await replayHost.locator('#attendance-scope').selectOption('both');
  await replayHost.locator('#attendance-settings').click();
  await replayHost.locator('#attendance-log').getByText(/00:00:00.*已发送.*PPT.*依据/).waitFor({state:'attached'});
  const [replayMail]=await waitForCount('events',1);
  assert.equal(replayMail.scope,'replay');
  assert.equal(replayMail.position,0);
  assert.equal(replayMail.url,replayUrl);
  assert.equal(replayMail.repeat_minutes,5);
  assert.equal(replayMail.images.length,1);
  assert.equal(replayMail.reason,'课件有正在展示的签到二维码');
  await replay.locator('.trans-contain').evaluate(el=>{
   el.insertAdjacentHTML('beforeend','<div class="trans-item"><span class="item-time">00:00:00</span><div class="trans-lan"><div>本轮签到已经结束</div></div></div>');
  });
  await replayHost.locator('#attendance-log').getByText(/00:00:00.*签到结束.*已发送.*字幕/).waitFor({state:'attached'});
  const replayEnd=(await waitForCount('events',3)).at(-1);
  assert.equal(replayEnd.scope,'replay');
  assert.equal(replayEnd.kind,'end');
  const scopeTab=await newPage(replayUrl),scopeHost=await settings(scopeTab,'attendance');
  assert.equal(await scopeHost.locator('#attendance-scope').inputValue(),'both');
  await scopeHost.locator('#attendance-scope').selectOption('live');
  await replayHost.locator('#attendance-inline').waitFor({state:'hidden'});
  await scopeTab.close();
  const closed=(await waitForCount('events',4)).at(-1);
  assert.equal(closed.scope,'replay');assert.equal(closed.action,'close');
  assert.equal(Object.hasOwn(closed,'position'),false,'manual stop closes the test regardless of playhead');
  const liveBase=(await state('events')).length;
  const replayReviews=(await state('reviews')).length;
  const session=await context.newCDPSession(replay),worlds=new Set();
  session.on('Runtime.executionContextCreated',({context})=>{if(!context.auxData?.isDefault)worlds.add(context.id);});
  session.on('Runtime.executionContextsCleared',()=>worlds.clear());
  await session.send('Runtime.enable');
  await replay.goto(replayUrl+'&zy_attendance_t=37');
  await replay.locator('#zy-subtitle-host').waitFor({state:'attached'});
  let extensionWorld;
  for(const contextId of worlds){
   const result=await session.send('Runtime.evaluate',{contextId,expression:'typeof ZYClassroomMedia',returnByValue:true}).catch(()=>null);
   if(result?.result.value==='object'){extensionWorld=contextId;break;}
  }
  assert.ok(extensionWorld,'the playback fixture must run in the extension world');
  const mockVideo=()=>{
   const video=document.querySelector('video');
   video.dataset.replayTime='0';
   Object.defineProperties(video,{readyState:{get:()=>1},duration:{get:()=>120},currentTime:{get:()=>Number(video.dataset.replayTime),set:value=>{video.dataset.replayTime=String(value);}}});
  };
  const injected=await session.send('Runtime.evaluate',{contextId:extensionWorld,expression:`(${mockVideo})()`});
  assert.equal(injected.exceptionDetails,undefined);
  await replay.waitForFunction(()=>document.querySelector('video').dataset.replayTime==='37',null,{timeout:8000});
  await session.detach();

  // Modern live PPT can trigger on its own, as can the independent live transcript.
  const modern=await newPage('https://classroom.zju.edu.cn/livingroom?course_id=83&sub_id=16&ignored=other');
  const modernHost=await settings(modern);
  await pageStatus(modernHost).getByText('当前课堂不在所选处理范围内。').waitFor();
  assert.equal((await state('ocrRequests')).length,3);
  await setText('签到二维码');
  await modernHost.locator('#ppt-ocr-scope').selectOption('both');
  await recognized(modernHost);
  await waitForCount('ocrRequests',4);
  await setText('COURSE NOTES');
  await changeSlide(modern,origin+'/page-a.png');
  await waitForCount('ocrRequests',5);
  await modernHost.locator('#settings-tab-attendance').click();
  await modernHost.locator('#attendance-ppt').check();
  await modernHost.locator('#attendance-visual').check();
  await modernHost.locator('#attendance-repeat').fill('7');
  await modernHost.locator('#attendance-images').selectOption('3');
  await modernHost.locator('#attendance-settings').click();
  await modern.waitForTimeout(650);
  await changeSlide(modern,origin+'/page-qr.png');
  const event=(await waitForCount('events',liveBase+1)).at(-1);
  assert.equal(event.source,'ppt');assert.match(event.text,/签到二维码/);
  assert.equal(event.reason,'课件有正在展示的签到二维码');
  assert.equal(event.repeat_minutes,7);
  assert.equal(event.url,'https://classroom.zju.edu.cn/livingroom?course_id=83&sub_id=16');
  assert.equal(event.images.length,2);
  for(const image of event.images)assert.match(image,/^data:image\/(?:jpeg|png);base64,/);
  assert.notEqual(event.images[0],event.images[1]);
  const review=(await state('reviews'))[replayReviews];
  assert.deepEqual(review.map(part=>part.type),['input_text','input_image']);
  assert.match(JSON.parse(review[0].text)[0].text,/签到二维码/);
  const appendTranscript=(text)=>modern.locator('.live-spoken-body').evaluate((el,text)=>{
   const row=document.createElement('div'),p=document.createElement('p');row.className='video-trans-item';p.textContent=text;row.append(p);el.append(row);
  },text);
  await appendTranscript('本轮签到已经结束');
  const finished=(await waitForCount('events',liveBase+3)).at(-1);
  assert.equal(finished.kind,'end');
  assert.equal(finished.source,undefined);
  await modernHost.locator('#settings-tab-ai').click();
  await showOcr(modernHost);
  await modernHost.locator('#ppt-ocr-enabled').uncheck();
  await pageStatus(modernHost).getByText('在线课件 OCR 已关闭。').waitFor();
  await pageStatus(replayHost).getByText('在线课件 OCR 已关闭。').waitFor({state:'attached'});
  await changeSlide(modern,origin+'/page-quiz.png');
  const reviewed=(await state('reviews')).length;
  await appendTranscript('请大家现在签到');
  await modern.waitForTimeout(750);
  assert.equal((await state('reviews')).length,reviewed,'a draft does not immediately trigger AI');
  await modern.locator('.video-trans-item p').last().evaluate(p=>{p.textContent='请大家现在签到，打开课堂。';});
  const caption=(await waitForCount('events',liveBase+4)).at(-1);
  assert.equal(caption.kind,'start');
  assert.equal(caption.source,undefined);
  assert.match(caption.text,/打开课堂/);
  assert.equal((await state('ocrRequests')).length,5,'OCR off still permits subtitle alerts without new OCR uploads');

  await modern.close();
  await replay.close();
  await setText('签到二维码');
  await host.locator('#ai-close').click();
  await host.locator('#settings-open').click();
  await host.locator('#settings-tab-ai').click();
  await showOcr(host);
  await host.locator('#ppt-ocr-enabled').check();
  await host.locator('#settings-tab-attendance').click();
  await host.locator('#attendance-visual').check();
  await host.locator('#attendance-settings').click();
  const beforeDelayed=(await state('ocrRequests')).length;
  await worker.evaluate(()=>{globalThis.holdOcr=true;});
  await changeSlide(legacy,'/page-qr.png');
  const originalOcr=(await waitForCount('ocrRequests',beforeDelayed+1)).at(-1);
  await changeSlide(legacy,'/page-a.png');
  await legacy.waitForTimeout(750);
  await worker.evaluate(()=>globalThis.releaseOcr());
  const legacyPpt=(await waitForCount('events',liveBase+5)).at(-1);
  assert.equal(legacyPpt.source,'ppt');
  assert.match(legacyPpt.text,/签到二维码/);
  assert.equal(legacyPpt.images[0],originalOcr.image,'attach the triggering capture even after the classroom switches slides');
  const legacyReview=(await state('reviews')).at(-1);
  assert.equal(legacyReview[1].image_url,originalOcr.image);
  await setText('');
  const vision=await newPage('https://classroom.zju.edu.cn/livingroom?course_id=84&sub_id=16');
  const visionHost=await settings(vision,'attendance');
  await visionHost.locator('#attendance-visual').check();
  await visionHost.locator('#attendance-settings').click();
  await vision.waitForTimeout(2100);
  await changeSlide(vision,origin+'/page-visual-qr.png');
  const fromQr=(await waitForCount('events',liveBase+6)).at(-1);
  assert.match(fromQr.text,/画面检测到二维码/);
  assert.equal(fromQr.source,'ppt');
  assert.doesNotMatch(JSON.stringify(fromQr),new RegExp(codeText));
  const qrReview=(await state('reviews')).at(-1);
  assert.equal(JSON.parse(qrReview[0].text)[0].qrOnly,true);
  assert.equal(qrReview[1].type,'input_image');
  assert.doesNotMatch(qrReview[0].text,new RegExp(codeText));
  assert.deepEqual(errors,[]);
  assert.ok(!(await worker.evaluate(()=>chrome.runtime.getManifest().permissions)).includes('offscreen'));
  console.log('PASS: OCR/Q&A reuse, replay mail, late OCR keeps its original capture, and an actual QR image reaches visual review without exposing the code.');
 }finally{await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
