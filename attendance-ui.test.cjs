const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

const fixture='<title>Synthetic live lesson</title><style>video{width:900px;height:550px;background:#234}</style><div id="stream-list-wrapper"><video muted></video></div><div class="trans-contain"><div class="trans-item"><div class="trans-lan"><div>历史字幕：开始签到</div></div></div></div>';
const prefs={'cache-auto':false,'gateway-guide-no-remind-v2':true,'gateway-account-v1':{url:'https://47.77.182.216.sslip.io/gateway',token:'attendance-fixture'}};

function mockGateway(url,data) {
 const pathname=new URL(url).pathname,body=data?JSON.parse(data):null;
 globalThis.attendanceRequests??=[];
 globalThis.attendanceRequests.push({pathname,body});
 if(pathname.endsWith('/me'))return {id:31,username:'Attendance fixture',membership:{active:true,plan:'pro'},permissions:{learning:true},capabilities:{attendance_reminders:true,attendance_evidence:true}};
 if(pathname.endsWith('/attendance/mail')){
  if(body?.action==='event'){
   const submitted=globalThis.attendanceAccepted??=new Set();
   if(!submitted.has(body.id)){
    submitted.add(body.id);
    if(body.kind==='resume')throw Error('SMTP accepted the event but the browser lost its response');
   }
  }
  return body?{ok:true,state:body.action==='close'?'closed':'sent'}:{email:'a•••@example.test',verified:true};
 }
 if(pathname.endsWith('/ark/responses')){
  const candidates=JSON.parse(body.input[1].content);
  const decisions=candidates.map(({id,text,keyword})=>({id,kind:keyword==='考勤线索组合'?'uncertain':text.includes('不用')?'cancel':text.includes('已经')?'mention':'start',reason:'根据这条老师字幕核对。'}));
  return {output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(decisions)}]}]};
 }
 return {ok:true};
}

