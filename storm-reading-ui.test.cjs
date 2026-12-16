const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {groupPages,syncTargets} = require('./storm-reading.js');

const hzcu=process.argv.includes('--hzcu');
const school=hzcu?'https://classroom.hzcu.edu.cn':'https://classroom.zju.edu.cn';
const replayPath=hzcu?'/livingroomnew':'/livingpage';
const videoId=hzcu?'cmc_player_video':'mainVideo';
const replay=school+replayPath+'?course_id=course&sub_id=original&tenant_code='+(hzcu?'21':'school');
const app='https://fixture-gateway.test';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const video=fs.readFileSync('.test-media/lecture.mp4');
const picture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xubkAAAAASUVORK5CYII=','base64');
const redPicture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
const legacySummary='本页讲什么：本页说明了学习率与更新步长，老师进一步解释不同取值对模型训练和参数更新的影响。';
const movie=`<!doctype html><html><head><title>课表回放测试</title></head><body>
<header style="display:flex;align-items:center;height:44px;background:#303030;color:white"><span>课堂回放</span><button>收藏</button><button>点赞</button></header>
${hzcu?'<span class="header-status-video">回放</span>':''}
<video id="${videoId}" src="/fixture-media.mp4" style="width:900px;height:500px" muted preload="auto" playsinline></video>
<section id="pane-ppt">
  <div class="tab-ppt"><img src="/fixture-ppt.png"><time class="time">00:00:01</time></div>
  <div class="tab-ppt"><img src="/fixture-ppt-other.png"><time class="time">00:00:08</time></div>
</section>
<section id="pane-voice">
  <div class="trans-item"><span class="item-title">00:00:00</span><div class="trans-lan"><span>片头原字幕。</span></div></div>
  <div class="trans-item"><span class="item-title">00:00:01</span><div class="trans-lan"><span>第一张课件的原字幕。</span></div></div>
  <div class="trans-item"><span class="item-title">00:00:09</span><div class="trans-lan"><span>第二张课件讨论学习率。</span></div></div>
</section></body></html>`;
const longMovie=movie.replace('</section>',Array.from({length:34},(_,index)=>
  '<div class="tab-ppt"><img src="/fixture-ppt.png?page='+(index+3)+'"><time class="time">00:01:'+
    String(index).padStart(2,'0')+'</time></div>'
).join('')+'</section>');
async function openReading(page){
  await page.locator('header #storm-open').click();
}

async function organizeCurrentPage(reader){
  await reader.getByRole('button',{name:'AI 改写',exact:true}).click();
  const dialog=reader.getByRole('dialog',{name:'AI 改写'});
  await dialog.getByRole('combobox',{name:'整理方式'}).selectOption('standard');
  await dialog.getByRole('button',{name:'整理本页',exact:true}).click();
}

async function serve(context, beforeReplay) {
  await context.route(school+'/**', async route=>{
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
    if(url.pathname===replayPath){
      await beforeReplay?.(url);
      return route.fulfill({status:200,body:url.searchParams.has('fixture_second') ? movie.replace(/<video .*?<\/video>/, '<template id="delayed-video">$&</template>') :
        url.searchParams.has('fixture_long') ? longMovie : movie,contentType:'text/html; charset=utf-8'});
    }
    return route.fulfill({body:`<main class="personal_course_table">
      <ul><li class="class_opt" onclick="window.open('${replay}&fixture_long=1','_blank')"><span class="course_status">回放</span></li>
      <li class="class_opt" onclick="window.open('${replay}&fixture_second=1','_blank')"><span class="course_status">回放</span></li>
      <li class="class_opt"><span class="course_status">直播中</span></li></ul></main>`,contentType:'text/html; charset=utf-8'});
  });
}

