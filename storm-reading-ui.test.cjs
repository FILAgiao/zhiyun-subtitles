const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {groupPages,syncTargets} = require('./storm-reading.js');

const school='https://classroom.zju.edu.cn';
const replay=school+'/livingpage?course_id=course&sub_id=original&tenant_code=school';
const app='https://fixture-gateway.test';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const video=fs.readFileSync('.test-media/lecture.mp4');
const picture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xubkAAAAASUVORK5CYII=','base64');
const redPicture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const legacySummary='学习率与更新步长，老师进一步解释不同取值对模型训练和参数更新的影响。';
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
const longMovie=movie.replace('</section>',Array.from({length:34},(_,index)=>
  '<div class="tab-ppt"><img src="/fixture-ppt.png?page='+(index+3)+'"><time class="time">00:01:'+
    String(index).padStart(2,'0')+'</time></div>'
).join('')+'</section>');
async function openReading(page){
  await page.locator('#settings-open').click();
  await page.getByRole('tab',{name:'画面与布局'}).click();
  await page.locator('#settings-layout-panel #storm-open').click();
}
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
      return route.fulfill({status:200,body:url.searchParams.has('fixture_second') ? movie.replace(/<video .*?<\/video>/, '<template id="delayed-video">$&</template>') :
        url.searchParams.has('fixture_long') ? longMovie : movie,contentType:'text/html; charset=utf-8'});
    return route.fulfill({body:`<main class="personal_course_table">
      <ul><li class="class_opt" onclick="window.open('${replay}&fixture_long=1','_blank')"><span class="course_status">回放</span></li>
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
    await page.evaluate(({app,legacySummary})=>{
      const settings={'gateway-account-v1':{url:app,token:'fixture'},'gateway-guide-no-remind-v2':true,'cache-auto':false};
      window.GM_getValue=(key,fallback)=>settings[key]??fallback;
      window.GM_setValue=(key,value)=>settings[key]=value;
      window.GM_deleteValue=key=>delete settings[key];
      window.GM_registerMenuCommand=()=>{};
      window.stormCalls=[];window.questionBodies=[];window.translationBodies=[];window.paid=0;
      const note={summary:legacySummary,paragraphs:[
        {text:'- **学习率**决定更新步长。\n- 步长太大可能跳过最优点。',cues:[1]},
      ]};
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
          if(pathname==='/v1/me')data={permissions:{learning:true,translation:true},usage:{requests:window.paid,request_limit:4},capabilities:{storm_reading:true,storm_reading_styles:true,storm_grouped_notes:true}};
          if(pathname==='/v1/prompts')data={prompts:[prompt]};
          if(pathname==='/v1/ark/responses'){
            window.translationBodies.push(JSON.parse(options.data));
            data={output:[{type:'message',content:[{type:'output_text',text:'This is the transcript for the first slide.'}]}]};
          }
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
    },{app,legacySummary});
    await page.addScriptTag({content:fs.readFileSync('zhiyun-subtitles.user.js','utf8')});
    const ui=page.locator('#zy-subtitle-host');
    const reader=ui.locator('#storm-reader');
    try{await openReading(page);}
    catch(error){
      console.error(errors,await page.evaluate(()=>({url:location.href,
        video:document.querySelector('video')?.getBoundingClientRect().toJSON(),duration:document.querySelector('video')?.duration})));
      throw error;
    }
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    const ppt=reader.locator('[data-storm=ppt]');
    const currentPage=reader.locator('[data-storm=index] [aria-current=page]');
    assert.equal(await currentPage.textContent(),'01');
    await ppt.hover();
    await page.mouse.wheel(0,420);
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    assert.equal(await currentPage.textContent(),'02');
    const layout=await ppt.boundingBox();
    await reader.getByRole('navigation',{name:'课件页码'}).hover();
    const previews=reader.locator('[data-storm=previews]');
    await previews.getByRole('button',{name:'第 1 页'}).waitFor();
    assert.equal(await previews.locator('[aria-current=page]').textContent(),'第 2 页');
    assert.deepEqual(await ppt.boundingBox(),layout);
    await previews.getByRole('button',{name:'第 1 页'}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    assert.equal(await currentPage.textContent(),'01');
    await reader.getByRole('button',{name:'下一页'}).click();
    assert.equal(await page.evaluate(()=>document.querySelector('video').paused),true);
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    try{await reader.getByRole('button',{name:'整理本页',exact:true}).click();}
    catch(error){console.error(errors,await reader.locator('[data-storm=status]').textContent());throw error;}
    const topic=reader.locator('.storm-topic');
    await reader.getByRole('heading',{name:'本页主题'}).waitFor();
    await reader.getByText('学习率与更新步长',{exact:true}).waitFor();
    const fullSummary=reader.getByText(legacySummary,{exact:true});
    assert.equal(await fullSummary.isHidden(),true);
    await reader.getByText('完整概要',{exact:true}).click();
    await fullSummary.waitFor();
    await reader.getByText('完整概要',{exact:true}).click();
    assert.equal(await reader.locator('.storm-note-copy li').count(),2);
    assert.equal(await reader.locator('.storm-note-copy strong').textContent(),'学习率');
    await reader.getByText('整理依据 · 本页原字幕与可用的 PPT 识别文字',{exact:true}).waitFor();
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
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    await reader.getByText('学习率与更新步长',{exact:true}).waitFor();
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
    await reader.getByText('学习率与更新步长',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.paid),3);
    assert.deepEqual(await page.evaluate(()=>stormCalls.filter(call=>call.pages).map(call=>call.pages.map(page=>page.page))),[['0:0','1:8']]);
    const rail=reader.getByRole('navigation',{name:'课件页码'});
    assert.equal(await rail.getByRole('button',{name:/第 2 页.*2 份稿件/}).getAttribute('data-state'),'complete');
    const beforeQuestion=await ppt.boundingBox();
    const assistant=ui.locator('#ai-learning');
    const ask=reader.getByRole('button',{name:'问此页',exact:true});
    await ask.click();
    await assistant.getByText('问 PPT 第 2 页',{exact:true}).waitFor();
    assert.equal(await ask.getAttribute('aria-expanded'),'true');
    assert.equal(await assistant.evaluate(el=>el.parentNode===el.getRootNode()&&getComputedStyle(el).position==='fixed'),true);
    assert.deepEqual(await ppt.boundingBox(),beforeQuestion);
    assert.equal(await page.evaluate(()=>questionBodies.length),0);
    assert.equal(await topic.isVisible(),true);
    const initialAssistant=await assistant.boundingBox();
    assert.ok(initialAssistant.x+initialAssistant.width<=(await topic.boundingBox()).x);
    if(process.env.STORM_PREVIEW)await page.screenshot({path:process.env.STORM_PREVIEW});
    const title=await assistant.getByText('问 PPT 第 2 页',{exact:true}).boundingBox();
    await page.mouse.move(title.x+title.width/2,title.y+title.height/2);
    await page.mouse.down();
    await page.mouse.move(title.x+title.width/2-72,title.y+title.height/2-32,{steps:5});
    await page.mouse.up();
    assert.ok((await assistant.boundingBox()).x<initialAssistant.x-60);
    await reader.getByRole('button',{name:'上一页'}).click();
    assert.equal(await assistant.getByText('问 PPT 第 2 页',{exact:true}).isVisible(),true);
    await assistant.locator('#ai-question').fill('这页老师为什么提到步长？');
    await assistant.locator('#ai-send').click();
    await assistant.getByText('这是当前页的问答回复。',{exact:true}).waitFor();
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
    await assistant.getByRole('button',{name:'收起问此页'}).click();
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await ask.getAttribute('aria-expanded'),'false');
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'翻译设置',exact:true}).click();
    await ui.locator('#direction').selectOption('zh-en');
    await ui.locator('#settings-close').click();
    assert.equal(await page.evaluate(()=>translationBodies.length),0);
    await reader.getByRole('button',{name:'翻译 00:01 的原字幕'}).click();
    await reader.getByText('This is the transcript for the first slide.',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>translationBodies[0].input[0].content[0]),{
      type:'input_text',text:'第一张课件的原字幕。',translation_options:{source_language:'zh',target_language:'en'},
    });
    await ask.click();
    await assistant.getByText('问 PPT 第 1 页',{exact:true}).waitFor();
    await assistant.getByText('这是当前页的问答回复。',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'AI 对话',exact:true}).click();
    assert.equal(await assistant.getAttribute('aria-label'),'AI 讲解');
    assert.equal(await ask.getAttribute('aria-expanded'),'false');
    await assistant.getByRole('button',{name:'返回问题列表'}).click();
    await ui.locator('#ai-questions').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await ui.locator('#ai-questions').isHidden(),true);
    assert.equal(await reader.isVisible(),true);
    await ask.click();
    await page.setViewportSize({width:390,height:820});
    const compact=await assistant.boundingBox();
    assert.ok(compact.x>=0&&compact.x+compact.width<=390&&compact.y+compact.height<=820);
    await assistant.locator('#ai-question').press('Escape');
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await reader.isVisible(),true);
    await page.setViewportSize({width:1440,height:900});
    await reader.getByRole('button',{name:'AI 对话',exact:true}).click();
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    assert.equal(await reader.isHidden(),true);
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await page.locator('#mainVideo').evaluate(el=>el.style.position),'');
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}


async function automaticSync(){
  const segments=[
    {time:10,offset:2,text:'the financial market uses several different trading strategies for managing risk and measuring expected returns'},
    {time:1212,offset:5,text:'today students will study database relationships and examine the consequences of poorly structured queries'},
    {time:2409,offset:4,text:'the optical system uses a small aperture to control diffraction and improve contrast during industrial inspection'},
    {time:3610,offset:null,text:'the chemical experiment starts by measuring acidity before adding the prepared solution to the sample'},
  ];
  assert.deepEqual([...syncTargets([
    {start:2,original:'um'},...segments.map(row=>({start:row.time,original:row.text})),
    {start:3659,original:'there is too little remaining audio for this caption'},
  ],3660)],[[0,10],[1,1212],[2,2409],[3,3610]]);
  const sampleRate=16000, pcm=Buffer.alloc(44+sampleRate*4*2);
  pcm.write('RIFF',0);pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);
  pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);
  pcm.writeUInt32LE(sampleRate,24);pcm.writeUInt32LE(sampleRate*2,28);
  pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);
  pcm.writeUInt32LE(pcm.length-44,40);
  for(let i=0;i<sampleRate*4;i++)pcm.writeInt16LE(Math.round(6000*Math.sin(i*2*Math.PI*440/sampleRate)),44+i*2);

  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await serve(context);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(replay);
    await page.addScriptTag({path:require.resolve('./storm-reading.js')});
    const tone=Array.from(pcm);
    const actual=await page.evaluate(async bytes=>{
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'audio/wav'}));
      try{
        const sample=await ZYStormReading.recordSample({source:url,time:.25,seconds:1.5,signal:new AbortController().signal});
        const context=new AudioContext();
        try{
          const decoded=await context.decodeAudioData(await sample.blob.arrayBuffer());
          return {start:sample.started,hasSound:decoded.getChannelData(0).some(number=>Math.abs(number)>.02)};
        }finally{await context.close();}
      }finally{URL.revokeObjectURL(url);}
    },tone);
    assert.ok(actual.hasSound&&Math.abs(actual.start-.25)<.25,JSON.stringify(actual));

    await page.evaluate(({app,segments,tone})=>{
      const video=document.getElementById('mainVideo');
      Object.defineProperty(video,'duration',{value:3660});
      const settings={'gateway-account-v1':{url:app,token:'fixture'},'gateway-guide-no-remind-v2':true,'cache-auto':false};
      window.GM_getValue=(key,fallback)=>settings[key]??fallback;
      window.GM_setValue=(key,value)=>settings[key]=value;
      window.GM_deleteValue=key=>delete settings[key];
      window.GM_registerMenuCommand=()=>{};
      window.syncSamples=[];
      window.syncSubmissions=[];
      window.syncSaved=()=>Object.values(settings).find(value=>value?.anchors)?.anchors||[];
      const rows=document.getElementById('pane-voice');
      const slides=document.getElementById('pane-ppt');
      rows.replaceChildren();slides.replaceChildren();
      for(const [index,segment] of segments.entries()){
        const time=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(part=>String(part).padStart(2,'0')).join(':');
        const row=document.createElement('div');
        row.className='trans-item';
        row.innerHTML='<span class="item-title">'+time(segment.time)+'</span><div class="trans-lan"><span></span></div>';
        row.querySelector('.trans-lan span').textContent=segment.text;
        rows.append(row);
        const slide=document.createElement('div');
        slide.className='tab-ppt';
        slide.innerHTML='<img src="/fixture-ppt.png"><time class="time">'+time(index*1200)+'</time>';
        slides.append(slide);
      }
      window.GM_xmlhttpRequest=options=>{
        const path=new URL(options.url).pathname;
        queueMicrotask(()=>{
          let data={},responseHeaders='';
          if(path.endsWith('/v1/me'))data={permissions:{speech:true},usage:{request_limit:10}};
          if(path.endsWith('/v1/speech/submit')){
            const started=window.syncSamples.at(-1);
            const segment=segments.find(row=>Math.abs(row.time-started)<20);
            window.syncSubmissions.push(JSON.parse(options.data).audio.format);
            responseHeaders='x-api-status-code: 20000000';
            data={result:{utterances:[{text:segment.offset===null?'an unrelated newspaper article has been read out instead of the expected classroom speech':segment.text,
              start_time:segment.offset===null?500:Math.round((segment.time+segment.offset-started)*1000)}]}};
          }
          options.onload({status:200,responseHeaders,responseText:JSON.stringify(data)});
        });
        return {abort(){}};
      };
      window.mockStormRecording=async ({time})=>{
        window.syncSamples.push(time);
        if(window.syncSamples.length===1)await new Promise(resolve=>{window.continueSyncFixture=resolve;});
        return {blob:new Blob([new Uint8Array(tone)],{type:'audio/wav'}),started:time};
      };
    },{app,segments,tone});
    const script=fs.readFileSync('zhiyun-subtitles.user.js','utf8').replace('  const stormSpeechCredential=', '  ZYStormReading.recordSample=window.mockStormRecording;\n  const stormSpeechCredential=');
    await page.addScriptTag({content:script});
    await openReading(page);
    const reader=page.locator('#storm-reader');
    await reader.getByText('字幕同步 · 00:10 正在读取音轨',{exact:true}).waitFor();
    await page.waitForFunction(()=>typeof window.continueSyncFixture==='function');
    await page.evaluate(()=>window.continueSyncFixture());
    await reader.getByText('字幕同步 · 已应用 3 / 4 段',{exact:true}).waitFor();
    await reader.locator('[data-storm=sync] summary').click();
    for(const row of ['00:10 · 已应用偏移 +2 秒','20:12 · 已应用偏移 +5 秒','40:09 · 已应用偏移 +4 秒','60:10 · 未找到可靠匹配'])
      await reader.getByText(row,{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>syncSaved().map(row=>row.offset)),[2,5,4]);
    assert.deepEqual(await page.evaluate(()=>syncSubmissions),Array(4).fill('wav'));
    assert.equal(await page.locator('#mainVideo').evaluate(video=>video.currentTime),0);
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    await openReading(page);
    await reader.getByText('字幕同步 · 已应用 3 / 4 段',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>syncSubmissions.length),5,'reopening only retries the unresolved period');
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
        if(window.schoolSeek.length!==1)return;
        const replacement=video.cloneNode(false);
        video.remove();
        setTimeout(()=>this.$el.prepend(replacement),400);
      }}}};
    });
    await opened.locator('#storm-reader').getByRole('button',{name:'下一页'}).click();
    await opened.locator('#storm-reader').getByRole('button',{name:/回看本页视频/}).click();
    await waitForSeek(opened);
    assert.ok(await opened.evaluate(()=>window.schoolSeek.includes(8)));
    await opened.locator('#storm-reader').getByRole('button',{name:'收起视频'}).waitFor();
    const reader=opened.locator('#storm-reader');
    await reader.getByRole('button',{name:'收起视频'}).click();
    const rail=reader.getByRole('navigation',{name:'课件页码'});
    const currentPage=rail.locator('[aria-current=page]');
    assert.equal(await rail.getByRole('button').count(),36);
    const lastVisible=await rail.evaluate(element=>[...element.children].findLastIndex(button=>
      button.getBoundingClientRect().bottom<=element.getBoundingClientRect().top+element.clientTop+element.clientHeight
    ));
    assert.ok(lastVisible>1&&lastVisible<35);
    await rail.locator('[data-page-index="'+lastVisible+'"]').click();
    await reader.locator('[data-storm=course]').hover();
    await reader.locator('[data-storm=previews]').waitFor({state:'hidden'});
    await reader.locator('[data-storm=ppt]').hover();
    await opened.mouse.wheel(0,420);
    const nextNumber=String(lastVisible+2).padStart(2,'0');
    await reader.getByAltText('PPT 第 '+(lastVisible+2)+' 页').waitFor();
    assert.equal(await currentPage.textContent(),nextNumber);
    assert.ok(await rail.evaluate(element=>element.scrollTop>0));
    assert.ok(await currentPage.evaluate(button=>button.getBoundingClientRect().bottom<=button.parentElement.getBoundingClientRect().bottom));
    assert.equal(await currentPage.evaluate(button=>getComputedStyle(button).fontWeight),'700');
    await rail.evaluate(element=>{element.scrollTop=element.scrollHeight;});
    assert.equal(await currentPage.textContent(),nextNumber);
    await reader.getByRole('button',{name:'上一页'}).click();
    assert.equal(await currentPage.textContent(),String(lastVisible+1).padStart(2,'0'));
    assert.ok(await currentPage.evaluate(button=>button.getBoundingClientRect().top>=button.parentElement.getBoundingClientRect().top));
    await rail.locator('[data-page-index="35"]').click();
    assert.equal(await currentPage.textContent(),'36');
    await opened.setViewportSize({width:390,height:820});
    await opened.waitForFunction(()=>{
      const rail=document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('[data-storm=index]');
      const current=rail.querySelector('[aria-current=page]');
      const viewport=rail.getBoundingClientRect(), button=current.getBoundingClientRect();
      return current.textContent==='36'&&rail.scrollLeft>0&&button.left>=viewport.left&&button.right<=viewport.right;
    });
    const normal=context.waitForEvent('page');
    await tab.locator('.class_opt').first().locator('.course_status').click();
    const normalTab=await normal;
    const tools=normalTab.locator('#study-tools');
    await tools.waitFor();
    assert.deepEqual(await tools.getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.id)),['show-slides','focus-fullscreen']);
    const ppt=await tools.locator('#show-slides').boundingBox();
    const fullscreen=await tools.locator('#focus-fullscreen').boundingBox();
    assert.ok(ppt&&fullscreen&&Math.abs(ppt.y-fullscreen.y)<1&&ppt.x+ppt.width<=fullscreen.x,'PPT and fullscreen share the same row');
    assert.equal(await normalTab.locator('#storm-reader').isHidden(),true);
    assert.equal(await normalTab.locator('#zy-storm-entry-loading').count(),0);
    await openReading(normalTab);
    await normalTab.locator('#storm-reader').waitFor();
    assert.ok(await normalTab.locator('#settings-dialog').isHidden());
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
  if(process.argv.includes('--sync'))await automaticSync();
  else await reading();
  console.log('Storm reading checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
