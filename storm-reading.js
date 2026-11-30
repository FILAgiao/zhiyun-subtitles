(function(root){
'use strict';

function groupPages(slides, cues, videoTime, pptOffset){
  const pages = slides.map((slide, index) => ({
    slide, index, start: Number.isFinite(slide.time) ? Math.max(0, slide.time + pptOffset) : null,
    cues: [],
  }));
  const timed = pages.filter(page => page.start !== null).sort((a,b) => a.start-b.start);
  const unassigned = [];
  for(const cue of cues){
    const start = videoTime(cue.start), end = videoTime(cue.end);
    const line = {text:cue.original, start, boundary:false};
    let low=0, high=timed.length;
    while(low<high){
      const middle=(low+high)>>>1;
      if(timed[middle].start<=start)low=middle+1;
      else high=middle;
    }
    const page=timed[low-1], next=timed[low];
    if(!page){unassigned.push(line);continue;}
    line.boundary=!!next && end>next.start;
    page.cues.push(line);
  }
  return {pages,unassigned};
}

function runtime(){
  return globalThis.chrome?.runtime?.id ? globalThis.chrome.runtime : null;
}

async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const syncInterval=20*60;
const sampleLength=12;

function syncTargets(cues,duration){
  const slots=new Map();
  for(const cue of cues){
    if(!Number.isFinite(cue.start)||cue.start<0||cue.start>duration-6||
      (cue.original?.match(/[\p{L}\p{N}]/gu)?.length||0)<6)continue;
    const slot=Math.floor(cue.start/syncInterval);
    if(!slots.has(slot))slots.set(slot,cue.start);
  }
  return slots;
}

async function recordSample({source,crossOrigin,time,seconds=sampleLength,signal}){
  const sampler=document.createElement('video');
  sampler.muted=true;
  sampler.playsInline=true;
  sampler.preload='auto';
  if(crossOrigin)sampler.crossOrigin=crossOrigin;
  const sampling=AbortSignal.any([signal,AbortSignal.timeout(35000)]);
  function waitFor(event,test,action){
    sampling.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const finish=error=>{
        sampler.removeEventListener(event,ready);
        sampler.removeEventListener('error',failed);
        sampling.removeEventListener('abort',aborted);
        error?reject(error):resolve();
      };
      const ready=()=>{if(test())finish();};
      const failed=()=>finish(new Error('回放音轨无法读取'));
      const aborted=()=>finish(sampling.reason);
      sampler.addEventListener(event,ready);
      sampler.addEventListener('error',failed);
      sampling.addEventListener('abort',aborted,{once:true});
      try{Promise.resolve(action()).catch(finish);ready();}catch(error){finish(error);}
    });
  }

  let stream,recorder;
  try{
    await waitFor('loadedmetadata',()=>sampler.readyState>=1,()=>{sampler.src=source;});
    const length=Math.min(seconds,sampler.duration-time-.2);
    if(!Number.isFinite(length)||length<Math.min(6,seconds))throw new Error('采样点剩余音频太短');
    await waitFor('seeked',()=>!sampler.seeking,()=>{sampler.currentTime=time;});
    await waitFor('playing',()=>!sampler.paused&&sampler.readyState>=3,()=>sampler.play());
    sampling.throwIfAborted();
    stream=sampler.captureStream();
    const tracks=stream.getAudioTracks();
    if(!tracks.length)throw new Error('回放没有可读取的音轨');
    recorder=new MediaRecorder(new MediaStream(tracks));
    const chunks=[];
    const recorded=await new Promise((resolve,reject)=>{
      let started,began,timer;
      const cleanup=()=>{
        clearTimeout(timer);
        sampling.removeEventListener('abort',abort);
        sampler.removeEventListener('waiting',interrupted);
        sampler.removeEventListener('seeking',interrupted);
        sampler.removeEventListener('ended',interrupted);
        sampler.removeEventListener('error',interrupted);
      };
      const fail=error=>{cleanup();reject(error);};
      const abort=()=>fail(sampling.reason);
      const interrupted=()=>fail(new Error('取样时视频缓冲或跳转'));
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=()=>fail(new Error('课程音轨采集失败'));
      recorder.onstop=()=>{
        cleanup();
        if(Math.abs((sampler.currentTime-started)-(performance.now()-began)/1000)>.5){
          reject(new Error('取样时间不连续'));return;
        }
        resolve({blob:new Blob(chunks,{type:recorder.mimeType}),started});
      };
      sampling.addEventListener('abort',abort,{once:true});
      sampler.addEventListener('waiting',interrupted);
      sampler.addEventListener('seeking',interrupted);
      sampler.addEventListener('ended',interrupted);
      sampler.addEventListener('error',interrupted);
      try{
        recorder.start();
        started=sampler.currentTime;
        began=performance.now();
        timer=setTimeout(()=>recorder.stop(),length*1000);
      }catch(error){fail(error);}
    });
    sampling.throwIfAborted();
    return recorded;
  }finally{
    if(recorder?.state==='recording')recorder.stop();
    stream?.getTracks().forEach(track=>track.stop());
    sampler.pause();
    sampler.removeAttribute('src');
    sampler.load();
  }
}

const standardStyle={key:'standard',label:'AI 整理稿',option:'普通整理'};

function mountTimetable(){
  const extension=runtime();
  if(!extension || location.hostname!=='classroom.zju.edu.cn' || !/^\/(?:coursepage\/?)?$/.test(location.pathname))return;
  const selector='.personal_course_table .class_opt, .my-course-day-wrapper .day-type-list > div';
  const buttons=new WeakMap();
  const section=document.createElement('style');
  section.textContent='.zy-storm-timetable{display:inline-block;margin:3px 0 0 3px;padding:2px 6px;border:1px solid currentColor;border-radius:5px;background:#fff;color:#284d87;font:inherit;font-size:11px;font-weight:600;line-height:1.4;cursor:pointer;white-space:nowrap}';
  document.head.append(section);
  let timer, pendingClick=null, sourcePath='', releaseTimer;
  function update(){
    if(sourcePath && sourcePath!==location.pathname && /^\/living(?:room|page)\/?$/.test(location.pathname)){
      location.reload();
      return;
    }
    for(const card of document.querySelectorAll(selector)){
      const status=card.querySelector('.course_status,.course-state,.sub-status');
      const canRead=/^(回放|Replay|Playback)$/i.test(status?.textContent.replace(/\s/g,'')||'');
      const old=buttons.get(card);
      if(!canRead){old?.remove();buttons.delete(card);continue;}
      if(old?.isConnected)continue;
      const button=document.createElement('button');
      button.type='button';
      button.className='zy-storm-timetable';
      button.textContent='暴风吸入';
      button.onclick=async event=>{
        event.preventDefault();
        event.stopPropagation();
        if(pendingClick)return;
        const click={};
        pendingClick=click;
        try{
          const response=await extension.sendMessage({type:'zy-storm-entry',action:'arm'});
          if(response?.ok && pendingClick===click && card.isConnected){
            sourcePath=location.pathname;
            clearTimeout(releaseTimer);
            releaseTimer=setTimeout(()=>{sourcePath='';},12000);
            card.click();
          }
        }catch{}
        finally{if(pendingClick===click)pendingClick=null;}
      };
      status.after(button);
      buttons.set(card,button);
    }
  }
  document.addEventListener('click',event=>{
    // A real click on the school's regular replay card supersedes a pending reading intent.
    if(!event.isTrusted || event.target.closest?.('.zy-storm-timetable'))return;
    if(event.target.closest?.(selector)){
      pendingClick=null;
      sourcePath='';
      clearTimeout(releaseTimer);
      void extension.sendMessage({type:'zy-storm-entry',action:'clear'}).catch(()=>{});
    }
  },true);
  new MutationObserver(()=>{
    clearTimeout(timer);
    timer=setTimeout(update,90);
  }).observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
  update();
}