async function readerState(){
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:750}});
    await page.route('https://fixture-reader.test/**',route=>route.fulfill({
      contentType:'text/html',body:'<header><button id="school">学校按钮</button></header><div id="reader-host"></div>',
    }));
    let releaseImages;
    const imageGate=new Promise(resolve=>{releaseImages=resolve;});
    await page.route('**/?ppt=*',async route=>{
      await imageGate;
      if(new URL(route.request().url()).searchParams.get('ppt')==='1')
        return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1350"><rect width="100%" height="100%" fill="green"/></svg>'});
      return route.fulfill({contentType:'image/png',body:picture});
    });
    await page.goto('https://fixture-reader.test/');
    await page.addScriptTag({path:'ppt-viewport.js'});
    await page.addScriptTag({path:'storm-reading.js'});
    await page.evaluate(()=>{
      const shadow=document.querySelector('#reader-host').attachShadow({mode:'open'});
      const css=document.createElement('style');
      css.textContent='[hidden]{display:none!important}';
      shadow.append(css);
      const entry=document.createElement('button');
      entry.id='storm-open';entry.textContent='暴风吸入';
      const preset={scope:'user',id:'review',revision:1,label:'复习稿',prompt:'复习'};
      const slides=Array.from({length:3},(_,index)=>({time:index*100,url:location.href+'?ppt='+index}));
      const snapshot={eligible:true,course:'fixture-course',title:'测试课程',video:null,slides,signature:'fixture',
        offset:0,pptOffset:0,anchors:[],cues:[],videoTime:time=>time+snapshot.offset};
      window.pendingNotes=[];window.noteLookups=[];
      let credential='';
      const gateway={
        credential:()=>credential,
        prompts:{list:async()=>({prompts:[preset]})},
        storm:{
          grouped:()=>new Promise(resolve=>{window.finishSetup=()=>resolve(false);}),
          pages:async()=>({pages:{}}),
          note:body=>{
            if(body.generate)return new Promise(resolve=>pendingNotes.push({body,finish:()=>resolve({state:'complete'})}));
            noteLookups.push(body);
            return new Promise(resolve=>{window.finishLookup=()=>resolve({state:'missing'});});
          },
        },
      };
      const reader=ZYStormReading.mount({shadow,entry,gateway,read:()=>({...snapshot}),loadSources(){},
        getTerms:()=>window.holdTerms?new Promise(resolve=>{window.releaseTerms=()=>resolve('课件术语');}):Promise.resolve(''),
        getValue:(key,fallback)=>key==='ppt-viewport-v1:fixture-course'?{zoom:200,x:0.1,y:0}:
          key==='storm-reading-note-style-v1'?preset:fallback,
        translateCaption:()=>({promise:Promise.resolve('字幕翻译'),abort(){}}),
      });
      window.signIn=()=>{
        credential='fixture';
        reader.update();
      };
      window.updateCaptions=(starts,offset=0)=>{
        snapshot.cues=starts.map((value,index)=>{
          const {start,text}=typeof value==='number'?{start:value,text:'原字幕 '+index}:value;
          return {start,end:start+.5,original:text};
        });
        snapshot.offset=offset;
        reader.update();
      };
      reader.update();
    });
    const entry=page.locator('#storm-open'), reader=page.locator('#storm-reader');
    await entry.click();
    const viewport=reader.locator('[data-storm=ppt]');
    const image=viewport.locator('img');
    const frames=await viewport.evaluate(async viewport=>{
      const image=viewport.querySelector('img'),samples=[];
      for(const deltaY of [100,100,-200]){
        viewport.dispatchEvent(new WheelEvent('wheel',{deltaY,cancelable:true}));
        await new Promise(requestAnimationFrame);
        samples.push({page:image.alt,scale:new DOMMatrix(getComputedStyle(image).transform).a});
      }
      return samples;
    });
    releaseImages();
    assert.deepEqual(frames.map(frame=>frame.page),['PPT 第 2 页','PPT 第 3 页','PPT 第 1 页']);
    assert.deepEqual(frames.map(frame=>frame.scale),[2,2,2],'remembered zoom during pending image requests');
    await image.evaluate(el=>el.decode());
    const loadedTransform=await image.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).toJSON());
    assert.equal(loadedTransform.a,2);
    assert.ok(loadedTransform.e>0,'remembered pan uses the decoded slide dimensions');
    const initialWidth=await image.evaluate(el=>el.getBoundingClientRect().width);
    for(const deltaY of [100,100,-200]){
      await viewport.evaluate(async(el,deltaY)=>{
        el.dispatchEvent(new WheelEvent('wheel',{deltaY,cancelable:true}));
        await new Promise(requestAnimationFrame);
        await el.querySelector('img').decode();
      },deltaY);
      assert.equal(await image.evaluate(el=>el.getBoundingClientRect().width),initialWidth,
        'different image resolutions share the same zoomed viewport');
    }
    const content=reader.locator('[data-storm=content]');
    const status=reader.locator('[data-storm=status]');
    const rewrite=reader.getByRole('button',{name:'AI 改写',exact:true});
    assert.equal(await reader.getByRole('button',{name:'AI 整理稿',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await status.textContent(),'等待学校原字幕，匹配到本页后可整理。');
    assert.equal(await content.textContent(),'');
    assert.equal(await rewrite.isDisabled(),true);
    await page.evaluate(()=>window.updateCaptions([-5,{start:1,text:' \t '}]));
    assert.equal(await status.textContent(),'本页暂无匹配的原字幕，匹配后可整理。');
    assert.equal(await content.textContent(),'');
    assert.equal(await rewrite.isDisabled(),true);
    assert.deepEqual(await page.evaluate(()=>[noteLookups.length,pendingNotes.length]),[0,0]);
    await page.evaluate(()=>window.updateCaptions([{start:1,text:'新匹配的原字幕'}]));
    await content.getByRole('button',{name:'登录账号',exact:true}).waitFor();
    assert.equal(await content.getByRole('button',{name:'批量 AI 整理',exact:true}).count(),0);
    await page.evaluate(()=>window.signIn());
    await page.waitForFunction(()=>typeof finishLookup==='function');
    assert.equal(await content.textContent(),'');
    await page.evaluate(()=>window.finishLookup());
    const starter=content.getByRole('button',{name:'批量 AI 整理',exact:true});
    await starter.waitFor();
    assert.equal(await content.locator('.storm-line').count(),0);
    assert.equal(await content.getByRole('button',{name:/讲解此页|整理此页/}).count(),0);
    const headBatch=reader.locator('.storm-head').getByRole('button',{name:'批量 AI 整理',exact:true});
    for(const button of [headBatch,starter]){
      assert.equal(await button.getAttribute('aria-haspopup'),'dialog');
      const icon=button.locator(':scope > .storm-batch-icon:first-child');
      assert.equal(await icon.getAttribute('aria-hidden'),'true');
      assert.match(await icon.evaluate(node=>getComputedStyle(node).backgroundImage),/linear-gradient/);
    }
    const courseIntro=content.locator('[data-storm=course-intro]');
    await courseIntro.getByRole('heading',{name:'本课还没有 AI 整理稿'}).waitFor();
    await content.getByText('可先整理已匹配原字幕的 1 页。',{exact:true}).waitFor();
    await page.evaluate(()=>window.updateCaptions([{start:1,text:'新匹配的原字幕'},101]));
    await content.getByText('可先整理已匹配原字幕的 2 页。',{exact:true}).waitFor();
    const alignment=await content.evaluate(container=>{
      const region=container.getBoundingClientRect();
      const intro=container.querySelector('[data-storm=course-intro]').getBoundingClientRect();
      const button=container.querySelector('.storm-batch-action').getBoundingClientRect();
      return {horizontal:Math.abs(button.left+button.width/2-region.left-region.width/2),
        vertical:Math.abs((intro.top+button.bottom)/2-region.top-container.clientHeight/2)};
    });
    assert.ok(alignment.horizontal<4&&alignment.vertical<30);
    assert.equal(await rewrite.isEnabled(),true);
    assert.equal(await page.evaluate(()=>pendingNotes.length),0);
    assert.deepEqual(await page.evaluate(()=>noteLookups.map(job=>job.cues)),[['新匹配的原字幕']]);
    assert.equal(await page.evaluate(()=>noteLookups[0].preset),undefined);
    await starter.click();
    const confirmation=reader.getByRole('dialog',{name:'批量 AI 整理'});
    await confirmation.getByText('正在读取提示词和已有讲稿…').waitFor();
    await page.evaluate(()=>window.finishSetup());
    await confirmation.getByText(/最多使用 2 次/).waitFor();
    assert.equal(await page.evaluate(()=>pendingNotes.length),0);
    await confirmation.getByRole('button',{name:'关闭',exact:true}).click();
    assert.equal(await starter.evaluate(button=>button.getRootNode().activeElement===button),true);
    await page.evaluate(()=>{window.holdTerms=true;});
    await organizeCurrentPage(reader);
    await page.waitForFunction(()=>typeof releaseTerms==='function');
    await page.evaluate(async()=>{
      window.updateCaptions([]);
      window.holdTerms=false;
      window.releaseTerms();
      await Promise.resolve();
    });
    assert.equal(await page.evaluate(()=>pendingNotes.length),0);
    assert.equal(await content.textContent(),'');
    assert.equal(await rewrite.isDisabled(),true);
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    const batchButton=reader.locator('[data-storm=batch]');
    await batchButton.focus();
    await page.keyboard.press('Tab');
    assert.equal(await reader.locator('[data-storm=close]').evaluate(button=>button.getRootNode().activeElement===button),true);
    await batchButton.click();
    const dialog=reader.locator('[data-storm=batch-dialog]');
    const start=dialog.getByRole('button',{name:'开始批量整理'});
    await dialog.getByText('正在读取提示词和已有讲稿…').waitFor();
    assert.equal(await start.isDisabled(),true);
    await page.evaluate(()=>window.finishSetup());
    await dialog.getByText('等学校字幕与课件匹配后可以开始整理。').waitFor();
    assert.equal(await start.isDisabled(),true);
    await page.evaluate(()=>window.updateCaptions([1]));
    await dialog.getByText(/最多使用 1 次/).waitFor();
    await dialog.getByText(/另有 2 页暂未匹配到原字幕/).waitFor();
    const includeCurrent=dialog.getByRole('checkbox',{name:'包含当前页'});
    await includeCurrent.uncheck();
    await dialog.getByText('当前页已排除，暂无其他待整理页。').waitFor();
    assert.equal(await start.isDisabled(),true);
    await page.evaluate(()=>window.updateCaptions([1,101,201]));
    await dialog.getByText(/最多使用 2 次/).waitFor();
    assert.equal(await start.isEnabled(),true);
    const batchPrompt=dialog.getByRole('combobox',{name:'提示词'});
    assert.equal(await batchPrompt.inputValue(),'standard');
    await batchPrompt.selectOption({label:'复习稿 · v1'});
    await start.click();
    await page.waitForFunction(()=>pendingNotes.length===1);
    await batchButton.locator('.storm-batch-icon').waitFor();
    assert.match(await batchButton.locator('[data-storm=batch-label]').textContent(),/^批量整理 \d+ \/ \d+$/);
    await dialog.getByRole('button',{name:'收起'}).click();
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    assert.equal(await entry.evaluate(node=>node===document.activeElement),true);
    await page.evaluate(()=>pendingNotes[0].finish());
    await page.waitForFunction(()=>pendingNotes.length===2);
    await entry.click();
    await batchButton.click();
    await dialog.getByRole('button',{name:'停止剩余页'}).click();
    await page.evaluate(()=>pendingNotes[1].finish());
    await dialog.getByText(/已停止发送剩余页/).waitFor();
    assert.deepEqual(await page.evaluate(()=>pendingNotes.map(job=>job.body.preset.id)),['review','review']);
    assert.deepEqual(await page.evaluate(()=>pendingNotes.map(job=>job.body.page)),['1:100','2:200']);
    await dialog.getByRole('button',{name:'关闭'}).click();
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    const body=reader.locator('[data-storm=content]');
    const stamps=Array.from({length:60},(_,index)=>index+1);
    await page.evaluate(stamps=>window.updateCaptions(stamps),stamps);
    await reader.getByRole('button',{name:'翻译 00:01 的原字幕'}).click();
    await reader.getByText('字幕翻译',{exact:true}).waitFor();
    await body.evaluate(node=>{node.scrollTop=400;});
    const scroll=await body.evaluate(node=>node.scrollTop);
    assert.ok(scroll>0);
    await page.evaluate(stamps=>window.updateCaptions(stamps,1),stamps);
    assert.equal(await body.evaluate(node=>node.scrollTop),scroll);
    assert.equal(await reader.getByRole('button',{name:'翻译 00:02 的原字幕'}).count(),1);
    assert.equal(await reader.getByText('字幕翻译',{exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>pendingNotes.length),2);

    const confirmed=[{start:1,text:'甲页'},{start:101,text:'乙页'},{start:201,text:'丙页'}];
    await page.evaluate(confirmed=>window.updateCaptions(confirmed),confirmed);
    await batchButton.click();
    await page.evaluate(()=>window.finishSetup());
    await dialog.getByText(/最多使用 3 次/).waitFor();
    await start.click();
    await page.waitForFunction(()=>pendingNotes.length===3);
    await page.evaluate(confirmed=>window.updateCaptions(confirmed.map(cue=>cue.start===101?{...cue,text:'  '}:cue)),confirmed);
    await page.evaluate(()=>pendingNotes[2].finish());
    await page.waitForFunction(()=>pendingNotes.length===4);
    assert.deepEqual(await page.evaluate(()=>pendingNotes.slice(2).map(job=>job.body.cues)),[['甲页'],['丙页']]);
    await page.evaluate(()=>pendingNotes[3].finish());
    await dialog.getByText(/成功 2 页，未完成 0 页。 1 页的字幕匹配发生变化，已跳过/).waitFor();
    await dialog.getByRole('button',{name:'关闭'}).click();
    await page.evaluate(()=>window.updateCaptions([{start:2,text:'单页改写测试'},{start:102,text:'下一页普通整理测试'}]));
    await rewrite.click();
    await reader.locator('[data-storm=rewrite-prompt]').selectOption({label:'复习稿 · v1'});
    await reader.getByRole('button',{name:'整理本页',exact:true}).click();
    await page.waitForFunction(()=>pendingNotes.length===5);
    assert.equal(await page.evaluate(()=>pendingNotes[4].body.preset.id),'review');
    await reader.getByRole('button',{name:'下一页'}).click();
    await page.waitForFunction(()=>noteLookups.at(-1)?.page==='1:100');
    await page.evaluate(()=>window.finishLookup());
    await starter.waitFor();
    assert.equal(await content.getByText(/复习稿/).count(),0);
    await batchButton.click();
    await page.evaluate(()=>window.finishSetup());
    await dialog.getByText(/最多使用/).waitFor();
    assert.equal(await batchPrompt.inputValue(),'standard');
    await dialog.getByRole('button',{name:'关闭'}).click();
    await organizeCurrentPage(reader);
    await page.waitForFunction(()=>pendingNotes.length===6);
    assert.equal(await page.evaluate(()=>pendingNotes[5].body.preset),undefined);
  }finally{await browser.close();}
}

async function readerMergeAndDelete(){
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:750}});
    await page.route('https://fixture-reader.test/**',route=>route.fulfill({
      contentType:'text/html',body:'<header></header><div id="reader-host"></div>',
    }));
    await page.goto('https://fixture-reader.test/');
    await page.addScriptTag({path:'ppt-viewport.js'});
    await page.addScriptTag({path:'storm-reading.js'});
    await page.evaluate(async()=>{
      const shadow=document.querySelector('#reader-host').attachShadow({mode:'open'});
      const style=document.createElement('style');
      style.textContent='[hidden]{display:none!important}';
      shadow.append(style);
      const entry=document.createElement('button');
      entry.id='storm-open';entry.textContent='暴风吸入';
      const canvas=document.createElement('canvas');
      canvas.width=768;canvas.height=432;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,768,432);
      ctx.fillStyle='black';ctx.font='32px sans-serif';ctx.fillText('Learning rate',100,120);
      ctx.fillRect(100,150,400,5);
      const first=canvas.toDataURL(), near=canvas.toDataURL('image/jpeg',.82);
      ctx.fillText('0.05',100,220);
      const newContent=canvas.toDataURL();
      const slides=[first,near,newContent,first,'https://fixture-reader.test/missing.png']
        .map((url,index)=>({url,time:index*10}));
      const cues=[
        [2,3,'第一条字幕'],[9,11,'跨组内原页'],[12,13,'相同内容再讲一次'],[19,21,'跨到第 3 页'],
        [22,23,'新增公式'],[33,34,'稍后回到相同内容'],
      ].map(([start,end,original])=>({start,end,original}));
      const lesson='fixture-course';
      const secondPage=[lesson,'1:10',cues.slice(2,4).map(cue=>cue.original)];
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(secondPage)));
      const key=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
      const oldNotes=[
        {id:'old-standard',style:'standard',label:'旧普通整理',state:'complete'},
        {id:'old-review',style:'review',label:'旧复习讲稿',state:'complete'},
      ];
      window.deletedNotes=[];window.stormPosts=[];
      let rejectDelete=true;
      window.ZhiyunLearning={renderMarkdown(_doc,copy,text){copy.textContent=text;}};
      const gateway={
        credential:()=>'test-account',
        prompts:{list:async()=>({prompts:[]})},
        storm:{
          pages:async keys=>({pages:keys.includes(key)?{[key]:oldNotes.slice()}:{}}),
          status:async id=>{
            const record=oldNotes.find(note=>note.id===id);
            return record?{...record,note:{summary:'第 2 页的原整理稿',paragraphs:[{text:'已有内容 '+id,cues:[1]}]}}:{state:'missing'};
          },
          statuses:async ids=>Promise.all(ids.map(id=>gateway.storm.status(id))),
          note:async body=>{
            if(!body.generate)return {state:'missing'};
            stormPosts.push(body);
            return {id:'whole',state:'complete',note:{summary:'整组讲稿',paragraphs:[{text:'整组内容',cues:[1,3]}]}};
          },
          remove:async id=>{
            if(rejectDelete){rejectDelete=false;throw Error('测试网络错误');}
            deletedNotes.push(id);
            oldNotes.splice(oldNotes.findIndex(note=>note.id===id),1);
            return {id,state:'missing'};
          },
        },
      };
      const snapshot={eligible:true,course:lesson,title:'测试课程',slides,signature:'fixture',
        offset:0,pptOffset:0,anchors:[],cues,videoTime:time=>time};
      ZYStormReading.mount({shadow,entry,gateway,read:()=>snapshot,loadSources(){},getTerms:async()=>'',
        async readSlideImage(slide){if(slide===slides.at(-1))throw Error('missing');return slide.url;}}).update();
    });
    await page.locator('#storm-open').click();
    const reader=page.locator('#storm-reader'), rail=reader.getByRole('navigation',{name:'课件页码'});
    await rail.getByRole('button',{name:/第 1–2 页/}).waitFor();
    assert.deepEqual(await rail.getByRole('button').allTextContents(),['1–2','03','04','05']);
    const desktop=page.viewportSize();
    for(const width of [desktop.width,390]){
      await page.setViewportSize({...desktop,width});
      const heights=await rail.getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().height));
      assert.ok(heights[0]>=40&&heights.every(height=>height===heights[0]),'merged and single page buttons have equal height');
    }
    await page.setViewportSize(desktop);
    const notePanel=reader.locator('[data-storm=content]');
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    assert.deepEqual(await notePanel.locator('.storm-line p').allTextContents(),
      ['第一条字幕','跨组内原页','相同内容再讲一次','跨到第 3 页']);
    assert.deepEqual(await notePanel.locator('.storm-boundary').evaluateAll(badges=>badges.map(badge=>!badge.hidden)),
      [false,false,false,true]);
    await reader.getByRole('button',{name:'下一页'}).click();
    await notePanel.getByText('新增公式').waitFor();
    await reader.getByRole('button',{name:'上一页'}).click();
    await reader.getByRole('button',{name:'AI 整理稿',exact:true}).click();
    await organizeCurrentPage(reader);
    await notePanel.getByText('整组内容').waitFor();
    assert.deepEqual(await page.evaluate(()=>stormPosts.map(({page,cues})=>[page,cues])),
      [['0:0-1:10',['第一条字幕','跨组内原页','相同内容再讲一次','跨到第 3 页']]]);
    await reader.getByRole('combobox',{name:'查看整组或组内原页'}).selectOption('1');
    await notePanel.getByText('已有内容 old-standard').waitFor();
    const versions=reader.locator('[data-storm=versions]');
    await versions.locator('summary').click();
    await versions.getByRole('button',{name:'删除「旧普通整理」'}).click();
    const removal=reader.getByRole('dialog',{name:'删除讲稿'});
    await removal.getByRole('button',{name:'取消',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>deletedNotes),[]);
    if(!await versions.getByRole('button',{name:'删除「旧普通整理」'}).isVisible())await versions.locator('summary').click();
    await versions.getByRole('button',{name:'删除「旧普通整理」'}).click();
    await removal.getByRole('button',{name:'删除讲稿',exact:true}).click();
    await removal.getByText('测试网络错误').waitFor();
    await removal.getByRole('button',{name:'删除讲稿',exact:true}).click();
    await notePanel.getByText('已有内容 old-review').waitFor();
    assert.deepEqual(await page.evaluate(()=>deletedNotes),['old-standard']);
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    await page.locator('#storm-open').click();
    await reader.getByRole('combobox',{name:'查看整组或组内原页'}).selectOption('1');
    await notePanel.getByText('已有内容 old-review').waitFor();
    assert.equal(await versions.getByRole('button',{name:'删除「旧普通整理」',includeHidden:true}).count(),0);
  }finally{await browser.close();}
}

