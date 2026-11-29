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
const redPicture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const movie=`<!doctype html><html><head><title>课表回放测试</title></head><body>
<video id="mainVideo" src="/fixture-media.mp4" style="width:900px;height:500px" muted preload="auto" playsinline></video>
<section id="pane-ppt">
  <div class="tab-ppt"><img src="/fixture-ppt.png"><time class="time">00:00:00</time></div>
  <div class="tab-ppt"><img src="/fixture-ppt-other.png"><time class="time">00:00:08</time></div>
</section>
<section id="pane-voice">
  <div class="trans-item"><span class="item-title">00:00:01</span><div class="trans-lan"><span>第一张课件的原字幕。</span></div></div>
  <div class="trans-item"><span class="item-title">00:00:09</span><div class="trans-lan"><span>第二张课件讨论学习率。</span></div></div>
</section></body></html>`;
async function waitForSeek(page){
  try{
    await page.waitForFunction(()=>document.querySelector('#zy-subtitle-host')?.shadowRoot
      .querySelector('[data-storm=replay-status]').textContent.startsWith('已定位 00:08'),null,{timeout:14000});
  }catch(error){
    console.error(await page.evaluate(()=>{
      const video=document.getElementById('mainVideo'),reader=document.querySelector('#zy-subtitle-host')?.shadowRoot;
      return {time:video?.currentTime,duration:video?.duration,ready:video?.readyState,seeking:video?.seeking,
        ranges:Array.from({length:video?.seekable.length||0},(_,i)=>[video.seekable.start(i),video.seekable.end(i)]),
        status:reader?.querySelector('[data-storm=replay-status]').textContent};
    }));
    throw error;
  }
}

