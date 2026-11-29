const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {groupPages} = require('./storm-reading.js');

const school='https://classroom.zju.edu.cn';
const replay=school+'/livingpage?course_id=course&sub_id=original&tenant_code=school';
const app='https://fixture-gateway.test';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const video=fs.readFileSync('.test-media/lecture.mp4');
const picture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xubkAAAAASUVORK5CYII=','base64');
const movie=`<!doctype html><html><head><title>课表回放测试</title></head><body>
<video id="mainVideo" src="/fixture-media.mp4" style="width:900px;height:500px" muted preload="auto" playsinline></video>
<section id="pane-ppt">
  <div class="tab-ppt"><img src="/fixture-ppt.png"><time class="time">00:00:00</time></div>
  <div class="tab-ppt"><img src="/fixture-ppt.png"><time class="time">00:00:08</time></div>
</section>
<section id="pane-voice">
  <div class="trans-item"><span class="item-title">00:00:01</span><div class="trans-lan"><span>第一张课件的原字幕。</span></div></div>
  <div class="trans-item"><span class="item-title">00:00:09</span><div class="trans-lan"><span>第二张课件讨论学习率。</span></div></div>
</section></body></html>`;

async function serve(context) {
  await context.route(school+'/**', route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/fixture-media.mp4')
      return route.fulfill({status:200,body:video,contentType:'video/mp4'});
    if(url.pathname==='/fixture-ppt.png')
      return route.fulfill({status:200,body:picture,contentType:'image/png'});
    if(url.pathname==='/livingpage')
      return route.fulfill({status:200,body:movie,contentType:'text/html; charset=utf-8'});
    return route.fulfill({body:`<main class="personal_course_table">
      <ul><li class="class_opt" onclick="window.open('${replay}','_blank')"><span class="course_status">回放</span></li>
      <li class="class_opt"><span class="course_status">直播中</span></li></ul></main>`,contentType:'text/html; charset=utf-8'});
  });
}