function mount({shadow, entry, read, gateway, sync, getTerms, loadSources, prepareVideo, onClose, getValue, setValue,
  openQuestion, openConversation, closeAssistant, translateCaption, openTranslationSettings}){
  const doc=shadow.ownerDocument;
  const pane=doc.createElement('section');
  pane.id='storm-reader';
  pane.hidden=true;
  pane.setAttribute('role','dialog');
  pane.setAttribute('aria-labelledby','storm-heading');
  pane.innerHTML=`
    <div class="storm-backdrop" data-storm="backdrop"></div>
    <header class="storm-head">
      <div><h2 id="storm-heading">暴风吸入</h2><p data-storm="course"></p></div>
      <div class="storm-actions">
        <button type="button" data-storm="conversation" aria-controls="ai-learning">AI 对话</button>
        <button type="button" data-storm="translation-settings">翻译设置</button>
        <button type="button" class="storm-primary" data-storm="batch">批量 AI 整理</button>
        <button type="button" data-storm="close">返回普通回放</button>
      </div>
    </header>
    <div class="storm-grid">
      <nav aria-label="课件页码" class="storm-index" data-storm="index"></nav>
      <aside aria-label="可见页缩略图" class="storm-previews" data-storm="previews" hidden></aside>
      <section class="storm-visual" aria-label="PPT 原图">
        <figure class="storm-ppt" data-storm="ppt"><img data-storm="image" alt=""><figcaption data-storm="image-empty"></figcaption></figure>
        <div class="storm-video" data-storm="video" hidden></div>
        <div class="storm-pager">
          <button type="button" data-storm="previous">上一页</button><span data-storm="page"></span><button type="button" data-storm="next">下一页</button>
          <button type="button" data-storm="video-close" hidden>收起视频</button>
          <button type="button" data-storm="sources">重读资料</button>
          <button type="button" data-storm="replay">回看本页视频</button>
          <span data-storm="replay-status" role="status"></span>
        </div>
      </section>
      <section class="storm-text">
        <div role="group" aria-label="讲稿版本" class="storm-tabs">
          <button type="button" data-storm="raw" aria-pressed="true">原字幕</button>
          <button type="button" data-storm="ai" aria-pressed="false">AI 整理稿</button>
          <span data-storm="versions"></span>
          <select data-storm="prompt" aria-label="选择本页整理提示词" hidden></select>
          <button type="button" class="storm-ask" data-storm="ask" aria-expanded="false" aria-controls="ai-learning" title="结合本页 PPT 图片和原字幕提问">问此页</button>
        </div>
        <details class="storm-sync" data-storm="sync" hidden>
          <summary><span data-storm="sync-status" role="status"></span></summary>
          <p>每约 20 分钟取一段有字幕的课程音频送语音识别，按各段的时间差调整字幕。</p>
          <ul data-storm="sync-results" aria-label="字幕匹配片段"></ul>
          <button type="button" data-storm="sync-action">重试未匹配片段</button>
        </details>
        <p class="storm-status" role="status" data-storm="status"></p>
        <div class="storm-content" data-storm="content"></div>
      </section>
    </div>
    <dialog class="storm-batch" data-storm="batch-dialog" aria-labelledby="storm-batch-title">
      <h3 id="storm-batch-title">批量 AI 整理</h3>
      <label>提示词 <select data-storm="batch-prompt"></select></label>
      <label>每次发送 <select data-storm="batch-size" aria-label="每次发送页数">
        <option value="1">1 页（默认）</option><option value="2">最多 2 页</option>
        <option value="3">最多 3 页</option><option value="4">最多 4 页</option><option value="5">最多 5 页</option>
      </select></label>
      <p>短字幕可合并发送。内容过长时自动拆分，额度按成功生成的新稿计。</p>
      <p role="status" data-storm="batch-status"></p>
      <div class="storm-actions">
        <button type="button" class="storm-primary" data-storm="batch-start">开始批量整理</button>
        <button type="button" data-storm="batch-stop" hidden>停止剩余页</button>
        <button type="button" data-storm="batch-close">关闭</button>
      </div>
    </dialog>`;
  const style=doc.createElement('style');
  style.textContent=`
    #storm-reader{position:fixed;inset:0;z-index:200;display:grid;grid-template-rows:auto minmax(0,1fr);font:15px/1.55 "Segoe UI","Microsoft YaHei",sans-serif;color:#203248;pointer-events:none}
    #storm-reader *{box-sizing:border-box}
    #storm-reader .storm-backdrop{position:absolute;inset:0;background:#edf2fa;pointer-events:auto}
    #storm-reader .storm-head,#storm-reader .storm-grid{position:relative}
    #storm-reader .storm-head{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:14px 24px;background:#fff;border-bottom:1px solid #d8e2ef;pointer-events:auto}
    #storm-reader h2,#storm-reader h3,#storm-reader p,#storm-reader figure{margin:0}
    #storm-reader h2{font-size:24px;letter-spacing:0}
    #storm-reader .storm-head p{font-size:13px;color:#435873}
    #storm-reader .storm-grid{display:grid;grid-template-columns:84px minmax(0,1.15fr) minmax(290px,1fr);gap:18px;padding:18px;min-height:0}
    #storm-reader .storm-index,#storm-reader .storm-text,#storm-reader .storm-pager,#storm-reader .storm-ppt{background:#fff;border:1px solid #d8e2ef;border-radius:12px;pointer-events:auto}
    #storm-reader button{padding:6px 10px;border-radius:7px;border:1px solid #d1dced;background:#fff;color:#23436e}
    #storm-reader button:hover{background:#ecf2ff}
    #storm-reader button[aria-pressed=true],#storm-reader button[aria-current=page],#storm-reader .storm-primary{color:#fff;background:#2352a9;border-color:#2352a9}
    #storm-reader .storm-actions,#storm-reader .storm-pager,#storm-reader .storm-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    #storm-reader .storm-index{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:8px;overflow:auto}
    #storm-reader .storm-index button{position:relative;flex-shrink:0}
    #storm-reader .storm-index button[aria-current=page]{font-weight:700;box-shadow:inset 3px 0 #a6ceff}
    #storm-reader .storm-index button::after{position:absolute;top:0;right:3px;font-size:11px;font-weight:700}
    #storm-reader .storm-index button[data-state=complete]::after{content:"✓";color:#187747}
    #storm-reader .storm-index button[data-state=running]::after{content:"●";color:#a7580b;animation:storm-pulse 1.4s ease-in-out infinite}
    #storm-reader .storm-index button[data-state=queued]::after{content:"·";color:#546982}
    #storm-reader .storm-index button[data-state=failed]::after{content:"!";color:#b33b32}
    #storm-reader .storm-index button[aria-current=page]::after{color:#fff}
    @keyframes storm-pulse{50%{opacity:.32}}
    @media(prefers-reduced-motion:reduce){#storm-reader .storm-index button::after{animation:none!important}}
    #storm-reader .storm-previews{position:fixed;z-index:3;display:grid;grid-template-columns:repeat(auto-fit,minmax(106px,1fr));gap:8px;width:min(540px,calc(100vw - 24px));max-height:70vh;overflow:auto;padding:10px;background:#fff;border:1px solid #bccde6;border-radius:12px;box-shadow:0 12px 38px #142b4a40;pointer-events:auto}
    #storm-reader .storm-previews button{display:grid;justify-items:start;gap:4px;min-width:0}
    #storm-reader .storm-previews img{width:100%;aspect-ratio:16/9;object-fit:contain;background:#edf2fa}
    #storm-reader .storm-tabs [data-storm=versions]{display:contents}
    #storm-reader .storm-ask{margin-inline-start:auto;font-weight:650}
    #storm-reader .storm-ask[aria-expanded=true]{background:#edf3ff;border-color:#9eb7e3;color:#23436e}
    :host([data-storm-reading]) :is(#ai-learning,#ai-questions){z-index:210}
    :host([data-storm-reading]) #ai-learning{width:420px;max-width:calc(100vw - 28px);height:min(640px,calc(100dvh - 100px));top:auto;right:14px;bottom:14px}
    :host([data-storm-reading]) #ai-learning .ai-head{cursor:grab;touch-action:none}
    :host([data-storm-reading]) #ai-learning .ai-head:active{cursor:grabbing}
    :host([data-storm-reading]) #ai-learning[data-page-question] :is(#ai-add-slide,#ai-context-badge){display:none!important}
    :host([data-storm-reading]) #ai-learning[data-page-question] #ai-log:empty::before{content:none}
    :host([data-storm-reading]) #ai-learning[data-page-question] #ai-log:empty::after{content:'输入问题，或点击上方的「讲解本页 PPT」。'}
    :host([data-storm-reading]) :is(#settings-dialog,#ai-image-viewer,#ai-crop,#ai-capture-session){z-index:230}
    @media(min-width:950px){
      :host([data-storm-reading]) #ai-learning{right:calc(36px + (100vw - 156px) / 2.15);bottom:84px;height:min(640px,calc(100dvh - 166px))}
    }
    @media(max-width:820px){
      :host([data-storm-reading]) #ai-learning{height:min(530px,65dvh)}
    }
    #storm-reader .storm-tabs select,#storm-reader .storm-batch select{max-width:100%;min-width:0}
    #storm-reader .storm-batch{color:#203248;pointer-events:auto;width:min(480px,calc(100vw - 32px));border:1px solid #a8b7cc;border-radius:14px;padding:20px;background:#fff}
    #storm-reader .storm-batch::backdrop{background:#142b4a40}
    #storm-reader .storm-batch p{margin:12px 0}
    #storm-reader .storm-visual,#storm-reader .storm-text{display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0}
    #storm-reader .storm-ppt{flex:1;min-height:0;padding:12px;display:grid;place-items:center;text-align:center;overflow:auto}
    #storm-reader .storm-ppt img{display:block;max-height:100%;max-width:100%;width:100%;height:100%;min-height:0;object-fit:contain}
    #storm-reader .storm-ppt figcaption{color:#435873}
    #storm-reader .storm-video{height:clamp(100px,30vh,280px);flex-shrink:0;pointer-events:none;outline:1px solid #a8b7cc}
    #storm-reader .storm-pager{padding:8px;justify-content:center}
    #storm-reader [data-storm=replay-status]{font-size:12px;color:#405674}
    #storm-reader .storm-text{padding:14px;overflow:hidden}
    #storm-reader .storm-content{flex:1;min-height:0;overflow:auto;padding-right:4px;overflow-wrap:anywhere}
    #storm-reader .storm-content p{font:inherit;color:inherit;white-space:pre-wrap}
    #storm-reader .storm-sync{font-size:13px;line-height:1.45;border:1px solid #d8e2ef;border-radius:8px;padding:7px 10px;color:#344e6d}
    #storm-reader .storm-sync summary{cursor:pointer;font-weight:600}
    #storm-reader .storm-sync p{margin-top:6px}
    #storm-reader .storm-sync ul{margin:5px 0;padding-left:20px;max-height:96px;overflow:auto}
    #storm-reader .storm-status{font-size:13px;color:#405674}
    #storm-reader .storm-line{display:grid;grid-template-columns:max-content 1fr;gap:8px;padding:8px 0;border-bottom:1px solid #edf2f8;align-items:start}
    #storm-reader .storm-line button,#storm-reader .storm-reference{font-size:12px;font-variant-numeric:tabular-nums}
    #storm-reader .storm-line:has(.storm-translate){grid-template-columns:max-content minmax(0,1fr) max-content}
    #storm-reader .storm-line .storm-translate{padding:3px 6px;border-color:transparent;color:#405674;white-space:nowrap}
    #storm-reader .storm-line .storm-translation{margin-top:4px;color:#405674;font-size:13px}
    #storm-reader .storm-reference{display:flex;gap:6px;flex-wrap:wrap;color:#506783;margin-top:7px}
    #storm-reader .storm-summary{background:#eff4ff;color:#193664;border-radius:9px;padding:10px 12px;margin-bottom:8px}
    #storm-reader .storm-summary-line{display:flex;align-items:baseline;gap:10px}
    #storm-reader .storm-summary h3{flex:none;font-size:12px;font-weight:600;color:#405674}
    #storm-reader .storm-summary .storm-topic{font-size:16px;font-weight:700;line-height:1.45}
    #storm-reader .storm-summary details,#storm-reader .storm-note details{margin-top:7px;font-size:13px;color:#405674}
    #storm-reader .storm-summary details p{margin-top:4px}
    #storm-reader .storm-content summary{cursor:pointer}
    #storm-reader .storm-note{padding:11px 0;border-bottom:1px solid #edf2f8}
    #storm-reader .storm-note-copy{line-height:1.7}
    #storm-reader .storm-note-copy > * + *{margin-top:6px}
    #storm-reader .storm-note-copy :is(ul,ol){margin-bottom:0;padding-inline-start:1.4em}
    #storm-reader .storm-note-copy li + li{margin-top:3px}
    #storm-reader .storm-note-copy strong{color:#193664;font-weight:700}
    #storm-reader .storm-note-copy .ai-math-block{overflow-x:auto}
    #storm-reader .storm-note summary::after{content:none}
    #storm-reader .storm-content > button{margin-top:12px}
    #storm-reader .storm-boundary{color:#81501a;font-size:12px;display:block}
    @media(max-width:820px){
      #storm-reader .storm-head{padding:8px 12px}
      #storm-reader .storm-grid{grid-template-columns:1fr;grid-template-rows:auto minmax(100px,1fr) minmax(120px,1fr);gap:8px;padding:8px}
      #storm-reader .storm-index{flex-direction:row}
      #storm-reader .storm-video{height:clamp(95px,23vh,180px)}
    }`;
  shadow.append(style,pane);
  const $=name=>pane.querySelector('[data-storm="'+name+'"]');
  const indexRail=$('index');
  const el=(tag,text,className)=>{
    const node=doc.createElement(tag);
    if(text)node.textContent=text;
    if(className)node.className=className;
    return node;
  };
  const captionTime=time=>{
    const seconds=Math.max(0,Math.floor(time));
    return [Math.floor(seconds/60),seconds%60].map(part=>String(part).padStart(2,'0')).join(':');
  };
  let opened=false, course='', selected=0, mode='raw', data=null, source=null, viewKey='', video=null;
  let placed=null, savedStyle=null, savedControls=false, lastImage='', pendingOpen=false;
  let generation=0, timer=0, stoppedAt=0, account='', nativePlaying=false;
  let activeFocus=null, replayTime=null, playerMissingUntil=0;
  let seekTimer=0, seekEpoch=0, railKey='', previewTimer=0, wheelAt=-Infinity, nextVersionCheck=0;
  let styles=[standardStyle], catalogRequest=null, catalogLoaded=false, versionRequest=null, versionKey='', batch=null, batchMessage='';
  const captionRequests=new Set();
  const sizeSetting='storm-batch-page-limit-v1';
  const savedSize=Number(getValue?.(sizeSetting,1));
  let batchSize=Number.isInteger(savedSize)&&savedSize>=1&&savedSize<=5?savedSize:1, groupedSupported=false;
  const versions=new Map();
  const pageHashes=new Map();
  const syncAction=$('sync-action');
  let syncRun=null, syncScope=null, syncPaused=false, syncOverride=false;
  let plannedCues=null, plannedDuration=0, plannedTargets=new Map();
  const syncResults=new Map();
  $('sync').hidden=!sync;

  function syncStatus(text){
    const status=$('sync-status');
    if(status.textContent!==text)status.textContent=text;
  }
  function setSyncAction(label,hidden=false){
    if(syncAction.textContent!==label)syncAction.textContent=label;
    if(syncAction.hidden!==hidden)syncAction.hidden=hidden;
  }
  function renderSync(){
    $('sync-results').replaceChildren(...[...syncResults.values()].sort((a,b)=>a.time-b.time)
      .map(row=>el('li',captionTime(row.time)+' · '+row.status)));
  }
  function resetSync(){
    syncRun?.abort();
    syncRun=null;syncScope=null;syncPaused=false;syncOverride=false;plannedCues=null;
    syncResults.clear();renderSync();
  }
  function updateSync(snapshot){
    if(!sync)return;
    const {course,video,cues}=snapshot;
    const credential=sync.credential();
    if(syncScope?.course!==course||syncScope.video!==video||syncScope.credential!==credential){
      resetSync();syncScope={course,video,credential};
    }
    if(syncRun||syncPaused)return;
    if(!syncOverride&&!sync.enabled()){syncStatus('字幕同步 · 自动校准已关闭');setSyncAction('本次自动匹配');return;}
    if(!credential){syncStatus('字幕同步 · 登录后自动匹配');setSyncAction('重试未匹配片段',true);return;}
    const media=sync.media(video);
    if(!cues.length||!video?.duration){syncStatus('字幕同步 · 等待回放和带时间的字幕');return;}
    if(!media){syncStatus('字幕同步 · 当前回放音轨暂不可独立读取');return;}
    if(plannedCues!==cues||plannedDuration!==media.duration){
      plannedCues=cues;plannedDuration=media.duration;plannedTargets=syncTargets(cues,media.duration);
    }
    if(!plannedTargets.size){syncStatus('字幕同步 · 暂无可取样的字幕片段');return;}
    const pending=[];
    for(const [slot,time] of plannedTargets){
      if(syncResults.has(slot))continue;
      const saved=snapshot.anchors.find(point=>Math.abs(point.videoTime-point.offset-time)<=45);
      const row={time,status:saved?'复用已保存偏移 '+formatOffset(saved.offset):'等待匹配',matched:!!saved};
      syncResults.set(slot,row);
      if(!saved)pending.push(row);
    }
    if(pending.length||$('sync-results').children.length!==syncResults.size)renderSync();
    if(!pending.length){showSyncSummary();return;}
    const controller=new AbortController();
    syncRun=controller;
    const signal=controller.signal;
    setSyncAction('停止匹配');
    syncStatus('字幕同步 · 正在确认语音服务');
    void (async()=>{
      try{
        const allowed=await sync.prepare();
        signal.throwIfAborted();
        if(!allowed){syncPaused=true;syncStatus('字幕同步 · 当前账号无法使用语音校准');return;}
        for(const row of pending){
          try{
            const report=stage=>{
              row.status=stage;
              syncStatus('字幕同步 · '+captionTime(row.time)+' '+stage);
              renderSync();
            };
            report('正在读取音轨');
            const offset=await sync.sample(media,row.time,signal,report);
            signal.throwIfAborted();
            row.matched=offset!==null;
            row.status=row.matched?'已应用偏移 '+formatOffset(offset):'未找到可靠匹配';
          }catch(error){
            if(signal.aborted)return;
            row.status=error.name==='TimeoutError'?'取样超时':error.message||'匹配失败';
            if(!sync.permitted()){
              syncPaused=true;
              syncStatus('字幕同步 · 语音服务权限已失效');
              return;
            }
          }
          renderSync();
        }
        showSyncSummary();
      }catch(error){
        if(!signal.aborted){syncPaused=true;syncStatus('字幕同步 · '+(error.message||'语音服务连接失败'));}
      }finally{
        if(syncRun===controller){
          syncRun=null;
          if([...syncResults.values()].some(row=>!row.matched))setSyncAction('重试未匹配片段');
          renderSync();
        }
      }
    })();
  }
  function formatOffset(offset){return (offset>=0?'+':'')+Number(offset.toFixed(2))+' 秒';}
  function showSyncSummary(){
    const count=[...syncResults.values()].filter(row=>row.matched).length;
    syncStatus('字幕同步 · 已应用 '+count+' / '+syncResults.size+' 段');
    setSyncAction('重试未匹配片段',count===syncResults.size);
  }
  syncAction.onclick=()=>{
    if(syncRun){
      syncRun.abort();syncRun=null;syncPaused=true;
      for(const row of syncResults.values())if(!row.matched)row.status='已停止';
      syncStatus('字幕同步 · 已停止，保留已应用偏移');
      setSyncAction('重试未匹配片段');
      renderSync();
    }else{
      syncPaused=false;syncOverride=true;
      for(const [slot,row] of syncResults)if(!row.matched)syncResults.delete(slot);
      updateSync(read());
    }
  };
  function stopSeek(){clearInterval(seekTimer);++seekEpoch;}
  function restoreVideo(){
    stopSeek();
    if(!placed)return;
    for(const [key,value,priority] of savedStyle){
      if(value)placed.style.setProperty(key,value,priority);
      else placed.style.removeProperty(key);
    }
    placed.controls=savedControls;
    placed=null; savedStyle=null;
    $('backdrop').style.clipPath='';
    $('video').hidden=true;
    $('video-close').hidden=true;
  }
  function hideVideo(){
    replayTime=null;
    playerMissingUntil=0;
    if(placed && !placed.paused)placed.pause();
    restoreVideo();
    $('replay-status').textContent='';
  }
  function positionVideo(){
    if(!placed?.isConnected)return;
    const rect=$('video').getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const edges=[rect.left,rect.top,rect.right,rect.bottom].map(v=>Math.round(v)+'px');
    const [l,t,r,b]=edges;
    const cut='polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,'+l+' '+t+','+l+' '+b+','+r+' '+b+','+r+' '+t+','+l+' '+t+',0 0)';
    const actual=placed.getBoundingClientRect();
    if(Math.abs(actual.left-rect.left)>1||Math.abs(actual.top-rect.top)>1||Math.abs(actual.width-rect.width)>1||Math.abs(actual.height-rect.height)>1)
      ZYClassroomMedia.placeVideo(placed,rect);
    if($('backdrop').style.clipPath!==cut)$('backdrop').style.clipPath=cut;
  }
  function showVideo(time,current=read().video){
    const hint=$('replay-status');
    if(!current||!Number.isFinite(time)){hint.textContent='视频尚未就绪，请稍候重试。';return;}
    replayTime=time;
    playerMissingUntil=0;
    if(placed!==current){
      if(placed && !placed.paused)placed.pause();
      restoreVideo();
      prepareVideo();
      savedStyle=ZYClassroomMedia.videoStyleKeys.map(key=>[key,current.style.getPropertyValue(key),current.style.getPropertyPriority(key)]);
      savedControls=current.controls;
      placed=current;
      placed.controls=true;
      $('video').hidden=false;
      $('video-close').hidden=false;
      positionVideo();
    }
    stopSeek();
    const epoch=seekEpoch, deadline=Date.now()+12000;
    let lastAttempt=0,reachedAt=0,playBlocked=false,attempts=0;
    hint.textContent='正在定位 '+captionTime(time)+'…';
    function follow(){
      if(epoch!==seekEpoch)return;
      if(!opened||placed!==current||!current.isConnected){stopSeek();return;}
      const now=Date.now(), target=ZYClassroomMedia.seekTime(current,time);
      if(now>deadline){
        stopSeek();
        current.pause();
        hint.textContent='未定位到 '+captionTime(time)+'，请重试。';
        return;
      }
      if(target===null||current.readyState<1)return;
      const delta=current.currentTime-target;
      const tolerance=reachedAt?Math.max(.45,(now-reachedAt)/1000*Math.max(1,current.playbackRate)+.45):.45;
      if(!current.seeking&&delta>=-.45&&delta<=tolerance){
        if(!reachedAt)reachedAt=now;
        if(now-reachedAt>=650){
          stopSeek();
          hint.textContent=playBlocked?'已定位 '+captionTime(target)+'，点小窗播放。':'已定位 '+captionTime(target);
        }
        return;
      }
      reachedAt=0;
      if(now-lastAttempt<360 || current.seeking&&now-lastAttempt<1300)return;
      lastAttempt=now;
      try{
        const handled=attempts++<2 && !current.dispatchEvent(new CustomEvent('zy-storm-player-seek',{
          bubbles:true,cancelable:true,detail:target,
        }));
        if(!handled)current.currentTime=target;
      }catch{}
    }
    follow();
    seekTimer=setInterval(follow,110);
    try{
      current.play()?.catch(()=>{if(epoch===seekEpoch)playBlocked=true;});
    }catch{playBlocked=true;}
  }
  function resetRequest(){
    ++generation;
    clearTimeout(timer);
    stoppedAt=0;
  }
  function close(restore=true){
    if(!opened)return;
    const previous=video, wasPlaying=nativePlaying;
    opened=false;
    resetSync();
    pane.hidden=true;
    shadow.host.removeAttribute('data-storm-reading');
    closeAssistant?.();
    cancelTranslations();
    resetRequest();
    stopBatch();
    if($('batch-dialog').open)$('batch-dialog').close();
    $('previews').hidden=true;
    hideVideo();
    video?.removeEventListener('play',quiet,true);
    video=null;
    if(restore)onClose?.(previous,wasPlaying);
    if(restore)activeFocus?.focus();
  }
  function show(){
    const snapshot=read();
    if(!snapshot.eligible)return;
    if(opened)return;
    opened=true;
    shadow.host.setAttribute('data-storm-reading','');
    versionKey='';
    activeFocus=shadow.activeElement||entry;
    nativePlaying=!!snapshot.video&&!snapshot.video.paused;
    pane.hidden=false;
    loadSources();
    update(true);
    $('close').focus();
  }
  function pageNow(){return data?.pages[selected];}
  function linesNow(){return pageNow()?.cues||data?.unassigned||[];}
  function currentSlide(){
    const page=pageNow();
    if(!opened||!page||source?.course!==read().course)return null;
    return {url:page.slide.url,index:page.index,time:page.slide.time,title:source.title,
      imageElement:$('image'),viewportElement:$('ppt')};
  }
  function showQuestion(){
    const slide=currentSlide();
    if(!slide||!openQuestion)return;
    const captions=pageNow().cues;
    const transcript=captions.map(line=>'['+captionTime(line.start)+'] '+line.text).join('\n');
    const context=['课程：'+slide.title,'本次提问的课件：PPT 第 '+(slide.index+1)+' 页',
      transcript?'【本页老师原字幕】\n'+transcript.slice(0,6500)+(transcript.length>6500?'\n（本页字幕较长，此处为前段。）':''):'',
    ].filter(Boolean).join('\n');
    const onClose=restoreFocus=>{
      $('ask').setAttribute('aria-expanded','false');
      if(opened&&restoreFocus&&!$('ask').disabled)$('ask').focus({preventScroll:true});
    };
    if(openQuestion({slide,context,hasCaptions:captions.length>0,onClose}))
      $('ask').setAttribute('aria-expanded','true');
  }
  function openNotes(nextMode){
    if(nextMode!==mode)changeMode(nextMode);
  }
  function pageInput(page,lesson=course){
    return {lesson,page:String(page.index)+':'+String(page.slide.time),cues:page.cues.map(line=>line.text)};
  }
  function pageKey(input){return JSON.stringify([input.lesson,input.page,input.cues]);}
  function records(page){return page?versions.get(pageKey(pageInput(page))):undefined;}
  function remember(input,style,state){
    if(!state?.state||state.state==='missing')return;
    const key=pageKey(input), items=versions.get(key)||new Map();
    const previous=items.get(style.key);
    if(previous?.state==='complete'&&state.state!=='complete')return;
    items.set(style.key,{style:style.key,label:style.label,...state});
    versions.set(key,items);
  }
  function styleFor(key){return styles.find(style=>style.key===key);}
  function loadStyles(force=false){
    if(!account||catalogRequest||catalogLoaded&&!force)return catalogRequest;
    const owner=account;
    const pending=Promise.resolve().then(()=>gateway.prompts.list()).then(async result=>{
      const catalog=result.prompts||[];
      const mapped=await Promise.all(catalog.filter(item=>item.enabled!==false&&item.revision>0).map(async item=>({
        key:await digest([item.scope,item.id,item.revision,item.label,item.prompt]),
        label:item.label+' · v'+item.revision, option:item.label+' · v'+item.revision,
        preset:{scope:item.scope,id:item.id,revision:item.revision},
      })));
      if(account===owner&&gateway.credential()===owner){styles=[standardStyle,...mapped];catalogLoaded=true;}
    }).finally(()=>{if(catalogRequest===pending)catalogRequest=null;});
    catalogRequest=pending;
    return pending;
  }
  function refreshVersions(force=false){
    if(!account||!data)return;
    const pages=data.pages.filter(page=>page.cues.length).map(page=>pageInput(page)), keys=pages.map(pageKey);
    const key=JSON.stringify(keys);
    if(!pages.length||key===versionKey&&(!force||versionRequest))return versionRequest;
    versionKey=key;
    const owner=account,lesson=course;
    const pending=(async()=>{
      const tasks=await Promise.all(keys.map(async(key,index)=>{
        if(!pageHashes.has(key))pageHashes.set(key,digest(JSON.parse(key)));
        return [await pageHashes.get(key),pages[index]];
      }));
      for(let index=0;index<tasks.length;index+=150){
        if(owner!==account||owner!==gateway.credential()||lesson!==course)return;
        const group=tasks.slice(index,index+150), result=await gateway.storm.pages(group.map(pair=>pair[0]));
        if(owner!==account||owner!==gateway.credential()||lesson!==course)return;
        for(const [hash,input] of group){
          for(const record of result.pages?.[hash]||[])remember(input,{key:record.style,label:record.label},record);
        }
      }
      renderRailStatus();
      if(opened)renderVersions();
    })().catch(()=>{}).finally(()=>{if(versionRequest===pending)versionRequest=null;});
    versionRequest=pending;
    return pending;
  }
  function statusFor(page){
    const items=[...records(page)?.values()||[]];
    const finished=items.filter(item=>item.state==='complete').length;
    const queued=batch?.queue.has(page.index);
    const state=items.some(item=>item.state==='running')?'running':queued?'queued':finished?'complete':items.some(item=>item.state==='failed')?'failed':'';
    const label={running:'AI 整理中',queued:'批量排队中',complete:'已完成',failed:'整理失败'}[state];
    return {state,label:[label,finished?finished+' 份稿件':''].filter(Boolean).join('，')};
  }
  function renderRailStatus(){
    if(!data)return;
    for(const button of $('index').children){
      const page=data.pages[Number(button.dataset.pageIndex)];
      if(!page)continue;
      const {state,label}=statusFor(page);
      button.dataset.state=state;
      button.setAttribute('aria-label','第 '+(page.index+1)+' 页'+(label?'，'+label:''));
      button.title=(page.start===null?'本页暂无切页时间':captionTime(page.start))+(label?' · '+label:'');
    }
  }
  function fillStyleSelect(select,includeSaved=false){
    const options=new Map(styles.map(style=>[style.key,style.option]));
    if(includeSaved)for(const item of records(pageNow())?.values()||[])if(!options.has(item.style))options.set(item.style,item.label);
    const key=JSON.stringify([...options]);
    if(select.dataset.options!==key){
      const previous=select.value;
      select.replaceChildren(...[...options].map(([value,label])=>{
        const option=el('option',label);option.value=value;return option;
      }));
      if(options.has(previous))select.value=previous;
      select.dataset.options=key;
    }
  }
  function renderVersions(){
    const items=[...records(pageNow())?.values()||[]].filter(item=>item.style!=='standard');
    const key=JSON.stringify([mode,items.map(item=>[item.style,item.label,item.state])]);
    const box=$('versions');
    if(box.dataset.versions!==key){
      box.replaceChildren(...items.map(item=>{
        const button=el('button',item.label);
        button.type='button';
        button.setAttribute('aria-pressed',String(mode===item.style));
        button.onclick=()=>openNotes(item.style);
        return button;
      }));
      box.dataset.versions=key;
    }
    fillStyleSelect($('prompt'),true);
    $('prompt').hidden=mode==='raw'||styles.length<2&&items.length===0;
    $('prompt').value=mode==='raw'?'standard':mode;
  }
  function timeButton(line){
    const button=el('button',captionTime(line.start));
    button.type='button';
    button.title='回听这句原声';
    button.onclick=()=>showVideo(line.start);
    return button;
  }
  function cancelTranslations(){
    for(const request of captionRequests)request.abort();
    captionRequests.clear();
  }
  function addTranslation(block,text,line){
    const button=el('button','翻译','storm-translate'), result=el('p','','storm-translation');
    button.type='button';
    button.setAttribute('aria-label','翻译 '+captionTime(line.start)+' 的原字幕');
    result.hidden=true;
    result.setAttribute('role','status');
    button.onclick=async()=>{
      const request=translateCaption(line.text);
      if(!request)return;
      captionRequests.add(request);
      button.disabled=true;
      result.hidden=false;
      result.textContent='正在翻译…';
      try{
        const translation=await request.promise;
        if(captionRequests.has(request))result.textContent=translation;
      }catch(error){
        if(captionRequests.has(request))result.textContent=error.message||'翻译失败，请重试。';
      }finally{
        if(captionRequests.delete(request))button.disabled=false;
      }
    };
    text.append(result);
    block.append(button);
  }
  function appendLines(target,lines){
    for(const line of lines){
      const block=el('div','','storm-line'),text=el('div');
      text.append(el('p',line.text));
      if(line.boundary)text.append(el('small','跨换页点','storm-boundary'));
      block.append(timeButton(line),text);
      if(translateCaption)addTranslation(block,text,line);
      target.append(block);
    }
  }
  function renderRaw(){
    const content=$('content');
    cancelTranslations();
    content.replaceChildren();
    const lines=linesNow();
    if(lines.length)appendLines(content,lines);
    else content.append(el('p',!source.cues.length?'正在等待读取学校原字幕。可打开课堂的语音识别列表，或重读资料。':pageNow()?.start===null?'本页缺少切页时间，无法可靠绑定字幕。':'本页时段暂无匹配的原字幕。'));
    if(pageNow()&&data.unassigned.length){
      const extra=el('details'),summary=el('summary','未匹配到课件的字幕（'+data.unassigned.length+'）');
      extra.append(summary);
      appendLines(extra,data.unassigned);
      content.append(extra);
    }
  }
  function action(text,handler){
    const button=el('button',text,'storm-primary');
    button.type='button';button.onclick=handler;
    $('content').append(button);
  }
  function renderTopic(summary){
    const box=el('section','','storm-summary'), heading=el('div','','storm-summary-line');
    const topic=summary.trim().replace(/\s+/g,' ');
    const limit=24, characters=Array.from(topic);
    let preview=topic;
    if(characters.length>limit){
      const prefix=characters.slice(0,limit+1).join('');
      const clause=prefix.match(/^(.{6,}?)[，。！？；]/u)?.[1];
      preview=clause||characters.slice(0,limit).join('').trimEnd()+'…';
    }
    heading.append(el('h3','本页主题'),el('p',preview,'storm-topic'));
    box.append(heading);
    if(preview!==topic){
      const more=el('details');
      more.append(el('summary','完整概要'),el('p',summary));
      box.append(more);
    }
    return box;
  }
  function renderNote(state){
    const content=$('content');
    cancelTranslations();
    content.replaceChildren();
    if(state.state==='complete'){
      const note=state.note, lines=linesNow();
      content.append(renderTopic(note.summary));
      for(const paragraph of note.paragraphs){
        const block=el('section','','storm-note');
        const related=paragraph.cues.map(index=>lines[index-1]).filter(Boolean);
        const copy=el('div','','storm-note-copy');
        root.ZhiyunLearning.renderMarkdown(doc,copy,paragraph.text,{renderDiagrams:false});
        block.append(copy);
        if(related.length){
          const refs=el('details'), summary=el('summary','核对原字幕（'+related.length+'）');
          refs.append(summary);
          appendLines(refs,related);
          block.append(refs);
        }
        content.append(block);
      }
      $('status').textContent='整理依据 · 本页原字幕与可用的 PPT 识别文字';
      return;
    }
    if(state.state==='running'){
      $('status').textContent='正在整理本页，可切回原字幕继续阅读。';
      content.append(el('p','正在提炼本页重点并整理老师讲述…'));
      return;
    }
    $('status').textContent=state.error||'整理成功占用 1 次 AI 问答额度。同一页已生成的稿件可直接复用。';
    content.append(el('p','整理会使用本页原字幕与可用的 PPT 识别文字，完成后可逐段核对原句。'));
    if(styleFor(mode))action(state.state==='failed'?'重试整理本页':'整理本页',()=>void requestNote(true));
  }
  async function requestNote(generate){
    const page=pageNow(), lines=linesNow();
    const picked=mode, saved=records(page)?.get(picked);
    const style=styleFor(picked)||(saved?{key:picked,label:saved.label}:null);
    const request=++generation;
    clearTimeout(timer);
    const still=()=>opened&&mode===picked&&request===generation&&account===gateway.credential();
    if(!gateway.credential()){
      $('status').textContent='登录后即可使用 AI 整理稿。';
      $('content').replaceChildren();
      action('登录账号',()=>{close();gateway.openAccount();});
      return;
    }
    if(!page||!lines.length){
      $('status').textContent='等本页匹配到老师原字幕后可开始整理。';
      $('content').replaceChildren();
      return;
    }
    if(!style){
      $('status').textContent='本页没有这份讲稿，请选择其他版本。';
      $('content').replaceChildren();
      return;
    }
    const input=pageInput(page);
    function applyState(state){
      remember(input,style,state);
      renderRailStatus();
      renderVersions();
    }
    $('content').replaceChildren();
    $('status').textContent=generate?'正在提交本页整理…':'正在查找本页已有整理稿…';
    stoppedAt=Date.now()+190000;
    async function readState(state){
      if(!still())return;
      applyState(state);
      renderNote(state);
      if(state.state!=='running')return;
      if(Date.now()>stoppedAt){$('status').textContent='整理仍在后台进行，可重新打开 AI 整理稿查询。';return;}
      timer=setTimeout(async()=>{
        try{await readState(await gateway.storm.status(state.id));}
        catch(error){failure(error);}
      },1600);
    }
    function failure(error){
      if(!still())return;
      $('content').replaceChildren(el('p','需要时可切回原字幕继续阅读。'));
      $('status').textContent=error.message;
      action('查询本页整理稿',()=>void requestNote(false));
    }
    try{
      if(!generate&&saved?.id&&saved.state!=='failed'){
        const result=await gateway.storm.status(saved.id);
        if(!still())return;
        if(result.state!=='missing'){await readState(result);return;}
      }
      if(!styleFor(picked)){renderNote({state:'missing',error:'此版本的提示词已停用，可浏览仍保存的历史稿件。'});return;}
      const terms=(await getTerms(page.slide, page.index)||'').slice(0,1600);
      if(!still())return;
      await readState(await gateway.storm.note({...input,terms,generate,preset:style.preset}));
    }catch(error){failure(error);}
  }
  function changeMode(value){
    mode=value;
    cancelTranslations();
    resetRequest();
    $('raw').setAttribute('aria-pressed',String(mode==='raw'));
    $('ai').setAttribute('aria-pressed',String(mode==='standard'));
    $('content').scrollTop=0;
    renderVersions();
    if(mode!=='raw'){
      const owner=account;
      void loadStyles()?.then(()=>{if(opened&&owner===account)renderVersions();}).catch(()=>{});
      void requestNote(false);
    }
    else{
      $('status').textContent=source?.cues.length?'学校原字幕 · 点时间可回听':'正在等待读取学校原字幕';
      renderRaw();
    }
  }
  function pick(index){
    if(index===selected||index<0||index>=data?.pages.length)return;
    stopSeek();
    $('replay-status').textContent='';
    selected=index;
    viewKey='';
    update(true);
  }
  function candidates(style){
    return data?.pages.filter(page=>page.cues.length&&records(page)?.get(style.key)?.state!=='complete')||[];
  }
  function renderBatch(){
    fillStyleSelect($('batch-prompt'));
    const style=styleFor($('batch-prompt').value)||standardStyle;
    const count=candidates(style).length;
    $('batch-status').textContent=batchMessage||(count?'准备整理 '+count+' 页。最多使用 '+count+' 次 AI 问答额度。':data?.pages.some(page=>page.cues.length)?'当前提示词下，已有原字幕的页面均已完成。':'等学校字幕与课件匹配后可以开始整理。');
    $('batch-prompt').disabled=!!batch;
    $('batch-size').value=groupedSupported?String(batchSize):'1';
    $('batch-size').disabled=!!batch||!groupedSupported;
    $('batch-size').title=groupedSupported?'':'当前网关支持逐页发送';
    $('batch-start').disabled=!!batch||!count;
    $('batch-stop').hidden=!batch;
    $('batch').textContent=batch?'批量整理 '+batch.done+' / '+batch.total:'批量 AI 整理';
  }
  async function openBatch(){
    if(!account){close();gateway.openAccount();return;}
    const owner=account;
    $('batch-dialog').showModal();
    renderBatch();
    try{
      await Promise.all([loadStyles(true),refreshVersions(),gateway.storm.grouped().then(supported=>{
        if(account===owner&&gateway.credential()===owner)groupedSupported=supported;
      }).catch(()=>{})]);
    }
    catch{if(opened&&owner===account&&!batch)batchMessage='暂时无法读取提示词。可以先用普通整理。';}
    if(opened&&owner===account)renderBatch();
  }
  function stopBatch(){
    if(!batch)return;
    batch.cancelled=true;
    batch=null;
    batchMessage='已停止剩余页面。已提交的这组稿件会继续在后台处理。';
    renderBatch();
    renderRailStatus();
  }
  async function startBatch(){
    if(batch)return;
    const style=styleFor($('batch-prompt').value)||standardStyle, pages=candidates(style);
    if(!pages.length)return;
    const work={course,account,total:pages.length,done:0,failed:0,size:groupedSupported?batchSize:1,
      queue:new Set(pages.map(page=>page.index)),cancelled:false};
    batch=work;
    batchMessage='正在准备本次整理…';
    renderRailStatus();
    renderBatch();
    const own=()=>work.course===course&&work.account===account&&account===gateway.credential();
    const active=()=>batch===work&&opened&&own()&&!work.cancelled;
    function rememberBatch(input,state,page){
      if(!own())return;
      remember(input,style,state);
      renderRailStatus();
      if(opened&&pageNow()?.index===page.index&&pageKey(pageInput(pageNow()))===pageKey(input)){
        renderVersions();
        if(mode===style.key&&state.state==='complete')renderNote(state);
      }
    }
    async function processGroup(group){
      if(!active())return;
      const splitErrors=['storm_group_too_long','storm_input_too_long','storm_input','quota_exhausted'];
      const {page,input,terms}=group[0];
      batchMessage='正在提交 '+group.length+' 页，已处理 '+work.done+' / '+work.total+' 页。';
      renderBatch();
      try{
        const payload={lesson:work.course,preset:style.preset,
          pages:group.map(entry=>({page:entry.input.page,cues:entry.input.cues,terms:entry.terms}))};
        if(group.length>1&&JSON.stringify(payload).length>9500)
          throw Object.assign(Error('这组字幕较长，正在拆分。'),{code:'storm_group_too_long'});
        if(group.length===1&&(input.cues.length>500||JSON.stringify(payload).length>36000))
          throw Object.assign(Error('本页原字幕超出单次整理长度。'),{code:'storm_input_too_long'});
        const states=group.length===1
          ?[await gateway.storm.note({...input,terms,generate:true,preset:style.preset})]
          :await gateway.storm.batch(payload);
        if(!Array.isArray(states)||states.length!==group.length)throw Error('没有收到完整的整理状态，可重新打开后查询。');
        for(let index=0;index<group.length;index++){
          const entry=group[index];
          work.queue.delete(entry.page.index);
          rememberBatch(entry.input,states[index],entry.page);
        }
        const deadline=Date.now()+190000;
        while(active()){
          const running=states.flatMap((state,index)=>state.state==='running'?[index]:[]);
          if(!running.length)break;
          if(Date.now()>=deadline)throw Error('已提交的稿件仍在后台整理，可稍后查询。');
          await new Promise(resolve=>setTimeout(resolve,1600));
          if(!active())return;
          const ids=running.map(index=>states[index].id);
          const latest=ids.length===1?[await gateway.storm.status(ids[0])]:await gateway.storm.statuses(ids);
          if(!Array.isArray(latest)||latest.length!==running.length)throw Error('没有收到完整的整理状态，可重新打开后查询。');
          running.forEach((index, offset)=>{
            const entry=group[index];
            states[index]=latest[offset];
            rememberBatch(entry.input,states[index],entry.page);
          });
        }
        if(!active())return;
        work.failed+=states.filter(state=>state.state!=='complete').length;
        work.done+=group.length;
      }catch(error){
        if(!active())return;
        if(group.length>1&&splitErrors.includes(error.code)){
          const middle=Math.ceil(group.length/2);
          await processGroup(group.slice(0,middle));
          await processGroup(group.slice(middle));
          return;
        }
        if(error.code==='storm_input_too_long'||error.code==='storm_input'){
          work.queue.delete(page.index);
          rememberBatch(input,{state:'failed',error:error.message},page);
          ++work.failed;
          ++work.done;
          return;
        }
        throw error;
      }
    }
    let stopReason='';
    for(let index=0;index<pages.length&&active();index+=work.size){
      try{
        const group=await Promise.all(pages.slice(index,index+work.size).map(async page=>({
          page, input:pageInput(page,work.course), terms:(await getTerms(page.slide,page.index)||'').slice(0,1600),
        })));
        await processGroup(group);
      }catch(error){
        stopReason=error.message;
        break;
      }
    }
    if(!active())return;
    batch=null;
    batchMessage=(stopReason?'批量整理已暂停。'+stopReason+' ':'批量处理完成。')+'成功 '+(work.done-work.failed)+' 页，未完成 '+(work.total-work.done+work.failed)+' 页。';
    renderRailStatus();
    renderBatch();
    versionKey='';
    void refreshVersions();
  }
  function fillPreviews(){
    const panel=$('previews'), bounds=indexRail.getBoundingClientRect();
    const buttons=[...indexRail.children].filter(button=>{
      const rect=button.getBoundingClientRect();
      return rect.bottom>bounds.top&&rect.top<bounds.bottom&&rect.right>bounds.left&&rect.left<bounds.right;
    });
    const key=buttons.map(button=>button.dataset.pageIndex).join(',')+'|'+railKey+'|'+selected;
    if(panel.dataset.pages!==key){
      panel.replaceChildren(...buttons.map(button=>{
        const index=Number(button.dataset.pageIndex), page=data.pages[index], thumb=el('button'), image=el('img');
        thumb.type='button';
        thumb.append(el('span','第 '+(index+1)+' 页'),image);
        image.alt='';image.loading='lazy';image.src=page.slide.url;
        if(index===selected)thumb.setAttribute('aria-current','page');
        thumb.onclick=()=>{pick(index);panel.hidden=true;};
        return thumb;
      }));
      panel.dataset.pages=key;
    }
    panel.style.left=Math.min(bounds.right+8,Math.max(8,innerWidth-554))+'px';
    panel.style.top=Math.min(bounds.top,innerHeight*.26)+'px';
    panel.hidden=!buttons.length;
  }
  function revealIndexPage(button=indexRail.querySelector('[aria-current=page]')){
    if(!button)return;
    const rail=indexRail.getBoundingClientRect(), page=button.getBoundingClientRect();
    const left=rail.left+indexRail.clientLeft, top=rail.top+indexRail.clientTop;
    const dx=page.left<left?page.left-left:Math.max(0,page.right-left-indexRail.clientWidth);
    const dy=page.top<top?page.top-top:Math.max(0,page.bottom-top-indexRail.clientHeight);
    if(dx||dy)indexRail.scrollBy({left:dx,top:dy,behavior:'instant'});
  }
  function update(force=false){
    const snapshot=read();
    entry.hidden=!snapshot.eligible;
    if(course&&course!==snapshot.course){
      close(false);
      course='';source=null;data=null;selected=0;mode='raw';viewKey='';railKey='';versionKey='';batchMessage='';
      versions.clear();
      pageHashes.clear();
    }
    if(pendingOpen&&snapshot.eligible){pendingOpen=false;show();globalThis.ZYStormEntry?.finish();return;}
    if(!opened)return;
    if(replayTime!==null && !snapshot.video?.isConnected){
      if(!playerMissingUntil){
        playerMissingUntil=Date.now()+12000;
        stopSeek();
        $('backdrop').style.clipPath='';
        $('replay-status').textContent='正在等待播放器恢复…';
      }
      if(Date.now()<playerMissingUntil)return;
      hideVideo();
      $('replay-status').textContent='播放器暂未恢复，请重试。';
      return;
    }
    if(!snapshot.eligible){close(false);return;}
    course=snapshot.course;
    updateSync(snapshot);
    if(video!==snapshot.video){
      video?.removeEventListener('play',quiet,true);
      video=snapshot.video;
      video?.addEventListener('play',quiet,true);
    }
    if(replayTime!==null && (placed!==video || playerMissingUntil))showVideo(replayTime,video);
    if(video && !placed && !video.paused)video.pause();
    if(placed)positionVideo();
    const previousAccount=account;
    account=gateway.credential();
    if(previousAccount!==account){
      stopBatch();
      versions.clear();versionKey='';versionRequest=null;catalogRequest=null;catalogLoaded=false;styles=[standardStyle];batchMessage='';groupedSupported=false;
      if(mode!=='raw')mode='standard';
    }
    if(!batch&&account&&performance.now()>=nextVersionCheck){
      nextVersionCheck=performance.now()+4000;
      if([...versions.values()].some(items=>[...items.values()].some(item=>item.state==='running')))void refreshVersions(true);
    }
    const sourceChanged=!source||snapshot.signature!==source.signature||snapshot.cues!==source.cues||snapshot.pptOffset!==source.pptOffset||snapshot.offset!==source.offset||snapshot.anchors!==source.anchors;
    if(sourceChanged){
      data=groupPages(snapshot.slides,snapshot.cues,snapshot.videoTime,snapshot.pptOffset);
      source=snapshot;
      selected=Math.min(selected,Math.max(0,data.pages.length-1));
    }
    if(!sourceChanged&&!force&&previousAccount===account)return;
    const page=pageNow(), key=JSON.stringify([selected,page?.slide.url,page?.start,linesNow()]);
    $('course').textContent=snapshot.title;
    $('page').textContent=page?(selected+1)+' / '+data.pages.length:'暂无 PPT';
    $('previous').disabled=!page||selected===0;
    $('next').disabled=!page||selected===data.pages.length-1;
    $('replay').disabled=page?.start==null;
    $('ask').disabled=!page||!openQuestion;
    $('replay').textContent=page?.start==null?'回看本页视频':'回看本页视频 '+captionTime(page.start);
    const indexKey=JSON.stringify([snapshot.signature,snapshot.pptOffset,data.pages.length]);
    if(indexKey!==railKey){
      railKey=indexKey;
      indexRail.replaceChildren(...data.pages.map(item=>{
        const button=el('button',String(item.index+1).padStart(2,'0'));
        button.type='button';button.dataset.pageIndex=item.index;
        button.onclick=()=>pick(item.index);
        return button;
      }));
    }
    const previousButton=indexRail.querySelector('[aria-current=page]');
    const currentButton=indexRail.children[selected];
    if(currentButton!==previousButton){
      previousButton?.removeAttribute('aria-current');
      currentButton?.setAttribute('aria-current','page');
      if(currentButton)revealIndexPage(currentButton);
    }
    renderRailStatus();
    void refreshVersions();
    if(!$('previews').hidden)fillPreviews();
    const image=$('image'), url=page?.slide.url||'';
    if(url)image.alt='PPT 第 '+(selected+1)+' 页';
    if(url!==lastImage||!image.getAttribute('src')&&url){
      lastImage=url;
      image.hidden=!url;
      $('image-empty').hidden=!!url;
      $('image-empty').textContent='等待学校 PPT 画面';
      if(url)image.src=url;
      else image.removeAttribute('src');
    }
    if(key===viewKey&&!force&&previousAccount===account)return;
    viewKey=key;
    changeMode(mode);
  }
  function quiet(event){if(opened&&event.currentTarget!==placed)event.currentTarget.pause();}
  $('image').hidden=true;
  $('image-empty').textContent='等待学校 PPT 画面';
  $('image').onerror=()=>{$('image').hidden=true;$('image-empty').hidden=false;$('image-empty').textContent='PPT 图片暂不可用，可点重读资料。';};
  $('image').onload=()=>{$('image').hidden=false;$('image-empty').hidden=true;};
  entry.onclick=show;
  $('close').onclick=()=>close();
  $('previous').onclick=()=>pick(selected-1);
  $('next').onclick=()=>pick(selected+1);
  $('raw').onclick=()=>openNotes('raw');
  $('ai').onclick=()=>openNotes('standard');
  $('prompt').onchange=event=>openNotes(event.target.value);
  $('ask').onclick=showQuestion;
  $('conversation').onclick=()=>openConversation?.();
  $('translation-settings').onclick=()=>openTranslationSettings?.();
  $('batch').onclick=()=>void openBatch();
  $('batch-prompt').onchange=()=>{batchMessage='';renderBatch();};
  $('batch-size').onchange=()=>{
    batchSize=Number($('batch-size').value);
    setValue?.(sizeSetting,batchSize);
    batchMessage='';renderBatch();
  };
  $('batch-start').onclick=()=>void startBatch();
  $('batch-stop').onclick=stopBatch;
  $('batch-close').onclick=()=>$('batch-dialog').close();
  const preview=$('previews');
  new ResizeObserver(()=>{if(opened)revealIndexPage();}).observe(indexRail);
  function hidePreviewSoon(){
    clearTimeout(previewTimer);
    previewTimer=setTimeout(()=>{preview.hidden=true;},250);
  }
  indexRail.onpointerenter=()=>{clearTimeout(previewTimer);fillPreviews();};
  indexRail.onpointerleave=hidePreviewSoon;
  indexRail.onscroll=()=>{if(!preview.hidden)fillPreviews();};
  preview.onpointerenter=()=>clearTimeout(previewTimer);
  preview.onpointerleave=hidePreviewSoon;
  $('ppt').addEventListener('wheel',event=>{
    if(!opened||Math.abs(event.deltaY)<=Math.abs(event.deltaX)||event.ctrlKey)return;
    if(!pageNow())return;
    event.preventDefault();
    const now=performance.now();
    if(now-wheelAt<270)return;
    wheelAt=now;
    pick(selected+Math.sign(event.deltaY));
  },{passive:false});
  $('sources').onclick=()=>{const image=$('image');image.removeAttribute('src');loadSources();update(true);};
  $('replay').onclick=()=>{const page=pageNow();if(page?.start!=null)showVideo(page.start);};
  $('video-close').onclick=hideVideo;
  doc.addEventListener('keydown',event=>{
    if(!opened||event.defaultPrevented||event.isComposing||event.key!=='Escape')return;
    if(['ai-image-viewer','ai-crop','ai-card-dialog-layer','settings-dialog'].some(id=>{
      const element=shadow.getElementById(id);
      return element&&!element.hidden;
    }))return;
    event.preventDefault();
    if($('batch-dialog').open)$('batch-dialog').close();
    else if(!preview.hidden)preview.hidden=true;
    else if(!closeAssistant?.())close();
    else if(!shadow.activeElement)$('conversation').focus({preventScroll:true});
  });
  const extension=runtime();
  if(extension)void (globalThis.ZYStormEntry?.ready ?? extension.sendMessage({type:'zy-storm-entry',action:'consume'}).then(result=>result?.ok)).then(shouldOpen=>{
    if(!shouldOpen)return;
    pendingOpen=true;update();
  }).catch(()=>{});
  return {update,close,currentSlide,active:()=>opened,videoOpen:()=>!!placed};
}
root.ZYStormReading={groupPages,mount,mountTimetable,recordSample};
if(typeof module!=='undefined'&&module.exports)module.exports={...root.ZYStormReading,syncTargets};
})(typeof globalThis!=='undefined'?globalThis:this);