async function readerNotePrefetch(){
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const page=await browser.newPage();
    await page.route('https://fixture-reader.test/**',route=>new URL(route.request().url()).searchParams.has('ppt')
      ?route.fulfill({contentType:'image/png',body:picture})
      :route.fulfill({contentType:'text/html',body:'<header></header><div id="reader-host"></div>'}));
    await page.goto('https://fixture-reader.test/');
    await page.addScriptTag({path:'ppt-viewport.js'});
    await page.addScriptTag({path:'storm-reading.js'});
    await page.evaluate(async()=>{
      const shadow=document.querySelector('#reader-host').attachShadow({mode:'open'});
      const css=document.createElement('style');
      css.textContent='[hidden]{display:none!important}';
      shadow.append(css);
      const entry=document.createElement('button');
      entry.id='storm-open';entry.textContent='暴风吸入';
      const slides=[0,10,20].map(time=>({time,url:location.href+'?ppt='+time}));
      const cues=slides.map(({time},index)=>({start:time+.5,end:time+1,original:'原字幕 '+(index+1)}));
      const lesson='fixture-course';
      const saved={};
      for(let index=0;index<2;index++){
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([
          lesson,index+':'+slides[index].time,[cues[index].original],
        ])));
        const key=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
        saved[key]=[
          {id:'saved-'+(index+1),style:'historical-review',label:'已保存的复习稿',state:'complete'},
          {id:'revised-'+(index+1),style:'revised-review',label:'已保存的复习稿 · 分段版',state:'complete'},
        ];
        if(index===0)saved[key].push({id:'running-review',style:'new-review',label:'新版复习稿',state:'running'});
      }
      window.ZhiyunLearning={renderMarkdown(_doc,copy,text){copy.textContent=text;}};
      window.noteRequests=[];window.statusRequests=[];
      const gateway={
        credential:()=>'test-account',
        prompts:{list:async()=>({prompts:[]})},
        storm:{
          pages:async()=>({pages:saved}),
          status(id,options){
            statusRequests.push({ids:[id],...options});
            if(id==='running-review')return Promise.resolve({id,state:'running'});
            const state={id,state:'complete',note:{
              summary:'讲稿 '+id,paragraphs:[{text:'已有整理内容 '+id,cues:[1]}],
            }};
            if(id.startsWith('revised-'))return Promise.resolve(state);
            return new Promise(resolve=>{
              const finish=()=>resolve(state);
              if(id==='saved-1')window.resolveInitialNote=finish;
              else window.resolvePrefetch=finish;
            });
          },
          note:async body=>{noteRequests.push(body);return {state:'missing'};},
        },
      };
      const snapshot={eligible:true,course:lesson,title:'测试课程',slides,signature:'fixture',
        offset:0,pptOffset:0,anchors:[],cues,videoTime:time=>time};
      ZYStormReading.mount({shadow,entry,gateway,read:()=>snapshot,loadSources(){},getTerms:async()=>''}).update();
    });
    await page.locator('#storm-open').click();
    const reader=page.locator('#storm-reader');
    assert.equal(await reader.getByRole('button',{name:'AI 整理稿',exact:true}).getAttribute('aria-pressed'),'true');
    await page.waitForFunction(()=>typeof resolveInitialNote==='function'&&typeof resolvePrefetch==='function');
    assert.equal(await reader.locator('.storm-content').textContent(),'');
    await reader.getByRole('button',{name:'下一页'}).click();
    await page.evaluate(()=>{resolveInitialNote();resolvePrefetch();});
    await reader.getByText('已有整理内容 saved-2',{exact:true}).waitFor();
    await reader.locator('[data-storm=ppt]').hover();
    await page.mouse.wheel(0,-100);
    await reader.getByText('已有整理内容 saved-1',{exact:true}).waitFor();
    await reader.getByRole('button',{name:/第 3 页/}).click();
    await reader.locator('.storm-content').getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    assert.equal(await reader.locator('.storm-content .storm-line').count(),0);
    await reader.locator('.storm-head').getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    await reader.getByRole('button',{name:'上一页'}).click();
    await reader.getByText('已有整理内容 saved-2',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'下一页'}).click();
    await reader.locator('.storm-content').getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>statusRequests),[
      {ids:['saved-1'],refreshUsage:true},{ids:['saved-2'],refreshUsage:false},
    ]);
    assert.deepEqual(await page.evaluate(()=>noteRequests.map(body=>[body.page,body.generate])),[['2:20',false]]);

    const pager=reader.locator('[data-storm=page]');
    const versions=reader.locator('[data-storm=versions]');
    async function chooseVersion(name){
      await versions.locator('summary').click();
      await versions.getByRole('button',{name,exact:true}).click();
    }
    await reader.getByRole('navigation',{name:'课件页码'}).getByRole('button',{name:/第 1 页/}).click();
    await chooseVersion('已保存的复习稿 · 分段版 已完成');
    await reader.getByText('已有整理内容 revised-1',{exact:true}).waitFor();
    await reader.locator('[data-storm=ppt]').hover();
    await page.mouse.wheel(0,100);
    await reader.getByText('已有整理内容 revised-2',{exact:true}).waitFor();
    await chooseVersion('已保存的复习稿 已完成');
    await reader.getByText('已有整理内容 saved-2',{exact:true}).waitFor();
    const zoom=reader.getByRole('slider',{name:'PPT 缩放'});
    await reader.getByAltText('PPT 第 2 页',{exact:true}).waitFor();
    await zoom.press('ArrowUp');
    assert.equal(await zoom.inputValue(),'110');
    assert.equal(await pager.textContent(),'2 / 3');
    await reader.getByRole('button',{name:'适应整页',exact:true}).click();
    await page.keyboard.press('ArrowUp');
    assert.equal(await pager.textContent(),'1 / 3');
    await reader.getByText('已有整理内容 revised-1',{exact:true}).waitFor();
    await page.keyboard.press('ArrowUp');
    assert.equal(await pager.textContent(),'1 / 3');
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await page.keyboard.press('ArrowDown');
    await reader.getByText('原字幕 2',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'AI 整理稿',exact:true}).click();
    await reader.getByText('已有整理内容 saved-2',{exact:true}).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    assert.equal(await pager.textContent(),'3 / 3');
    await reader.locator('.storm-content').getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    await reader.getByRole('button',{name:'上一页'}).click();
    await reader.getByText('已有整理内容 saved-2',{exact:true}).waitFor();
    await page.keyboard.press('ArrowUp');
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    await page.locator('#storm-open').click();
    await reader.getByText('已有整理内容 revised-1',{exact:true}).waitFor();
    const pages=reader.getByRole('navigation',{name:'课件页码'}).getByRole('button');
    assert.deepEqual(await pages.evaluateAll(items=>items.map(item=>item.dataset.state)),['complete','complete','']);
    await chooseVersion('新版复习稿 整理中');
    assert.deepEqual(await pages.evaluateAll(items=>items.map(item=>item.dataset.state)),['running','','']);
    await chooseVersion('已保存的复习稿 · 分段版 已完成');
    assert.deepEqual(await pages.evaluateAll(items=>items.map(item=>item.dataset.state)),['complete','complete','']);
    assert.ok(await page.evaluate(()=>noteRequests.every(body=>body.generate===false)));
  }finally{await browser.close();}
}