async function serve(context) {
  await context.route(school+'/**', route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/fixture-media.mp4'){
      const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
      if(range){
        const start=Number(range[1]), end=Math.min(range[2]?Number(range[2]):video.length-1,video.length-1);
        return route.fulfill({status:206,body:video.subarray(start,end+1),contentType:'video/mp4',
          headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${end}/${video.length}`}});
      }
      return route.fulfill({status:200,body:video,contentType:'video/mp4',headers:{'Accept-Ranges':'bytes'}});
    }
    if(url.pathname==='/fixture-ppt-other.png')
      return route.fulfill({status:200,body:redPicture,contentType:'image/png'});
    if(url.pathname==='/fixture-ppt.png')
      return route.fulfill({status:200,body:picture,contentType:'image/png'});
    if(url.pathname==='/livingpage')
      return route.fulfill({status:200,body:url.searchParams.has('fixture_second') ? movie.replace(/<video .*?<\/video>/, '<template id="delayed-video">$&</template>') : movie,contentType:'text/html; charset=utf-8'});
    return route.fulfill({body:`<main class="personal_course_table">
      <ul><li class="class_opt" onclick="window.open('${replay}','_blank')"><span class="course_status">回放</span></li>
      <li class="class_opt" onclick="window.open('${replay}&fixture_second=1','_blank')"><span class="course_status">回放</span></li>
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
      window.stormCalls=[];window.questionBodies=[];window.paid=0;
      const note={summary:'本页讨论学习率如何决定步长。',paragraphs:[{text:'老师解释学习率。',cues:[1]}]};
      const prompt={scope:'official',id:'review',revision:1,label:'复习稿',prompt:'按复习顺序梳理。'};
      const saved=new Map();
      async function hash(value){
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
        return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
      }
      async function submit(input){
        const page=await hash([input.lesson,input.page,input.cues]);
        const style=input.preset?await hash([prompt.scope,prompt.id,prompt.revision,prompt.label,prompt.prompt]):'standard';
        const id=page+':'+style;
        if(input.generate&&!saved.has(id)){
          window.paid++;
          saved.set(id,{id,page,style,state:'running',label:input.preset?'复习稿 · v1':'AI 整理稿',
            note:input.preset?{...note,summary:'复习讲稿 '+input.page}:note});
        }
        return saved.get(id)||{state:'missing'};
      }
      window.GM_xmlhttpRequest=options=>{
        queueMicrotask(async()=>{
          const pathname=new URL(options.url).pathname.replace(/^\/gateway(?=\/)/,'');
          let data={};
          if(pathname==='/v1/me')data={permissions:{learning:true},usage:{requests:window.paid,request_limit:4},capabilities:{storm_reading:true,storm_reading_styles:true,storm_grouped_notes:true}};
          if(pathname==='/v1/prompts')data={prompts:[prompt]};
          if(pathname==='/v1/learning/jobs/create'){
            window.questionBodies.push(JSON.parse(options.data));
            data={id:'question-'+window.questionBodies.length};
          }
          if(pathname==='/v1/learning/jobs/poll'){
            const text='这是当前页的问答回复。';
            data={state:'complete',text,response:{output:[{type:'message',content:[{type:'output_text',text}]}]}};
          }
          if(pathname==='/v1/storm/notes'){
            const input=JSON.parse(options.data);window.stormCalls.push(input);
            data=input.pages?{results:await Promise.all(input.pages.map(page=>submit({
              ...page,lesson:input.lesson,preset:input.preset,generate:true,
            })))}:await submit(input);
          }
          if(pathname==='/v1/storm/status'){
            const {id,ids}=JSON.parse(options.data);
            function result(key){
              const item=saved.get(key);
              if(item)item.state='complete';
              return item||{state:'missing'};
            }
            data=ids?{results:ids.map(result)}:result(id);
          }
          if(pathname==='/v1/storm/pages'){
            const {pages}=JSON.parse(options.data);
            const found={};
            for(const item of saved.values()){
              if(!pages.includes(item.page))continue;
              (found[item.page]??=[]).push({id:item.id,style:item.style,state:item.state,label:item.label});
            }
            data={pages:found};
          }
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
    const ppt=reader.locator('[data-storm=ppt]');
    await ppt.hover();
    await page.mouse.wheel(0,420);
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    const layout=await ppt.boundingBox();
    await reader.getByRole('navigation',{name:'课件页码'}).hover();
    const previews=reader.locator('[data-storm=previews]');
    await previews.getByRole('button',{name:'第 1 页'}).waitFor();
    assert.deepEqual(await ppt.boundingBox(),layout);
    await previews.getByRole('button',{name:'第 1 页'}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'下一页'}).click();
    assert.equal(await page.evaluate(()=>document.querySelector('video').paused),true);
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    try{await reader.getByRole('button',{name:'整理本页',exact:true}).click();}
    catch(error){console.error(errors,await reader.locator('[data-storm=status]').textContent());throw error;}
    await reader.getByText('本页讨论学习率如何决定步长。',{exact:true}).waitFor();
    await reader.getByText('核对原字幕（1）').click();
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    await page.locator('#mainVideo').evaluate(video=>{
      video.addEventListener('play',()=>setTimeout(()=>{video.currentTime=0;},210),{once:true});
    });
    await reader.getByRole('button',{name:/回看本页视频/}).click();
    await reader.getByRole('button',{name:'收起视频'}).waitFor();
    await waitForSeek(page);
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
    await reader.getByRole('button',{name:'批量 AI 整理'}).click();
    const batch=reader.locator('[data-storm=batch-dialog]');
    await batch.getByRole('option',{name:'复习稿 · v1'}).waitFor({state:'attached'});
    await batch.getByRole('combobox',{name:'提示词'}).selectOption({label:'复习稿 · v1'});
    await batch.getByRole('combobox',{name:'每次发送页数'}).selectOption('2');
    await batch.getByRole('button',{name:'开始批量整理'}).click();
    await batch.getByText(/成功 2 页，未完成 0 页/).waitFor();
    await batch.getByRole('button',{name:'关闭'}).click();
    await reader.getByRole('button',{name:'复习稿 · v1',exact:true}).click();
    await reader.getByText('复习讲稿 1:8',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'AI 整理稿',exact:true}).click();
    await reader.getByText('本页讨论学习率如何决定步长。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.paid),3);
    assert.deepEqual(await page.evaluate(()=>stormCalls.filter(call=>call.pages).map(call=>call.pages.map(page=>page.page))),[['0:0','1:8']]);
    const rail=reader.getByRole('navigation',{name:'课件页码'});
    assert.equal(await rail.getByRole('button',{name:/第 2 页.*2 份稿件/}).getAttribute('data-state'),'complete');
    const beforeQuestion=await ppt.boundingBox();
    const dock=reader.locator('[data-storm=question-slot] #ai-learning');
    await reader.getByRole('button',{name:'问此页',exact:true}).click();
    await dock.getByText('问 PPT 第 2 页',{exact:true}).waitFor();
    assert.deepEqual(await ppt.boundingBox(),beforeQuestion);
    assert.equal(await page.evaluate(()=>questionBodies.length),0);
    assert.equal(await reader.getByText('本页讨论学习率如何决定步长。',{exact:true}).isHidden(),true);
    await reader.getByRole('button',{name:'上一页'}).click();
    assert.equal(await dock.getByText('问 PPT 第 2 页',{exact:true}).isVisible(),true);
    await dock.locator('#ai-question').fill('这页老师为什么提到步长？');
    await dock.locator('#ai-send').click();
    await dock.getByText('这是当前页的问答回复。',{exact:true}).waitFor();
    const question=await page.evaluate(()=>questionBodies[0].input.findLast(turn=>turn.role==='user').content);
    const questionText=question.filter(item=>item.type==='input_text').map(item=>item.text).join('\n');
    assert.match(questionText,/PPT 第 2 页/);
    assert.match(questionText,/第二张课件讨论学习率/);
    assert.doesNotMatch(questionText,/第一张课件的原字幕/);
    const questionImages=question.filter(item=>item.type==='input_image');
    assert.equal(questionImages.length,1);
    const pixel=await page.evaluate(async source=>{
      const image=new Image();
      image.src=source;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=1;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    },questionImages[0].image_url);
    assert.ok(pixel[0]>230&&pixel[1]<25&&pixel[2]<25,'the submitted image is still page 2');
    await dock.getByRole('button',{name:'返回讲稿'}).click();
    assert.equal(await dock.count(),0);
    await reader.getByRole('button',{name:'原字幕'}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'问此页',exact:true}).click();
    await dock.getByText('问 PPT 第 1 页',{exact:true}).waitFor();
    await dock.getByText('这是当前页的问答回复。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'原字幕'}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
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
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    await worker.evaluate(()=>chrome.storage.local.set({'gateway-guide-no-remind-v2':true}));
    await serve(context);
    const tab=await context.newPage();
    const errors=[];
    tab.on('pageerror',error=>errors.push(error.message));
    tab.setDefaultTimeout(10000);
    await tab.goto(school+'/');
    try{await tab.getByRole('button',{name:'暴风吸入'}).first().waitFor();}
    catch(error){
      console.error(errors,context.serviceWorkers().map(worker=>worker.url()),await tab.locator('body').innerText());
      throw error;
    }
    assert.equal(await tab.getByRole('button',{name:'暴风吸入'}).count(),2);
    const next=context.waitForEvent('page');
    await tab.getByRole('button',{name:'暴风吸入'}).first().click();
    const opened=await next;
    opened.setDefaultTimeout(12000);
    await opened.locator('#storm-reader').waitFor({timeout:12000});
    await opened.locator('#storm-reader').getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await tab.bringToFront();
    const secondPage=context.waitForEvent('page',{timeout:5000});
    await tab.getByRole('button',{name:'暴风吸入'}).nth(1).click();
    const second=await secondPage;
    await second.bringToFront();
    await second.waitForURL(/fixture_second=1/);
    await second.locator('#zy-storm-entry-loading').waitFor();
    await second.evaluate(()=>{
      const template=document.querySelector('#delayed-video');
      template.replaceWith(template.content);
    });
    await second.locator('#storm-reader').waitFor({timeout:12000});
    await second.locator('#zy-storm-entry-loading').waitFor({state:'detached'});
    await second.close();
    await opened.evaluate(()=>{
      const video=document.getElementById('mainVideo');
      window.schoolSeek=[];
      video.parentElement.__vue__={$refs:{player:{$el:video.parentElement,setPlayerPlayTime(time){
        window.schoolSeek.push(time);
        video.currentTime=time;
      }}}};
    });
    await opened.locator('#storm-reader').getByRole('button',{name:'下一页'}).click();
    await opened.locator('#storm-reader').getByRole('button',{name:/回看本页视频/}).click();
    await waitForSeek(opened);
    assert.ok(await opened.evaluate(()=>window.schoolSeek.includes(8)));
    const normal=context.waitForEvent('page');
    await tab.locator('.class_opt').first().locator('.course_status').click();
    const normalTab=await normal;
    await normalTab.locator('#storm-open').waitFor();
    assert.equal(await normalTab.locator('#storm-reader').isHidden(),true);
    assert.equal(await normalTab.locator('#zy-storm-entry-loading').count(),0);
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