async function reading() {
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await serve(context);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.goto(replay);
    await page.evaluate(app=>{
      const settings={'gateway-account-v1':{url:app,token:'fixture'},'gateway-guide-no-remind-v2':true,'cache-auto':false};
      window.GM_getValue=(key,fallback)=>settings[key]??fallback;
      window.GM_setValue=(key,value)=>settings[key]=value;
      window.GM_deleteValue=key=>delete settings[key];
      window.GM_registerMenuCommand=()=>{};
      window.stormCalls=[];window.paid=0;
      const note={summary:'本页讨论学习率如何决定步长。',paragraphs:[{text:'老师解释学习率。',cues:[1]}]};
      window.GM_xmlhttpRequest=options=>{
        queueMicrotask(()=>{
          const pathname=new URL(options.url).pathname.replace(/^\/gateway(?=\/)/,'');
          let data={};
          if(pathname==='/v1/me')data={permissions:{learning:true},usage:{requests:window.paid,request_limit:4},capabilities:{storm_reading:true}};
          if(pathname==='/v1/storm/notes'){
            const input=JSON.parse(options.data);window.stormCalls.push(input);
            if(input.generate){window.paid++;data={state:'running',id:'job'};}
            else data=window.paid?{state:'complete',note}:{state:'missing'};
          }
          if(pathname==='/v1/storm/status')data={state:'complete',note};
          options.onload({status:200,responseText:JSON.stringify(data)});
        });
        return {abort(){}};
      };
    },app);
    await page.addScriptTag({content:fs.readFileSync('zhiyun-subtitles.user.js','utf8')});
    const ui=page.locator('#zy-subtitle-host');
    const reader=ui.locator('#storm-reader');
    try{await ui.locator('#storm-open').click();}
    catch(error){
      console.error(errors,await page.evaluate(()=>({url:location.href,
        video:document.querySelector('video')?.getBoundingClientRect().toJSON(),duration:document.querySelector('video')?.duration})));
      throw error;
    }
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'下一页'}).click();
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.querySelector('video').paused),true);
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    try{await reader.getByRole('button',{name:'整理本页',exact:true}).click();}
    catch(error){console.error(errors,await reader.locator('[data-storm=status]').textContent());throw error;}
    await reader.getByText('本页讨论学习率如何决定步长。',{exact:true}).waitFor();
    await reader.getByText('核对原字幕（1）').click();
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:/回看本页视频/}).click();
    await reader.getByRole('button',{name:'收起视频'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('video').currentTime>=7.9);
    assert.equal(await page.evaluate(()=>document.querySelectorAll('video').length),1);
    const slot=await reader.locator('[data-storm=video]').boundingBox();
    const position=await page.locator('#mainVideo').boundingBox();
    assert.ok(Math.abs(slot.x-position.x)<2&&Math.abs(slot.y-position.y)<2);
    assert.equal(await page.evaluate(({x,y,width,height})=>document.elementFromPoint(x+width/2,y+height/2)?.id,slot),'mainVideo');
    await reader.getByRole('button',{name:'收起视频'}).click();
    await reader.getByRole('button',{name:'原字幕'}).click();
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    await reader.getByText('本页讨论学习率如何决定步长。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.paid),1);
    assert.deepEqual(await page.evaluate(()=>stormCalls.find(call=>call.generate).cues),['第二张课件讨论学习率。']);
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    assert.equal(await reader.isHidden(),true);
    assert.equal(await page.locator('#mainVideo').evaluate(el=>el.style.position),'');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}

async function timetable(){
  const temp=path.resolve(os.tmpdir());
  const browserProfile=fs.mkdtempSync(path.join(temp,'zhiyun-storm-edge-'));
  const extension=path.resolve('dist/extension');
  let context;
  try{
    const edge=process.env.PLAYWRIGHT_EXTENSION_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    context=await chromium.launchPersistentContext(browserProfile,{headless:true,executablePath:edge,args:[
      '--disable-extensions-except='+extension,'--load-extension='+extension,
    ]});
    await serve(context);
    const tab=await context.newPage();
    const errors=[];
    tab.on('pageerror',error=>errors.push(error.message));
    tab.setDefaultTimeout(10000);
    await tab.goto(school+'/');
    try{await tab.getByRole('button',{name:'暴风吸入'}).waitFor();}
    catch(error){
      console.error(errors,context.serviceWorkers().map(worker=>worker.url()),await tab.locator('body').innerText());
      throw error;
    }
    assert.equal(await tab.getByRole('button',{name:'暴风吸入'}).count(),1);
    const next=context.waitForEvent('page');
    await tab.getByRole('button',{name:'暴风吸入'}).click();
    const opened=await next;
    await opened.locator('#storm-reader').waitFor({timeout:12000});
    await opened.locator('#storm-reader').getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    const normal=context.waitForEvent('page');
    await tab.locator('.class_opt').first().locator('.course_status').click();
    const normalTab=await normal;
    await normalTab.locator('#storm-open').waitFor();
    assert.equal(await normalTab.locator('#storm-reader').isHidden(),true);
  }finally{
    await context?.close();
    if(path.dirname(path.resolve(browserProfile))===temp&&path.basename(browserProfile).startsWith('zhiyun-storm-edge-'))
      fs.rmSync(browserProfile,{recursive:true,force:true});
  }
}

(async()=>{
  const {allowedRequest}=require('./extension/background.js');
  const api='https://47.77.182.216.sslip.io/gateway/v1/storm/';
  assert.equal(allowedRequest({url:api+'notes',method:'POST',data:'{}'}).method,'POST');
  assert.throws(()=>allowedRequest({url:api+'other',method:'POST',data:'{}'}),/denied/i);
  const grouped=groupPages([{time:4},{time:14},{time:null}],[
    {start:0,end:1,original:'片头'},{start:3,end:14,original:'跨页'},{start:14,end:16,original:'下一页'},
  ],time=>time+2,1);
  assert.deepEqual(grouped.pages.map(page=>page.cues.map(cue=>[cue.text,cue.boundary])),[[['跨页',true]],[['下一页',false]],[]]);
  assert.equal(grouped.unassigned[0].text,'片头');
  if(process.argv.includes('--extension'))await timetable();
  else await reading();
  console.log('Storm reading checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