async function reading() {
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await serve(context);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(10000);
    const secondSlide='https://interactivemeta.cmc.zju.edu.cn/fixture-ppt-other.png';
    await context.route(secondSlide,route=>route.fulfill({body:redPicture,contentType:'image/png'}));
    await page.goto(replay);
    await page.addScriptTag({path:'classroom-sites.js'});
    await page.addScriptTag({path:'ppt-ocr.js'});
    const fixtureCourse=JSON.stringify(hzcu?['course','original','21','hzcu']:['course','original','school']);
    await page.evaluate(async ({app,legacySummary,secondSlide,redBytes,course})=>{
      document.querySelectorAll('#pane-ppt img')[1].src=secondSlide;
      const ref=ZYPptOCR.reference({url:secondSlide},course);
      const owner=JSON.stringify([app,'id:42']);
      await ZYPptOCR.localStore().put(JSON.stringify([owner,course,'source',ref.key]),{text:'课件识别术语：梯度下降'});
      const settings={'gateway-account-v1':{url:app,token:'fixture'},'gateway-guide-no-remind-v2':true,'cache-auto':false};
      window.GM_getValue=(key,fallback)=>settings[key]??fallback;
      window.GM_setValue=(key,value)=>settings[key]=value;
      window.GM_deleteValue=key=>delete settings[key];
      window.GM_registerMenuCommand=()=>{};
      settings['translation-glossary:'+course]='step size = 更新步长';
      window.stormCalls=[];window.questionBodies=[];window.translationBodies=[];window.paid=0;
      window.holdGroup=true;
      const note={summary:legacySummary,paragraphs:[
        {text:'- **学习率**决定更新步长。\n- 步长太大可能跳过最优点。',cues:[1]},
        {text:'学习率越大，每次沿着梯度方向更新参数的幅度就越大。步长过大时，参数可能反复跨过低点，造成损失振荡，光看更新次数无法判断是否收敛。步长太小时，即使梯度方向正确，也需要较多迭代才能接近低点。因此实践中需要同时观察训练和验证误差，结合当前任务和数据调整学习率。',cues:[1]},
        {text:'两种情况：一是核对实验条件；二是比较各次结果。',cues:[1]},
        {text:'**比较误差：** 拆开两种情况。\n\n1. 核对预测值。\n2. 对照实际值。\n\n$$x^2$$',cues:[1]},
      ]};
      const prompt={scope:'personal',id:'review',revision:1,label:'复习稿',prompt:'按复习顺序梳理。'};
      const longPrompt={scope:'official',id:'long',revision:2,label:'短剧模式 · 从课程原理到最终案例逐步展开的课堂复习版本',prompt:'将课件要点写成两名同学的短剧对话。'};
      const historyPresets=[
        {id:'history-143',label:'原话讲稿（143）',revision:1},
        {id:'history-149',label:'重点讲稿（149）',revision:1},
      ];
      const saved=new Map();
      async function hash(value){
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
        return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
      }
      async function submit(input,grouped=false){
        const page=await hash([input.lesson,input.page,input.cues]);
        const preset=[prompt,longPrompt].find(item=>item.id===input.preset?.id);
        const format=input.format==='reading-v4'?input.format:null;
        const style=preset?await hash([preset.scope,preset.id,preset.revision,preset.label,preset.prompt,...(format?[format]:[])]):'standard';
        const id=page+':'+style;
        if(input.generate&&(!saved.has(id)||saved.get(id).state==='failed')){
          saved.set(id,{id,page,style,state:'running',grouped,fail:grouped&&input.page==='1:8',
            label:preset?preset.label+' · v'+preset.revision+(format?' · 分段版':''):'AI 整理稿',
            note:preset?.id==='long'?{summary:'短剧讲稿 '+input.page,paragraphs:[{
              text:'**同学甲：** 学习率是什么？\n**同学乙：** 它决定参数更新的步长。',cues:[1],
            }]}:input.preset?{...note,summary:'复习讲稿 '+input.page,paragraphs:[...note.paragraphs,{
              text:'姐妹，先说重点。第一个是市场因素。第二个是规模因素。\n第三个是价值因素。',
              cues:[1],
            }]}:note});
        }
        return saved.get(id)||{state:'missing'};
      }
      window.GM_xmlhttpRequest=options=>{
        queueMicrotask(async()=>{
          const pathname=new URL(options.url).pathname.replace(/^\/gateway(?=\/)/,'');
          if(options.url===secondSlide){
            options.onload({status:200,response:new Blob([new Uint8Array(redBytes)],{type:'image/png'})});
            return;
          }
          let data={};
          if(pathname==='/v1/me')data={id:42,permissions:{learning:true,translation:true},usage:{requests:window.paid,request_limit:4},capabilities:{storm_reading:true,storm_reading_styles:true,storm_grouped_notes:true,storm_note_format:'reading-v3',storm_note_format_latest:'reading-v4',storm_historical_presets:historyPresets}};
          if(pathname==='/v1/prompts')data={prompts:[prompt,longPrompt]};
          if(pathname==='/v1/ark/responses'){
            window.translationBodies.push(JSON.parse(options.data));
            data={output:[{type:'message',content:[{type:'output_text',text:'This is the transcript for the first slide.'}]}]};
          }
          if(pathname==='/v1/learning/jobs/create'){
            window.questionBodies.push(JSON.parse(options.data));
            data={id:'question-'+window.questionBodies.length};
          }
          if(pathname==='/v1/learning/jobs/poll'){
            if(window.holdQuestionReply)await new Promise(resolve=>{
              window.releaseQuestionReply=()=>{
                window.holdQuestionReply=false;
                delete window.releaseQuestionReply;
                resolve();
              };
            });
            const text='这是当前页的问答回复。';
            data={state:'complete',text,response:{output:[{type:'message',content:[{type:'output_text',text}]}]}};
          }
          if(pathname==='/v1/storm/notes'){
            const input=JSON.parse(options.data);window.stormCalls.push(input);
            data=input.pages?{results:await Promise.all(input.pages.map(page=>submit({
              ...page,lesson:input.lesson,preset:input.preset,format:input.format,generate:true,
            },true)))}:await submit(input);
          }
          if(pathname==='/v1/storm/status'){
            const {id,ids}=JSON.parse(options.data);
            function result(key){
              const item=saved.get(key);
              if(item?.state==='running'&&(!item.grouped||!window.holdGroup)){
                item.state=item.fail?'failed':'complete';
                if(item.fail){item.error='模型没有返回这一页的稿件，可以重试。';delete item.note;}
                else window.paid++;
              }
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
    },{app,legacySummary,secondSlide,redBytes:[...redPicture],course:fixtureCourse});
    await page.addScriptTag({content:fs.readFileSync('zhiyun-subtitles.user.js','utf8')
      .replace(/const DEFAULT_ORIGIN=[^;]+;/,'const DEFAULT_ORIGIN="";')});
    const ui=page.locator('#zy-subtitle-host');
    const reader=ui.locator('#storm-reader');
    const courseTitle='机器学习与数据分析专题：从课堂中的基本概念到模型评估、部署和研究案例';
    await page.evaluate(title=>{document.title=title;},courseTitle);
    try{await openReading(page);}
    catch(error){
      console.error(errors,await page.evaluate(()=>({url:location.href,
        video:document.querySelector('video')?.getBoundingClientRect().toJSON(),duration:document.querySelector('video')?.duration})));
      throw error;
    }
    const intro=reader.locator('[data-storm=course-intro]');
    await intro.getByText('可先整理已匹配原字幕的 2 页。',{exact:true}).waitFor();
    assert.equal(await reader.getByRole('button',{name:'AI 整理稿',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>window.paid),0);
    const header=reader.locator('.storm-head');
    const batchAction=header.getByRole('button',{name:'批量 AI 整理',exact:true});
    const returnAction=header.getByRole('button',{name:'返回普通回放'});
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:820});
      const [headBox,batchBox,returnBox]=await Promise.all([header,batchAction,returnAction].map(locator=>locator.boundingBox()));
      assert.ok(batchBox.x>=headBox.x&&batchBox.x+batchBox.width<returnBox.x);
      assert.equal(batchBox.y,returnBox.y);
      assert.ok(returnBox.x+returnBox.width<=headBox.x+headBox.width);
    }
    assert.equal(await reader.getByRole('button',{name:'批量 AI 整理',exact:true}).count(),2);
    await page.setViewportSize({width:390,height:820});
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    const course=header.locator('[data-storm=course]');
    const grid=reader.locator('.storm-grid');
    const ppt=reader.locator('[data-storm=ppt]');
    const notes=reader.locator('#storm-notes'),splitter=reader.getByRole('separator',{name:'调整讲稿栏宽度'});
    const index=reader.getByRole('navigation',{name:'课件页码'});
    for(const [width,height,minNotes,maxNotes,minPpt] of [
      [1920,1080,520,540,1200],
      [2560,1440,700,720,1600],
      [3840,2160,710,720,2800],
    ]){
      await page.setViewportSize({width,height});
      const [headBox,gridBox,pptBox,notesBox,indexBox]=await Promise.all(
        [header,grid,ppt,notes,index].map(locator=>locator.boundingBox()));
      assert.ok(headBox.x<=40&&Math.abs(width-headBox.x-headBox.width-headBox.x)<1);
      assert.equal(headBox.x,gridBox.x);
      assert.equal(headBox.width,gridBox.width);
      assert.ok(headBox.height<=45);
      assert.ok(indexBox.width>=76&&indexBox.width<=88);
      assert.ok(pptBox.width>=minPpt);
      assert.ok(notesBox.width>=minNotes&&notesBox.width<=maxNotes);
      assert.ok(indexBox.x+indexBox.width<pptBox.x&&pptBox.x+pptBox.width<notesBox.x);
      assert.equal(notesBox.x+notesBox.width,gridBox.x+gridBox.width);
      if(width===2560&&process.env.STORM_LAYOUT_PREVIEW)await page.screenshot({path:process.env.STORM_LAYOUT_PREVIEW});
    }
    await page.setViewportSize({width:1920,height:1080});
    assert.equal(await course.getAttribute('title'),courseTitle);
    const desktopGrid=await grid.boundingBox();
    const desktopLauncher=await reader.locator('#storm-launcher').boundingBox();
    assert.ok(Math.abs(desktopLauncher.x+desktopLauncher.width-(desktopGrid.x+desktopGrid.width-12))<1);
    const stormHistory=reader.getByRole('button',{name:'历史对话',exact:true});
    const dragFromHistory=async(dx,dy)=>{
      const box=await stormHistory.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
      await page.mouse.move(x,y);await page.mouse.down();
      await page.mouse.move(x+dx,y+dy,{steps:8});await page.mouse.up();
      return reader.locator('#storm-launcher').boundingBox();
    };
    const movedLauncher=await dragFromHistory(-60,-45);
    assert.deepEqual([movedLauncher.x,movedLauncher.y],[desktopLauncher.x-60,desktopLauncher.y-45]);
    assert.equal(await ui.locator('#ai-questions').isVisible(),false);
    assert.deepEqual(await page.evaluate(()=>GM_getValue('storm-launcher-position-v1')),
      {x:movedLauncher.x,y:movedLauncher.y});
    await stormHistory.click();
    await ui.locator('#ai-questions').waitFor();
    await ui.locator('#ai-questions-close').click();
    assert.deepEqual(await reader.locator('#storm-launcher').boundingBox(),movedLauncher);
    await dragFromHistory(60,45);
    await page.setViewportSize({width:1440,height:900});
    const currentPage=reader.locator('[data-storm=index] [aria-current=page]');
    assert.equal(await currentPage.textContent(),'01');
    const defaultNotes=await notes.boundingBox();
    assert.ok(Math.abs(defaultNotes.width-392)<2);
    const divider=await splitter.boundingBox();
    const dividerX=divider.x+divider.width/2,dividerY=divider.y+divider.height/2;
    await page.mouse.move(dividerX,dividerY);
    await page.mouse.down();
    await page.mouse.move(dividerX+52,dividerY,{steps:6});
    await page.mouse.up();
    assert.ok(Math.abs((await notes.boundingBox()).width-340)<2);
    await splitter.press('ArrowLeft');
    assert.equal(await splitter.getAttribute('aria-valuenow'),'364');
    await page.setViewportSize({width:2560,height:1440});
    assert.equal((await notes.boundingBox()).width,364);
    await page.setViewportSize({width:1440,height:900});
    const zoom=reader.getByRole('slider',{name:'PPT 缩放'});
    const remember=reader.getByRole('checkbox',{name:'本课沿用'});
    const image=ppt.locator('img');
    await image.evaluate(el=>el.decode());
    const unzoomed=await image.boundingBox();
    const pptBounds=await ppt.boundingBox();
    const captureX=Math.floor(pptBounds.x+pptBounds.width/2);
    const captureY=Math.floor(pptBounds.y+pptBounds.height/2);
    const outline=ui.locator('#ai-crop-selection'),capturePreview=ui.locator('#ai-crop-preview');
    for(const drag of [false,true]){
      await page.mouse.move(captureX,captureY);
      await page.mouse.down({button:'middle'});
      assert.deepEqual(await outline.boundingBox(),pptBounds,'middle down outlines the whole visible slide');
      const selectionOnTop=()=>outline.evaluate((el,{x,y})=>
        el.getRootNode().elementFromPoint(x,y)===el.parentElement,{x:captureX,y:captureY});
      assert.ok(await selectionOnTop(),'the reader must not cover the outline');
      await page.mouse.move(captureX+1,captureY+1);
      assert.deepEqual(await outline.boundingBox(),pptBounds,'small pointer jitter keeps the slide selected');
      const expected=drag?{x:captureX-80,y:captureY-60,width:80,height:60}:pptBounds;
      if(drag)await page.mouse.move(expected.x,expected.y,{steps:5});
      assert.deepEqual(await outline.boundingBox(),expected);
      assert.ok(await selectionOnTop());
      assert.equal(await capturePreview.count(),0);
      await page.mouse.up({button:'middle'});
      await capturePreview.waitFor();
      assert.deepEqual(await capturePreview.boundingBox(),expected,'preview matches the last visible outline');
      await ui.locator('#ai-crop-cancel').click();
    }
    await zoom.press('End');
    assert.equal(await zoom.inputValue(),'300');
    assert.ok((await image.boundingBox()).width>2.9*unzoomed.width);
    assert.equal(await ppt.evaluate(el=>getComputedStyle(el).overflow),'hidden');
    const visibleBox=await ppt.boundingBox(), pointX=visibleBox.x+visibleBox.width/2,pointY=visibleBox.y+visibleBox.height/2;
    await page.mouse.move(pointX,pointY);
    await page.mouse.down();
    await page.mouse.move(pointX+58,pointY-41,{steps:5});
    await page.mouse.up();
    assert.match(await image.evaluate(el=>el.style.transform),/translate\(58px, -41px\)/);
    assert.deepEqual(await ppt.boundingBox(),visibleBox);
    await ppt.hover();
    await page.mouse.wheel(0,100);
    await reader.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    assert.equal(await currentPage.textContent(),'02');
    assert.equal(await zoom.inputValue(),'100');
    await image.evaluate(el=>el.decode());
    await reader.getByRole('button',{name:'放大 PPT',exact:true}).click();
    await remember.check();
    await reader.getByRole('button',{name:'上一页',exact:true}).click();
    assert.equal(await zoom.inputValue(),'110');
    await reader.getByRole('button',{name:'适应整页',exact:true}).click();
    assert.equal(await zoom.inputValue(),'100');
    await remember.uncheck();
    await reader.getByRole('button',{name:'下一页',exact:true}).click();
    assert.equal(await zoom.inputValue(),'100');
    const unassigned=reader.getByText('全课未分配到 PPT 的原字幕（1）',{exact:true});
    await unassigned.click();
    await reader.getByText('片头原字幕。',{exact:true}).waitFor();
    await unassigned.click();
    const launcher=reader.locator('#storm-launcher');
    assert.deepEqual(await launcher.locator('button').allTextContents(),['','','']);
    assert.ok((await launcher.boundingBox()).width<=115);
    assert.equal(await reader.locator('.storm-head').getByRole('button',{name:/AI 对话|翻译设置/}).count(),0);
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
    try{await organizeCurrentPage(reader);}
    catch(error){console.error(errors,await reader.locator('[data-storm=status]').textContent());throw error;}
    const topic=reader.locator('.storm-topic');
    const topicHeader=topic.locator('..');
    await topicHeader.getByRole('heading',{name:'学习率与更新步长',exact:true}).waitFor();
    assert.equal(await topicHeader.getByText('本页主题',{exact:true}).count(),0);
    assert.equal(await topicHeader.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(239, 244, 255)');
    const fullSummary=reader.getByText(legacySummary,{exact:true});
    assert.equal(await fullSummary.isHidden(),true);
    await reader.getByText('完整概要',{exact:true}).click();
    await fullSummary.waitFor();
    await reader.getByText('完整概要',{exact:true}).click();
    assert.equal(await reader.locator('.storm-note-copy').first().locator('li').count(),2);
    assert.deepEqual(await reader.locator('.storm-note-copy').nth(2).locator('li').allTextContents(),
      ['一是核对实验条件；','二是比较各次结果。']);
    assert.equal(await reader.locator('.storm-note-copy ul').first().evaluate(list=>getComputedStyle(list).listStyleType),'disc');
    assert.equal(await reader.locator('.storm-note-copy strong').textContent(),'学习率');
    assert.equal(await reader.locator('.storm-note-copy').nth(1).locator('p').count(),2);
    const structured=reader.locator('.storm-note-copy').nth(3);
    await structured.getByRole('heading',{name:'比较误差'}).waitFor();
    assert.equal(await structured.locator('ol li').count(),2);
    assert.equal(await structured.locator('.ai-math-block').count(),1);
    assert.equal(await structured.locator('.ai-math-block + .storm-note-actions').count(),1);
    await reader.getByText('整理依据 · 本页原字幕与可用的 PPT 识别文字',{exact:true}).waitFor();
    const quote=reader.getByRole('button',{name:'核对第 1 段原字幕（1 句）'});
    const refs=reader.locator('#storm-refs-1');
    assert.equal(await refs.isHidden(),true);
    const listTail=reader.locator('.storm-note-copy').first().locator('li').last();
    assert.equal(await listTail.getByRole('button',{name:'核对第 1 段原字幕（1 句）'}).count(),1);
    assert.equal(await listTail.getByRole('button',{name:'问讲稿第 1 段'}).count(),1);
    const actionsAlignAtLineEnd=locator=>locator.evaluate(paragraph=>{
      const slot=paragraph.querySelector('.storm-note-action-slot');
      const range=document.createRange();
      range.selectNodeContents(slot.previousSibling);
      const textEnd=Array.from(range.getClientRects()).at(-1);
      const buttons=slot.firstElementChild.getBoundingClientRect();
      const right=paragraph.getBoundingClientRect().right;
      return Math.abs(buttons.right-right)<1&&buttons.left>=textEnd.right&&
        buttons.top<textEnd.bottom&&buttons.bottom>textEnd.top;
    });
    assert.ok(await actionsAlignAtLineEnd(listTail),'list actions align at the far right of the final item');
    assert.ok(await actionsAlignAtLineEnd(reader.locator('.storm-note-copy').nth(1).locator('p').last()),
      'a full final line wraps some text with its right-aligned buttons');
    await quote.press('Enter');
    await refs.getByText('第二张课件讨论学习率。',{exact:true}).waitFor();
    assert.equal(await quote.getAttribute('aria-expanded'),'true');
    assert.equal(await refs.locator('time').textContent(),'00:09');
    if(process.env.STORM_NOTE_PREVIEW)await reader.locator('.storm-text').screenshot({path:process.env.STORM_NOTE_PREVIEW});
    await quote.press('Enter');
    assert.equal(await refs.isHidden(),true);
    assert.equal(await reader.getByRole('button',{name:/回看本页视频|收起视频/}).count(),0);
    assert.equal(await reader.getByRole('button',{name:'重读资料'}).count(),0);
    assert.equal(await reader.getByRole('link',{name:'观看老师的视频（新标签页）'}).count(),0);
    await reader.getByAltText('PPT 第 2 页').waitFor();
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByRole('button',{name:'AI 整理稿'}).click();
    await reader.getByText('学习率与更新步长',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.paid),1);
    assert.deepEqual(await page.evaluate(()=>stormCalls.find(call=>call.generate).cues),['第二张课件讨论学习率。']);
    await batchAction.click();
    const batch=reader.locator('[data-storm=batch-dialog]');
    await batch.getByRole('option',{name:'复习稿 · v1 · 分段版'}).waitFor({state:'attached'});
    const batchMethod=batch.getByRole('combobox',{name:'提示词'});
    await batchMethod.selectOption({label:'原话讲稿（143）'});
    assert.equal(await batchMethod.inputValue(),'history-143');
    await batchMethod.selectOption({label:'重点讲稿（149）'});
    assert.equal(await batchMethod.inputValue(),'history-149');
    await batchMethod.selectOption(await batchMethod.locator('option').filter({hasText:'从课程原理'}).getAttribute('value'));
    const desktop=page.viewportSize();
    for(const width of [508,390]){
      await page.setViewportSize({width,height:820});
      const [field,caption,box]=await Promise.all([batchMethod,batch.getByText('提示词',{exact:true}),batch].map(node=>node.boundingBox()));
      assert.ok(field.x+field.width<=box.x+box.width);
      if(width===508)assert.ok(Math.abs(field.y+field.height/2-caption.y-caption.height/2)<1);
      else assert.ok(field.x===caption.x&&field.y>=caption.y+caption.height);
    }
    await page.setViewportSize(desktop);
    await batchMethod.selectOption({label:'复习稿 · v1 · 分段版'});
    assert.equal(await batch.getByRole('combobox',{name:'每次发送页数'}).count(),0);
    await batch.getByRole('button',{name:'开始批量整理'}).click();
    await batch.getByRole('button',{name:'收起'}).click();
    const versions=reader.locator('[data-storm=versions]');
    const versionsTitle=versions.locator('summary');
    const chooseVersion=async name=>{
      if(!await versions.evaluate(details=>details.open))await versionsTitle.click();
      await versions.getByRole('button',{name}).click();
    };
    await reader.getByText('整理版本 2',{exact:true}).waitFor();
    assert.equal(await header.locator('[data-storm=batch]').evaluate(button=>button===button.getRootNode().activeElement),true);
    const rail=reader.getByRole('navigation',{name:'课件页码'});
    const firstPage=rail.getByRole('button',{name:/第 1 页/}),secondPage=rail.getByRole('button',{name:/第 2 页/});
    await chooseVersion(/AI 整理稿.*已完成/);
    assert.equal(await firstPage.getAttribute('data-state'),'');
    assert.equal(await secondPage.getAttribute('data-state'),'complete');
    await chooseVersion(/复习稿 · v1 · 分段版.*(排队中|整理中)/);
    await reader.locator('[data-storm=status]').filter({hasText:/复习稿 · v1 · 分段版 · (排队中|整理中)/}).waitFor();
    assert.match(await firstPage.getAttribute('data-state'),/^(queued|running)$/);
    assert.match(await secondPage.getAttribute('data-state'),/^(queued|running)$/);
    await page.evaluate(()=>{window.holdGroup=false;});
    await reader.getByText('复习讲稿 1:8',{exact:true}).waitFor();
    const denseCopy=reader.locator('.storm-note-copy').nth(1);
    const denseParagraphs=await denseCopy.locator(':scope > p').allTextContents();
    assert.ok(denseParagraphs.length>1,'An unbroken custom note needs paragraph breaks for reading');
    assert.match(denseParagraphs.join(''),/学习率越大.*训练和验证误差.*调整学习率。$/);
    const separatedFactors=reader.locator('.storm-note').filter({hasText:/第[一二三]个是/});
    assert.deepEqual(await separatedFactors.locator('.storm-note-copy').allTextContents(),
      ['第一个是市场因素。','第二个是规模因素。','第三个是价值因素。']);
    assert.equal(await separatedFactors.getByRole('button',{name:/原字幕（本组 1 句）/}).count(),3);
    await reader.getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByText('整理版本 2',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'AI 整理稿',exact:true}).click();
    await reader.getByText('复习讲稿 1:8',{exact:true}).waitFor();
    await reader.getByRole('button',{name:'问此页',exact:true}).click();
    const styledAssistant=ui.locator('#ai-learning');
    await styledAssistant.locator('#ai-mode option[value=review]:checked').waitFor({state:'attached'});
    await styledAssistant.getByRole('button',{name:'收起问此页'}).click();
    assert.equal(await page.evaluate(()=>window.paid),3);
    const requests=await page.evaluate(()=>stormCalls.filter(call=>call.generate||call.pages));
    assert.equal(requests.find(call=>call.pages).format,'reading-v4');
    assert.deepEqual(requests.filter(call=>call.pages).map(call=>[call.preset,call.pages.map(page=>page.page)]),
      [[{scope:'personal',id:'review',revision:1},['0:1','1:8']]]);
    assert.deepEqual(requests.filter(call=>call.generate&&call.preset?.id==='review').map(call=>call.page),['1:8']);
    assert.equal(await secondPage.getAttribute('data-state'),'complete');
    assert.match(await secondPage.getAttribute('title'),/复习稿 · v1 · 分段版 · AI 整理已完成/);

    await page.setViewportSize({width:390,height:820});
    const [narrowPpt,narrowNotes]=await Promise.all([ppt.boundingBox(),notes.boundingBox()]);
    assert.equal(narrowPpt.x,narrowNotes.x);
    assert.equal(narrowPpt.width,narrowNotes.width);
    assert.ok(narrowNotes.y>=narrowPpt.y+narrowPpt.height);
    assert.equal(await splitter.isHidden(),true);
    await reader.getByRole('button',{name:'AI 改写',exact:true}).click();
    const rewrite=reader.getByRole('dialog',{name:'AI 改写'});
    await rewrite.getByText(/你可以用特定方法整理此页/).waitFor();
    await rewrite.getByRole('button',{name:'关闭',exact:true}).press('ArrowUp');
    assert.equal(await currentPage.textContent(),'02');
    assert.ok(await rewrite.isVisible());
    const methods=rewrite.getByRole('combobox',{name:'整理方式'});
    await methods.selectOption({label:'原话讲稿（143）'});
    assert.equal(await methods.inputValue(),'history-143');
    await methods.selectOption({label:'重点讲稿（149）'});
    assert.equal(await methods.inputValue(),'history-149');
    const longOption=methods.locator('option').filter({hasText:'从课程原理到最终案例'});
    await methods.selectOption(await longOption.getAttribute('value'));
    const versionBox=await methods.boundingBox();
    const dialogBox=await rewrite.boundingBox();
    assert.ok(versionBox.x>=dialogBox.x&&versionBox.x+versionBox.width<=dialogBox.x+dialogBox.width);
    const fieldLabel=await rewrite.locator('label span').boundingBox();
    assert.equal(fieldLabel.x,versionBox.x);
    assert.ok(fieldLabel.y+fieldLabel.height<=versionBox.y);
    await rewrite.getByRole('button',{name:'整理本页',exact:true}).click();
    await reader.getByText('整理版本 3',{exact:true}).waitFor();
    await reader.getByText('短剧讲稿 1:8',{exact:true}).waitFor();
    const scriptParagraphs=reader.locator('.storm-note-copy > p');
    assert.deepEqual(await scriptParagraphs.allTextContents(),
      ['同学甲： 学习率是什么？','同学乙： 它决定参数更新的步长。']);
    assert.equal(await topicHeader.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(239, 244, 255)');
    assert.equal(await scriptParagraphs.first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.ok(await actionsAlignAtLineEnd(scriptParagraphs.last()),'both buttons sit at the far right of the last line at narrow width');
    assert.equal(await reader.locator('.storm-note').count(),1);
    assert.equal(await reader.locator('.storm-note-copy h3').count(),0);
    assert.equal(await page.evaluate(()=>window.paid),4);
    assert.deepEqual(await page.evaluate(()=>stormCalls.find(call=>call.generate&&call.preset?.id==='long').preset),
      {scope:'official',id:'long',revision:2});
    await reader.getByRole('button',{name:'AI 改写',exact:true}).click();
    await rewrite.getByRole('button',{name:'查看已有稿',exact:true}).click();
    await reader.getByText('短剧讲稿 1:8',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>stormCalls.filter(call=>call.generate&&call.preset?.id==='long').length),1);
    await page.setViewportSize({width:1440,height:900});
    await chooseVersion(/AI 整理稿.*已完成/);
    await reader.getByText('学习率与更新步长',{exact:true}).waitFor();
    const beforeQuestion=await ppt.boundingBox();
    const submittedNotes=await page.evaluate(()=>stormCalls.filter(call=>call.generate||call.pages).length);
    const assistant=ui.locator('#ai-learning');
    const ask=reader.getByRole('button',{name:'问此页',exact:true});
    await ask.click();
    await assistant.getByText('问 PPT 第 2 页',{exact:true}).waitFor();
    await assistant.locator('#ai-page-attachment img').waitFor();
    const preview=await assistant.locator('#ai-page-attachment img').getAttribute('src');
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
    assert.equal(await assistant.locator('#ai-question').inputValue(),'');
    await assistant.locator('#ai-question').press('ArrowDown');
    assert.equal(await currentPage.textContent(),'01');
    await page.evaluate(()=>{window.holdQuestionReply=true;});
    await assistant.locator('#ai-send').click();
    assert.equal(await assistant.locator('#ai-page-attachment').isHidden(),true,'the PPT preview hides when the question is sent');
    await page.waitForFunction(()=>typeof releaseQuestionReply==='function');
    assert.equal(await assistant.locator('#ai-page-attachment').isHidden(),true);
    const sentPageQuestion=assistant.locator('#ai-log .ai-message[data-role=user]');
    assert.match(await sentPageQuestion.textContent(),/请讲解当前这页 PPT。$/);
    assert.equal(await sentPageQuestion.locator('img').getAttribute('src'),preview);
    const capturePoint=await image.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      const y=Math.floor(rect.top+rect.height/2);
      for(const fraction of [.25,.75,.5]){
        const x=Math.floor(rect.left+rect.width*fraction);
        if(el.getRootNode().elementFromPoint(x,y)===el)return {x,y};
      }
      return null;
    });
    assert.ok(capturePoint,'the PPT still has a visible area outside the dialogue');
    await page.mouse.move(capturePoint.x,capturePoint.y);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(capturePoint.x+40,capturePoint.y+35,{steps:5});
    await page.mouse.up({button:'middle'});
    await capturePreview.waitFor();
    assert.equal(await assistant.getAttribute('aria-busy'),'true','starting a screenshot keeps the current question running');
    const screenshotSend=ui.locator('#ai-crop-send');
    assert.equal(await screenshotSend.isDisabled(),true);
    assert.equal(await page.evaluate(()=>stormCalls.filter(call=>call.generate||call.pages).length),submittedNotes);
    assert.equal(await batch.isVisible(),false);
    const question=await page.evaluate(()=>questionBodies[0].input.findLast(turn=>turn.role==='user').content);
    const questionText=question.filter(item=>item.type==='input_text').map(item=>item.text).join('\n');
    assert.match(questionText,/【用户问题】\n请讲解当前这页 PPT。$/);
    assert.match(questionText,/PPT 第 2 页/);
    assert.match(questionText,/第二张课件讨论学习率/);
    assert.doesNotMatch(questionText,/第一张课件的原字幕/);
    const questionImages=question.filter(item=>item.type==='input_image');
    assert.equal(questionImages.length,1);
    assert.equal(questionImages[0].image_url,preview);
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
    await page.evaluate(()=>window.releaseQuestionReply());
    await assistant.getByText('这是当前页的问答回复。',{exact:true}).waitFor();
    assert.equal(await capturePreview.isVisible(),true);
    assert.equal(await screenshotSend.isEnabled(),true);
    await ui.locator('#ai-crop-cancel').click();
    await assistant.locator('#ai-page-attachment').waitFor({state:'hidden'});
    await assistant.locator('#ai-question').fill('再举一个例子');
    await assistant.locator('#ai-question').press('Enter');
    await page.waitForFunction(()=>questionBodies.length===2);
    assert.deepEqual(await page.evaluate(()=>questionBodies[1].input.at(-1).content),[{type:'input_text',text:'再举一个例子'}]);
    await ui.locator('#ai-learning[aria-busy=false]').waitFor();
    await assistant.getByRole('button',{name:'收起问此页'}).click();
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await ask.getAttribute('aria-expanded'),'false');
    await reader.getByRole('button',{name:'原字幕',exact:true}).click();
    await reader.getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    await ui.locator('#direction').selectOption('zh-en',{force:true});
    assert.equal(await page.evaluate(()=>translationBodies.length),0);
    await reader.getByRole('button',{name:'翻译 00:01 的原字幕'}).click();
    await reader.getByText('This is the transcript for the first slide.',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>translationBodies[0].input[0].content[0]),{
      type:'input_text',text:'第一张课件的原字幕。',translation_options:{source_language:'zh',target_language:'en'},
    });
    await ask.click();
    await assistant.getByText('问 PPT 第 1 页',{exact:true}).waitFor();
    await assistant.getByText('这是当前页的问答回复。',{exact:true}).last().waitFor();
    await assistant.getByRole('button',{name:'移除本次 PPT 附图'}).click();
    await assistant.locator('#ai-page-attachment').waitFor({state:'hidden'});
    const statusBeforeEmptySend=await assistant.locator('#ai-status').textContent();
    await assistant.locator('#ai-send').click();
    assert.equal(await assistant.locator('#ai-status').textContent(),statusBeforeEmptySend);
    assert.equal(await page.evaluate(()=>questionBodies.length),2);
    await assistant.getByRole('button',{name:'收起问此页'}).click();
    await launcher.getByRole('button',{name:'AI 对话',exact:true}).click();
    assert.equal(await assistant.getAttribute('aria-label'),'AI 讲解');
    assert.equal(await ask.getAttribute('aria-expanded'),'false');
    await assistant.getByRole('button',{name:'返回问题列表'}).click();
    await ui.locator('#ai-questions').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await ui.locator('#ai-questions').isHidden(),true);
    assert.equal(await reader.isVisible(),true);
    await ask.click();
    await page.setViewportSize({width:390,height:820});
    const narrowHeader=await header.boundingBox();
    const exit=await header.getByRole('button',{name:'返回普通回放'}).boundingBox();
    assert.ok(narrowHeader.height<=45&&exit.x+exit.width<=narrowHeader.x+narrowHeader.width);
    assert.ok(await course.evaluate(name=>name.scrollWidth>name.clientWidth));
    const compact=await assistant.boundingBox();
    assert.ok(compact.x>=0&&compact.x+compact.width<=390&&compact.y+compact.height<=820);
    await assistant.locator('#ai-question').press('Escape');
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await reader.isVisible(),true);
    await page.setViewportSize({width:1440,height:900});
    await reader.getByRole('button',{name:'下一页'}).click();
    await reader.getByRole('button',{name:'AI 整理稿',exact:true}).click();
    await chooseVersion(/复习稿 · v1.*已完成/);
    const askParagraph=reader.getByRole('button',{name:'问讲稿第 1 段'});
    await askParagraph.waitFor();
    await reader.locator('.storm-note-copy').first().locator('li').last().evaluate(line=>{
      const range=document.createRange();
      range.selectNodeContents(line);
      const selection=line.getRootNode().getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.evaluate(()=>{window.holdQuestionReply=true;});
    await askParagraph.click();
    await assistant.getByText('讲稿第 1 段 · 第 2 页',{exact:true}).waitFor();
    await assistant.getByRole('button',{name:'讲解选中文字'}).waitFor();
    assert.equal(await assistant.locator('#ai-page-attachment').isHidden(),true);
    const sentNote=assistant.locator('.ai-message[data-role=user]').last();
    await sentNote.filter({hasText:'步长太大可能跳过最优点。'}).waitFor();
    await page.waitForFunction(()=>questionBodies.length===3);
    const paragraphQuestion=await page.evaluate(()=>questionBodies[2].input.at(-1).content);
    const paragraphText=paragraphQuestion.find(item=>item.type==='input_text').text;
    await sentNote.getByText('我 · 等待 AI 回复',{exact:true}).waitFor();
    await page.waitForFunction(()=>typeof releaseQuestionReply==='function');
    await page.evaluate(()=>window.releaseQuestionReply());
    assert.match(await page.evaluate(()=>questionBodies[2].input[0].content),/按复习顺序梳理/);
    assert.match(paragraphText,/选中文字】\n步长太大可能跳过最优点。/);
    assert.doesNotMatch(paragraphText,/[❞✦]/);
    assert.doesNotMatch(paragraphText,/决定更新步长/);
    assert.match(paragraphText,/本段对应原字幕】[\s\S]*第二张课件讨论学习率/);
    assert.match(paragraphText,/本课程术语表】\nstep size = 更新步长/);
    assert.equal(paragraphQuestion.length,1);
    await sentNote.getByText('我 · AI 已回复',{exact:true}).waitFor();
    const visibleQuote=await sentNote.evaluate(item=>{
      const top=item.getBoundingClientRect().top, log=item.closest('#ai-log').getBoundingClientRect();
      return top>=log.top-1&&top<log.bottom;
    });
    assert.ok(visibleQuote,'the quoted question is in view');
    await assistant.locator('#ai-question').fill('这里的最优点指什么？');
    await assistant.locator('#ai-send').click();
    await page.waitForFunction(()=>questionBodies.length===4);
    const turns=await page.evaluate(()=>questionBodies[3].input);
    assert.deepEqual(turns.at(-1).content,[{type:'input_text',text:'这里的最优点指什么？'}]);
    assert.ok(turns.some(turn=>turn.role==='user'&&typeof turn.content==='string'&&turn.content.includes('步长太大可能跳过最优点。')));
    await ui.locator('#ai-learning[aria-busy=false]').waitFor();
    await assistant.locator('#ai-question').fill('尚未发送的草稿');
    const wholeNote=reader.getByRole('button',{name:'问讲稿第 2 段'});
    const wholeText=await reader.locator('.storm-note-copy').nth(1).textContent();
    await wholeNote.click();
    await page.waitForFunction(()=>questionBodies.length===5);
    const wholeQuestion=await page.evaluate(()=>questionBodies[4].input.at(-1).content);
    assert.equal(wholeQuestion.length,1);
    assert.ok(wholeQuestion[0].text.includes(wholeText.trim()));
    assert.ok((await sentNote.innerText()).includes(wholeText.trim()));
    assert.equal(await assistant.locator('#ai-question').inputValue(),'尚未发送的草稿');
    await ui.locator('#ai-learning[aria-busy=false]').waitFor();
    await assistant.getByRole('button',{name:'收起问此页'}).click();
    assert.equal(await askParagraph.getAttribute('aria-expanded'),'false');
    await stormHistory.click();
    await ui.locator('#ai-questions').waitFor();
    await page.keyboard.press('Escape');
    await launcher.getByRole('button',{name:'AI 对话',exact:true}).click();
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    assert.equal(await reader.isHidden(),true);
    assert.equal(await assistant.isHidden(),true);
    assert.equal(await page.locator('#'+videoId).evaluate(el=>el.style.position),'');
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
    await page.addScriptTag({path:require.resolve('./ppt-viewport.js')});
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
        queueMicrotask(async()=>{
          let data={},responseHeaders='';
          if(path.endsWith('/v1/me'))data={permissions:{speech:true},usage:{request_limit:10}};
          if(path.endsWith('/v1/speech/submit')){
            const started=window.syncSamples.at(-1);
            const segment=segments.find(row=>Math.abs(row.time-started)<20);
            window.syncSubmissions.push(JSON.parse(options.data).audio.format);
            if(window.syncSubmissions.length===1)await new Promise(resolve=>{window.continueRecognition=resolve;});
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
    const syncStatus=reader.locator('[data-storm=sync]');
    await reader.locator('.storm-head').getByText('取音 1/4',{exact:true}).waitFor();
    assert.equal(await reader.locator('.storm-text [data-storm=sync]').count(),0);
    assert.equal(await syncStatus.getAttribute('data-phase'),'running');
    assert.equal(await syncStatus.evaluate(details=>details.open),false);
    await page.waitForFunction(()=>typeof window.continueSyncFixture==='function');
    await page.evaluate(()=>window.continueSyncFixture());
    await reader.getByText('识别 1/4',{exact:true}).waitFor();
    await page.waitForFunction(()=>typeof window.continueRecognition==='function');
    await page.evaluate(()=>window.continueRecognition());
    await reader.getByText('已校准 3/4',{exact:true}).waitFor();
    await reader.locator('[data-storm=sync] summary').click();
    await reader.getByText('课程校准 · 已校准 3 段，1 段待重试',{exact:true}).waitFor();
    await reader.getByText(/第 1–4 页从 .*开始，已分配 4 条原字幕/).waitFor();
    for(const row of ['00:10 · 已应用偏移 +2 秒','20:12 · 已应用偏移 +5 秒','40:09 · 已应用偏移 +4 秒','60:10 · 未找到可靠匹配'])
      await reader.getByText(row,{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>syncSaved().map(row=>row.offset)),[2,5,4]);
    assert.deepEqual(await page.evaluate(()=>syncSubmissions),Array(4).fill('wav'));
    assert.equal(await page.locator('#'+videoId).evaluate(video=>video.currentTime),0);
    await reader.getByRole('button',{name:'返回普通回放'}).click();
    await openReading(page);
    await reader.getByText('已校准 3/4',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>syncSubmissions.length),5,'reopening only retries the unresolved period');
    await page.evaluate(async()=>{
      const player=document.getElementById('mainVideo');
      const source=URL.createObjectURL(await (await fetch('/fixture-media.mp4')).blob());
      const loaded=new Promise(resolve=>player.addEventListener('loadedmetadata',resolve,{once:true}));
      player.src=source;
      await loaded;
      player.currentTime=9;
    });
    await reader.getByText('音轨待检查',{exact:true}).waitFor();
    if(!await reader.locator('[data-storm=sync]').evaluate(details=>details.open))
      await reader.locator('[data-storm=sync] summary').click();
    const playback=reader.getByRole('button',{name:'返回回放并校准当前进度'});
    await playback.click();
    await reader.waitFor({state:'hidden'});
    await page.waitForFunction(()=>window.syncSubmissions.length>5,null,{timeout:38000});
    assert.equal(await page.evaluate(()=>syncSamples.length),5,'the fallback must sample the visible player instead of opening a second video');
    const syncButton=page.locator('#sync-toggle');
    if(await syncButton.getAttribute('aria-busy')==='true')await syncButton.click();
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
    let unlockFirstReplay, firstReplayRequested;
    const firstReplayRequest=new Promise(resolve=>{firstReplayRequested=resolve;});
    const firstReplayGate=new Promise(resolve=>{unlockFirstReplay=resolve;});
    let awaitingFirstReplay=true;
    await serve(context,async url=>{
      if(awaitingFirstReplay&&url.searchParams.has('fixture_long')){
        awaitingFirstReplay=false;
        firstReplayRequested();
        await firstReplayGate;
      }
    });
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
    const next=context.waitForEvent('page',{predicate:page=>page.url().includes('fixture_long=1')});
    await tab.getByRole('button',{name:'暴风吸入'}).first().click();
    await Promise.race([firstReplayRequest,next]);
    await tab.bringToFront();
    const secondPage=context.waitForEvent('page',{predicate:page=>page.url().includes('fixture_second=1'),timeout:5000});
    await tab.getByRole('button',{name:'暴风吸入'}).nth(1).click();
    const second=await secondPage;
    await second.bringToFront();
    await second.waitForURL(/fixture_second=1/);
    await second.locator('#zy-storm-entry-loading').waitFor();
    unlockFirstReplay();
    const opened=await next;
    opened.setDefaultTimeout(12000);
    await opened.locator('#storm-reader').waitFor({timeout:12000});
    const defaultNotes=opened.locator('#storm-reader').getByRole('button',{name:'AI 整理稿',exact:true});
    assert.equal(await defaultNotes.getAttribute('aria-pressed'),'true');
    await opened.locator('#storm-reader .storm-head').getByRole('button',{name:'批量 AI 整理',exact:true}).waitFor();
    await opened.locator('#storm-reader').getByRole('button',{name:'原字幕',exact:true}).click();
    await opened.locator('#storm-reader').getByText('第一张课件的原字幕。',{exact:true}).waitFor();
    if(hzcu)await second.bringToFront();
    await second.evaluate(()=>{
      const template=document.querySelector('#delayed-video');
      template.replaceWith(template.content);
    });
    await second.locator('#storm-reader').waitFor({timeout:12000});
    await second.locator('#zy-storm-entry-loading').waitFor({state:'detached'});
    await second.close();
    await opened.bringToFront();
    const reader=opened.locator('#storm-reader');
    const rail=reader.getByRole('navigation',{name:'课件页码'});
    const currentPage=rail.locator('[aria-current=page]');
    const waitForCenteredPage=(number,horizontal=false)=>opened.waitForFunction(({number,horizontal})=>{
      const rail=document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('[data-storm=index]');
      const current=rail.querySelector('[aria-current=page]');
      if(current?.textContent!==String(number).padStart(2,'0'))return false;
      const viewport=rail.getBoundingClientRect(), button=current.getBoundingClientRect();
      const railCenter=horizontal?viewport.left+rail.clientLeft+rail.clientWidth/2:viewport.top+rail.clientTop+rail.clientHeight/2;
      const pageCenter=horizontal?button.left+button.width/2:button.top+button.height/2;
      return Math.abs(railCenter-pageCenter)<=1;
    },{number,horizontal});
    const waitForEdgePage=(number,horizontal=false)=>opened.waitForFunction(({number,horizontal})=>{
      const rail=document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('[data-storm=index]');
      const current=rail.querySelector('[aria-current=page]');
      if(current?.textContent!==String(number))return false;
      const viewport=rail.getBoundingClientRect(), button=current.getBoundingClientRect();
      const gap=horizontal?viewport.right-button.right:viewport.bottom-button.bottom;
      return gap>=0&&gap<16;
    },{number,horizontal});
    assert.equal(await rail.getByRole('button').count(),36);
    await rail.getByRole('button',{name:'第 1 页',exact:true}).click();
    assert.ok(await currentPage.evaluate(button=>{
      const rail=button.parentElement;
      return rail.scrollTop===0&&button.getBoundingClientRect().top-rail.getBoundingClientRect().top<15;
    }));
    await rail.getByRole('button',{name:'第 18 页',exact:true}).click();
    await waitForCenteredPage(18);
    await opened.keyboard.press('ArrowDown');
    await waitForCenteredPage(19);
    await opened.keyboard.press('ArrowUp');
    await waitForCenteredPage(18);
    await reader.locator('[data-storm=course]').hover();
    await reader.locator('[data-storm=previews]').waitFor({state:'hidden'});
    const slide=reader.locator('[data-storm=ppt]');
    await slide.hover();
    await opened.mouse.wheel(0,100);
    await reader.getByAltText('PPT 第 19 页').waitFor();
    await waitForCenteredPage(19);
    assert.equal(await currentPage.evaluate(button=>getComputedStyle(button).fontWeight),'700');
    await rail.hover();
    await opened.mouse.wheel(0,700);
    await opened.waitForFunction(()=>{
      const rail=document.querySelector('#zy-subtitle-host').shadowRoot.querySelector('[data-storm=index]');
      return rail.querySelector('[aria-current=page]').getBoundingClientRect().bottom<rail.getBoundingClientRect().top;
    });
    await reader.locator('[data-storm=course]').hover();
    await reader.locator('[data-storm=previews]').waitFor({state:'hidden'});
    await reader.getByAltText('PPT 第 19 页').waitFor();
    await slide.hover();
    await opened.mouse.wheel(0,100);
    await reader.getByAltText('PPT 第 20 页').waitFor();
    await waitForCenteredPage(20);
    await reader.getByRole('button',{name:'上一页'}).click();
    await waitForCenteredPage(19);
    await slide.hover();
    await opened.mouse.wheel(0,600);
    await reader.getByAltText('PPT 第 25 页').waitFor();
    await waitForCenteredPage(25);

    const wheelBurst=(distances,deltaMode=0)=>slide.evaluate((element,{distances,deltaMode})=>{
      for(const deltaY of distances)element.dispatchEvent(new WheelEvent('wheel',{deltaY,deltaMode,cancelable:true}));
    },{distances,deltaMode});
    await wheelBurst([-56,24,28,21,27]);
    await waitForCenteredPage(26);
    await wheelBurst([100,100,100]);
    await waitForCenteredPage(29);
    await opened.mouse.wheel(0,-350);
    await reader.getByAltText('PPT 第 26 页').waitFor();
    await waitForCenteredPage(26);
    await wheelBurst([3],1);
    await waitForCenteredPage(27);
    await wheelBurst([1],2);
    await waitForCenteredPage(28);
    await opened.mouse.wheel(0,2400);
    await waitForEdgePage(36);
    await opened.setViewportSize({width:390,height:820});
    await waitForEdgePage(36,true);
    await opened.reload();
    await reader.getByAltText('PPT 第 36 页').waitFor();
    await waitForEdgePage(36,true);
    const newReplay=await context.newPage();
    await newReplay.goto(opened.url());
    await newReplay.locator('header #storm-open').waitFor();
    assert.equal(await newReplay.locator('#storm-reader').isHidden(),true);
    assert.equal(newReplay.url(),opened.url());
    await openReading(newReplay);
    const newReader=newReplay.locator('#storm-reader');
    await newReader.getByAltText('PPT 第 36 页').waitFor();
    await newReader.getByRole('button',{name:'上一页'}).click();
    await newReader.getByRole('button',{name:'返回普通回放'}).click();
    await newReplay.reload();
    await newReplay.locator('header #storm-open').waitFor();
    assert.equal(await newReader.isHidden(),true);
    await openReading(newReplay);
    await newReader.getByAltText('PPT 第 35 页').waitFor();
    await newReplay.close();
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
    await normalTab.locator('header #storm-open').waitFor();
    assert.equal(await normalTab.locator('#settings-layout-panel #storm-open').count(),0);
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
  assert.equal(allowedRequest({url:api+'delete',method:'POST',data:'{}'}).method,'POST');
  assert.throws(()=>allowedRequest({url:api+'other',method:'POST',data:'{}'}),/denied/i);
  const grouped=groupPages([{time:4},{time:14},{time:null}],[
    {start:0,end:1,original:'片头'},{start:3,end:14,original:'跨页'},{start:14,end:16,original:'下一页'},
  ],time=>time+2,1);
  assert.deepEqual(grouped.pages.map(page=>page.cues.map(cue=>[cue.text,cue.boundary])),[[['跨页',true]],[['下一页',false]],[]]);
  assert.equal(grouped.unassigned[0].text,'片头');
  if(process.argv.includes('--extension'))await timetable();
  if(process.argv.includes('--sync'))await automaticSync();
  else{
    await reading();
    if(!process.argv.includes('--extension')){
      await readerState();
      await readerNotePrefetch();
      await readerMergeAndDelete();
    }
  }
  console.log('Storm reading checks passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