(async()=>{
 const native=process.argv.includes('--extension');
 const exec=native?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe';
 const dir=path.resolve('dist/extension');
 const browser=native?null:await chromium.launch({headless:true,executablePath:exec});
 const context=native?await chromium.launchPersistentContext(path.resolve('.test-media/attendance-'+Date.now()),{headless:true,executablePath:exec,viewport:{width:1360,height:900},args:['--disable-extensions-except='+dir,'--load-extension='+dir]}):await browser.newContext({viewport:{width:1360,height:900}});
 try{
  let worker;
  if(native){
   worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
   await worker.evaluate('globalThis.attendanceMock = ('+mockGateway.toString()+')');
   await worker.evaluate(async prefs=>{
    await chrome.storage.local.set(prefs);
    globalThis.fetch=async(url,options)=>new Response(JSON.stringify(globalThis.attendanceMock(url,options?.body)),{headers:{'Content-Type':'application/json'}});
   },prefs);
  }
  await context.route('**/*',route=>route.request().isNavigationRequest()?route.fulfill({contentType:'text/html; charset=utf-8',body:fixture}):route.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://interactivemeta.cmc.zju.edu.cn/#/studentsrs?course_id=fixture&sub_id=one&tenant_code=fixture');
  if(!native){
   await page.evaluate(({prefs,source})=>{
    const mock=(0,eval)('('+source+')');
    window.GM_getValue=(key,fallback)=>prefs[key]??fallback;
    window.GM_setValue=(key,value)=>prefs[key]=value;
    window.GM_deleteValue=key=>delete prefs[key];
    window.GM_registerMenuCommand=()=>{};
    window.GM_xmlhttpRequest=options=>{const timer=setTimeout(()=>{
     let body;
     try{body=mock(options.url,options.data);}catch{options.onerror?.();return;}
     options.onload({status:200,responseText:JSON.stringify(body)});
    },20);return{abort(){clearTimeout(timer);options.onabort?.();}};};
   },{prefs,source:mockGateway.toString()});
   await page.addScriptTag({content:fs.readFileSync('zhiyun-subtitles.user.js','utf8')});
  }
  const calls=async()=>await(worker||page).evaluate(()=>globalThis.attendanceRequests||[]);
  const append=(...rows)=>page.evaluate(rows=>{
   const list=document.querySelector('.trans-contain');
   for(const [text,draft] of rows){
    const item=document.createElement('div'),lines=document.createElement('div'),original=document.createElement('div');
    item.className='trans-item'+(draft?' active':'');lines.className='trans-lan';original.textContent=text;lines.append(original);item.append(lines);list.append(item);
   }
  },rows);
  const host=page.locator('#zy-subtitle-host'),off=host.locator('#attendance-inline');
  await off.click(); // First-use consent opens the dedicated settings rather than immediately uploading.
  const words=Array.from({length:49},(_,index)=>'合成关键词'+index).concat('课堂出勤');
  await host.locator('#attendance-keywords').fill(words.join('\n'));
  await host.locator('#attendance-save').click();
  assert.equal((await host.locator('#attendance-keywords').inputValue()).split('\n').length,50);
  await host.locator('#attendance-settings').click();
  await page.waitForFunction(()=>document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('#attendance-inline').getAttribute('aria-checked')==='true');
  await host.locator('#settings-close').click();
  await append(['本段只是普通课程内容'],['正在修订的签到',true]);
  await page.waitForTimeout(1400);
  assert.equal((await calls()).filter(row=>row.pathname.endsWith('/ark/responses')).length,0);
  await append(['今天不用签到'],['还是请大家现在完成课堂出勤'],['你们已经打卡了吗']);
  await host.locator('#attendance-inline').waitFor();
  const wait=async predicate=>{
   for(let i=0;i<75;i++){const seen=await calls();if(predicate(seen))return seen;await page.waitForTimeout(100);}
   throw Error('Expected attendance request did not arrive');
  };
  const requests=await wait(list=>list.filter(row=>row.body?.action==='event').length===3);
  const ai=requests.filter(row=>row.pathname.endsWith('/ark/responses'));
  assert.equal(ai.length,1,'three candidates are reviewed in one request');
  assert.deepEqual(JSON.parse(ai[0].body.input[1].content).map(row=>row.text),['今天不用签到','还是请大家现在完成课堂出勤','你们已经打卡了吗']);
  assert.deepEqual(requests.filter(row=>row.body?.action==='event').map(row=>row.body.kind),['cancel','resume','resume']);
  const [firstResume,recovered]=requests.filter(row=>row.body?.kind==='resume').map(row=>row.body);
  assert.deepEqual(firstResume,recovered,'the retry carries the same event ID and evidence');
  assert.equal(await(worker||page).evaluate(()=>globalThis.attendanceAccepted.size),2);
  await page.waitForFunction(()=>document.querySelector('#zy-subtitle-host')?.shadowRoot.getElementById('attendance-log').textContent.includes('恢复签到 · 已发送'));
  assert.equal(requests.find(row=>row.body?.kind==='resume').body.repeat_minutes,5);
  assert.equal(requests.filter(row=>row.body?.action==='close').length,1);
  await append(['打开课堂 App'],['扫答题二维码'],['给你们两分钟']);
  await page.waitForTimeout(1400);
  assert.equal((await calls()).filter(row=>row.pathname.endsWith('/ark/responses')).length,1);
  await append(['请大家签'],['一下'],['到'],['打开课堂 App'],['扫屏幕上的码'],['给你们两分钟']);
  const checked=await wait(list=>list.filter(row=>row.pathname.endsWith('/ark/responses')).length===2);
  const combined=JSON.parse(checked.filter(row=>row.pathname.endsWith('/ark/responses')).at(-1).body.input[1].content);
  assert.deepEqual(combined.map(row=>row.text),['请大家签\n一下\n到','打开课堂 App\n扫屏幕上的码\n给你们两分钟']);
  await page.waitForFunction(()=>document.querySelector('#zy-subtitle-host')?.shadowRoot.getElementById('attendance-log').textContent.includes('待确认'));
  assert.equal((await calls()).filter(row=>row.body?.action==='event').length,3,'uncertain cues cannot send');
  await host.locator('#collapse').click();
  const launch=await host.locator('#compact-launcher').boundingBox(),pill=await host.locator('#attendance-compact').boundingBox();
  assert.ok(pill.y>launch.y+launch.height&&pill.x+pill.width<=launch.x+launch.width,'independent reminder hangs below the launcher');
  assert.equal(await host.locator('#attendance-compact').getAttribute('aria-checked'),'true');
  await host.locator('#attendance-compact').click();
  assert.equal(await host.locator('#attendance-compact').getAttribute('aria-checked'),'false');
  await wait(list=>list.filter(row=>row.body?.action==='close').length===2);
  await append(['现在补签']);
  await page.waitForTimeout(1400);
  assert.equal((await calls()).filter(row=>row.pathname.endsWith('/ark/responses')).length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS: '+(native?'Edge MV3':'Chrome')+' consent, filtered cues, batched AI, lost mail response recovered with the same ID, and collapsed off mode.');
 }finally{await context.close();await browser?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
