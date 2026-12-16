(function(root){
'use strict';

function groupPages(slides, cues, videoTime, pptOffset, ranges=[]){
  const originals = slides.map((slide, index) => ({
    slide, index, start: Number.isFinite(slide.time) ? Math.max(0, slide.time + pptOffset) : null,
    cues: [],
  }));
  const timed = originals.filter(page => page.start !== null).sort((a,b) => a.start-b.start);
  timed.forEach((page,index)=>{page.end=timed[index+1]?.start??Infinity;});
  const unassigned = [];
  const occurrences = new Map();
  for(const cue of cues){
    if(typeof cue.original!=='string'||!cue.original.trim())continue;
    const start = videoTime(cue.start), end = videoTime(cue.end);
    const cueKey = JSON.stringify([cue.start,cue.original]);
    const occurrence = occurrences.get(cueKey)||0;
    occurrences.set(cueKey,occurrence+1);
    const line = {key:cueKey+':'+occurrence, text:cue.original, start, end, boundary:false};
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
  const pages=[];
  let index=0;
  for(const [first,last] of ranges){
    while(index<first)pages.push(originals[index++]);
    const members=originals.slice(first,last+1), end=members.at(-1).end;
    const captions=members.flatMap(page=>page.cues.map(line=>({...line,boundary:line.end>end})));
    pages.push({...originals[first],end,members,cues:captions.sort((a,b)=>a.start-b.start)});
    index=last+1;
  }
  while(index<originals.length)pages.push(originals[index++]);
  return {pages,originals,unassigned};
}

const fingerprintWidth=256, fingerprintHeight=144, tileSize=16;

async function slideFingerprint(doc,src){
  const image=new doc.defaultView.Image();
  image.src=src;
  await image.decode();
  if(image.naturalWidth<64||image.naturalHeight<64)return null;
  const canvas=doc.createElement('canvas');
  canvas.width=fingerprintWidth;
  canvas.height=fingerprintHeight;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const {data}=ctx.getImageData(0,0,canvas.width,canvas.height);
  return {pixels:data,ratio:image.naturalWidth/image.naturalHeight};
}

function similarFingerprints(a,b){
  if(!a||!b||Math.abs(a.ratio/b.ratio-1)>.01)return false;
  const stride=fingerprintWidth*4;
  let changed=0, detailed=false;
  // A shared template can dominate the image, so also reject concentrated changes in any tile.
  for(let y=0;y<fingerprintHeight;y+=tileSize){
    for(let x=0;x<fingerprintWidth*4;x+=tileSize*4){
      let tileChanged=0, tileError=0;
      for(let row=y;row<y+tileSize;row++){
        const start=row*stride+x;
        for(let pixel=start;pixel<start+tileSize*4;pixel+=4){
          const delta=Math.max(Math.abs(a.pixels[pixel]-b.pixels[pixel]),
            Math.abs(a.pixels[pixel+1]-b.pixels[pixel+1]),Math.abs(a.pixels[pixel+2]-b.pixels[pixel+2]));
          tileError+=delta;
          if(delta>24)tileChanged++;
          detailed ||= Math.abs(a.pixels[pixel]-a.pixels[0])>24||
            Math.abs(a.pixels[pixel+1]-a.pixels[1])>24||Math.abs(a.pixels[pixel+2]-a.pixels[2])>24;
        }
      }
      changed+=tileChanged;
      if(tileChanged>10||tileError>tileSize*tileSize*6||changed>fingerprintWidth*fingerprintHeight*.0035)return false;
    }
  }
  return detailed;
}

async function findSlideRanges(slides,fingerprint,signal){
  const ranges=[];
  let first=0, anchor=null, previous=null;
  const timed=slide=>Number.isFinite(slide.time)&&slide.url;
  const sameImage=(a,b,signature,other)=>a.url===b.url||similarFingerprints(signature,other);
  const close=end=>{if(end>first)ranges.push([first,end]);};
  for(let start=0;start<slides.length;start+=6){
    signal.throwIfAborted();
    const pending=new Map();
    if(start){
      pending.set(slides[first].url,anchor);
      pending.set(slides[start-1].url,previous);
    }
    const signatures=await Promise.all(slides.slice(start,start+6).map(slide=>{
      if(!timed(slide))return null;
      if(!pending.has(slide.url))pending.set(slide.url,fingerprint(slide).catch(()=>null));
      return pending.get(slide.url);
    }));
    signal.throwIfAborted();
    for(let offset=0;offset<signatures.length;offset++){
      const index=start+offset, slide=slides[index], prior=slides[index-1], signature=signatures[offset];
      if(index===0||!timed(prior)||!timed(slide)||slide.time<=prior.time||
        !sameImage(slides[first],slide,anchor,signature)||
        (index-1!==first&&!sameImage(prior,slide,previous,signature))){
        close(index-1);
        first=index;
        anchor=signature;
      }
      previous=signature;
    }
  }
  close(slides.length-1);
  return ranges;
}

function pageNumber(page){
  const start=page.index+1;
  return page.members?start+'–'+(page.members.at(-1).index+1):String(start);
}

function sameSources(next,previous){
  return previous&&next.signature===previous.signature&&next.cues===previous.cues&&
    next.pptOffset===previous.pptOffset&&next.offset===previous.offset&&next.anchors===previous.anchors;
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
const wheelPageDistance=100;
const wheelGestureGap=180;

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
const maxBatchPages=5;
const noteCacheLimit=40;

function mountTimetable(){
  const extension=runtime();
  if(!extension || !globalThis.ZYClassroomSites.isTimetable(location))return;
  const selector='.personal_course_table .class_opt, .my-course-day-wrapper .day-type-list > div';
  const buttons=new WeakMap();
  const section=document.createElement('style');
  section.textContent='.zy-storm-timetable{display:inline-block;margin:3px 0 0 3px;padding:2px 6px;border:1px solid currentColor;border-radius:5px;background:#fff;color:#284d87;font:inherit;font-size:11px;font-weight:600;line-height:1.4;cursor:pointer;white-space:nowrap}';
  document.head.append(section);
  let timer, navigation=Promise.resolve(), normalClick=0, sourcePath='', releaseTimer;
  function update(){
    if(sourcePath && sourcePath!==location.pathname && globalThis.ZYClassroomSites.classroomPath(location)){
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
      button.onclick=event=>{
        event.preventDefault();
        event.stopPropagation();
        const revision=normalClick;
        button.disabled=true;
        navigation=navigation.then(async()=>{
          try{
            if(revision!==normalClick||!card.isConnected)return;
            const response=await extension.sendMessage({type:'zy-storm-entry',action:'arm'});
            if(revision!==normalClick||!card.isConnected)return;
            if(!response?.ok)throw Error('entry unavailable');
            button.textContent='暴风吸入';
            sourcePath=location.pathname;
            clearTimeout(releaseTimer);
            releaseTimer=setTimeout(()=>{sourcePath='';},12000);
            card.click();
          }catch{
            button.textContent='重试暴风吸入';
          }finally{
            button.disabled=false;
          }
        });
      };
      status.after(button);
      buttons.set(card,button);
    }
  }
  document.addEventListener('click',event=>{
    // A real click on the school's regular replay card supersedes a pending reading intent.
    if(!event.isTrusted || event.target.closest?.('.zy-storm-timetable'))return;
    if(event.target.closest?.(selector)){
      normalClick++;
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

function placeReplayEntry(doc, entry) {
  const header=Array.from(doc.querySelectorAll('header,[role=banner],.header-wrapper,.header_wrap,.living-header,.page-header,.header')).find(node=>{
    const box=node.getBoundingClientRect();
    return box.top<90&&box.bottom>0&&box.height<=120&&box.width>=doc.documentElement.clientWidth/2;
  });
  // Some school players use a div without a header role. Their replay actions identify the top row.
  const text=doc.createTreeWalker(header||doc.body,NodeFilter.SHOW_TEXT);
  let favorite, like;
  for(let node, count=0;count<1500&&(node=text.nextNode());count++){
    const label=node.nodeValue.trim();
    if(!['点赞','取消点赞','收藏','取消收藏'].includes(label))continue;
    const target=node.parentElement.closest('button,a,[role=button],li')||node.parentElement;
    const box=target.getBoundingClientRect();
    if(box.top>=90||box.bottom<=0||!box.width)continue;
    if(label.endsWith('点赞')){like=target;break;}
    favorite??=target;
  }
  const anchor=like||favorite;
  if(anchor){anchor.after(entry);return true;}
  if(header){header.append(entry);return true;}
  if(!entry.isConnected)doc.body.append(entry);
  return false;
}

function slideBookmark(page) {
  const url=new URL(page.slide.url);
  return {index:page.index,path:url.origin+url.pathname,time:Number.isFinite(page.slide.time)?page.slide.time:null,
    ...(page.members?{last:page.members.at(-1).index}:{})};
}

function bookmarkIndex(pages, bookmark) {
  const matches=pages.filter(page=>{
    const slide=slideBookmark(page);
    return slide.path===bookmark.path&&(bookmark.time===null||slide.time===bookmark.time);
  });
  if(matches.length)return (matches.find(page=>page.index===bookmark.index)||matches[0]).index;
  if(!pages[bookmark.index])return -1;
  return pages.find(page=>bookmark.time!==null&&page.slide.time===bookmark.time)?.index??bookmark.index;
}

function readingMarkdown(text){
  // Older notes often used an inline bold label in place of a heading.
  text=text.replace(/^\*\*([^*\n：:]{3,32})(?:[：:]\*\*|\*\*[ \t]*[：:])[ \t]*(?=[^\s\n])/,(_,label)=>
    '## '+label.trim()+'\n\n');
  let block='';
  return text.split(/\r?\n/).map(line=>{
    const boundary=line.match(/^\s*(\x60{3,}|~{3,}|\$\$|\\\[|\\\])/);
    if(block){
      if(line.trimStart().startsWith(block))block='';
      return line;
    }
    if(boundary){
      const marker=boundary[1], end=marker==='\\['?'\\]':marker;
      if(!line.slice(boundary[0].length).includes(end))block=end;
      return line;
    }
    if(/^\s*(?:#|>|[-+*]\s|\d+[.)]\s)|[|$\x60\\]/u.test(line))return line;
    const marker=/(?:^|(?<=[：:；;。！？\s]))(?=(?:\*\*)?(?:[一二三四五六七八九十]{1,3}(?:是|、|[）)])|[（(][一二三四五六七八九十\d]{1,3}[）)]|\d{1,2}[、）]))/gu;
    const points=[...line.matchAll(marker)].map(match=>match.index);
    if(points.length<2||points.some(index=>((line.slice(0,index).match(/\*\*|__/g)||[]).length%2)))return line;
    const prefix=line.slice(0,points[0]).trimEnd();
    const items=points.map((start,index)=>'- '+line.slice(start,points[index+1]).trim());
    return [prefix,...items].filter(Boolean).join('\n');
  }).join('\n');
}

function customNoteSections(paragraph){
  const {text,cues}=paragraph;
  // Keep structural Markdown and conversations together so their formatting is preserved.
  const structured=/(?:^|\n)[ \t]*(?:[#>|]|[-+*][ \t]|\d+[.)][ \t]|---|~~~|\*\*\*)/u;
  if(structured.test(text)||/[\x60$\\]/u.test(text))return [paragraph];
  const lines=text.trim().split(/\r?\n/u);
  const dialogue=/^\s*(?:\*\*)?(?!第[一二三四五六七八九十百\d])[^，。！？：:*\n]{1,12}[:：](?:\*\*)?/u;
  if(lines.filter(line=>dialogue.test(line)).length>=2)return [paragraph];
  const boundary=/(?<=[。！？；])[ \t]*(?=(?:\*\*)?第[一二三四五六七八九十百\d]{1,4}(?:个|项|种|类|点|步|是|[、：:]))/u;
  const sections=lines.flatMap(line=>line.split(boundary)).map(part=>part.trim()).filter(Boolean);
  if(sections.length<2)return [paragraph];
  return sections.map(text=>({text,cues,sharedCues:true}));
}

function mount({shadow, entry, read, gateway, sync, getTerms, readSlideImage, loadSources, onClose, getValue, setValue,
  openQuestion, closeAssistant, translateCaption, getGlossary, launcher}){
  const doc=shadow.ownerDocument;
  const pane=doc.createElement('section');
  pane.id='storm-reader';
  pane.hidden=true;
  pane.setAttribute('role','dialog');
  pane.setAttribute('aria-labelledby','storm-heading');
  const batchLabel='批量 AI 整理';
  const batchIcon='<span class="storm-batch-icon" aria-hidden="true">✦</span>';
  pane.innerHTML=`
    <div class="storm-backdrop" data-storm="backdrop"></div>
    <header class="storm-head">
      <div class="storm-heading"><h2 id="storm-heading">暴风吸入</h2><p data-storm="course" hidden></p>
        <details class="storm-sync" data-storm="sync" hidden>
          <summary><span data-storm="sync-chip" role="status">课程校准</span></summary>
          <div class="storm-sync-panel">
            <strong data-storm="sync-status"></strong>
            <p>每 20 分钟选一个有字幕的位置，取约 12 秒音频校正字幕时间。</p>
            <p data-storm="page-match"></p>
            <ul data-storm="sync-results" aria-label="字幕匹配片段"></ul>
            <button type="button" data-storm="sync-action">重试未匹配片段</button>
            <button type="button" data-storm="sync-playback" hidden>返回回放并校准当前进度</button>
          </div>
        </details>
      </div>
      <div class="storm-actions">
        <button type="button" class="storm-batch-action" data-storm="batch" aria-haspopup="dialog">${batchIcon}<span data-storm="batch-label">${batchLabel}</span></button>
        <button type="button" data-storm="close">返回普通回放</button>
      </div>
    </header>
    <div class="storm-grid" data-storm="grid">
      <nav aria-label="课件页码" class="storm-index" data-storm="index"></nav>
      <aside aria-label="可见页缩略图" class="storm-previews" data-storm="previews" hidden></aside>
      <section class="storm-visual" aria-label="PPT 原图">
        <figure class="storm-ppt" data-storm="ppt"><img data-storm="image" alt="" draggable="false"><figcaption data-storm="image-empty"></figcaption></figure>
        <div class="storm-pager">
          <button type="button" data-storm="previous" aria-keyshortcuts="ArrowUp" title="上一页（↑）">上一页</button><span data-storm="page"></span><button type="button" data-storm="next" aria-keyshortcuts="ArrowDown" title="下一页（↓）">下一页</button>
          <select data-storm="original-page" aria-label="查看整组或组内原页" hidden></select>
          <div data-storm="ppt-controls"></div>
        </div>
        <div class="storm-splitter" data-storm="splitter" role="separator" tabindex="0" aria-orientation="vertical" aria-label="调整讲稿栏宽度" aria-controls="storm-notes"></div>
      </section>
      <section id="storm-notes" class="storm-text">
        <div class="storm-tabs">
          <div class="storm-modes" role="group" aria-label="字幕与讲稿">
            <button type="button" data-storm="raw" aria-pressed="false">原字幕</button>
            <button type="button" data-storm="ai" aria-pressed="true">AI 整理稿</button>
            <button type="button" data-storm="rewrite" aria-label="AI 改写" aria-haspopup="dialog" title="AI 改写">＋</button>
          </div>
          <div class="storm-tools">
            <details class="storm-versions" data-storm="versions" hidden>
              <summary data-storm="versions-title">整理版本</summary>
              <div class="storm-version-list" data-storm="version-list" role="group" aria-label="本页整理版本"></div>
            </details>
            <button type="button" class="storm-ask" data-storm="ask" aria-expanded="false" aria-controls="ai-learning" title="结合本页 PPT 图片和原字幕提问">问此页</button>
          </div>
        </div>
        <p class="storm-status" role="status" data-storm="status"></p>
        <div class="storm-content" data-storm="content"></div>
      </section>
    </div>
    <dialog class="storm-batch" data-storm="delete-dialog" aria-labelledby="storm-delete-title">
      <h3 id="storm-delete-title">删除讲稿</h3>
      <p data-storm="delete-name"></p>
      <p role="status" data-storm="delete-status"></p>
      <div class="storm-actions">
        <button type="button" data-storm="delete-cancel" autofocus>取消</button>
        <button type="button" class="storm-delete" data-storm="delete-confirm">删除讲稿</button>
      </div>
    </dialog>
    <dialog class="storm-batch" data-storm="rewrite-dialog" aria-labelledby="storm-rewrite-title">
      <h3 id="storm-rewrite-title">AI 改写</h3>
      <p>你可以用特定方法整理此页。生成进度和稿件会显示在右上角的「整理版本」中。</p>
      <label><span>整理方式</span><select data-storm="rewrite-prompt"></select></label>
      <p role="status" data-storm="rewrite-status"></p>
      <div class="storm-actions">
        <button type="button" class="storm-primary" data-storm="rewrite-start">整理本页</button>
        <button type="button" data-storm="rewrite-close">关闭</button>
      </div>
    </dialog>
    <dialog class="storm-batch" data-storm="batch-dialog" aria-labelledby="storm-batch-title">
      <h3 id="storm-batch-title">批量 AI 整理</h3>
      <label><span>提示词</span><select data-storm="batch-prompt"></select></label>
      <label class="storm-batch-current" data-storm="batch-current" hidden><input type="checkbox" data-storm="batch-include-current" checked><span>包含当前页</span></label>
      <p>额度按成功生成的新稿计。已有同版本讲稿或正在整理的页会跳过。</p>
      <p data-storm="batch-activity" hidden>收起窗口或返回普通回放后会继续整理。切换课程或关闭标签页会停止发送剩余页。</p>
      <p role="status" data-storm="batch-status"></p>
      <div class="storm-actions">
        <button type="button" class="storm-primary" data-storm="batch-start">开始批量整理</button>
        <button type="button" data-storm="batch-stop" hidden>停止剩余页</button>
        <button type="button" data-storm="batch-close">关闭</button>
      </div>
    </dialog>`;
  const style=doc.createElement('style');
  style.textContent=`
    :host([data-storm-reading]){
      --storm-side:clamp(12px,2.5vw,40px);
      --storm-rail:clamp(76px,3.45vw,88px);
      --storm-gap:clamp(14px,.8vw,20px);
      --storm-notes-size:var(--storm-notes-width,clamp(290px,calc((100vw - 2 * var(--storm-side)) * .28655),720px));
    }
    #storm-reader{position:fixed;inset:0;z-index:200;display:grid;grid-template-rows:auto minmax(0,1fr);font:clamp(15px,.82vw,18px)/1.55 "Segoe UI","Microsoft YaHei",sans-serif;color:#203248;pointer-events:none}
    #storm-reader *{box-sizing:border-box}
    #storm-reader .storm-backdrop{position:absolute;inset:0;background:#edf2fa;pointer-events:auto}
    #storm-reader .storm-head,#storm-reader .storm-grid{position:relative;width:calc(100% - 2 * var(--storm-side));margin-inline:auto}
    #storm-reader .storm-head{display:flex;gap:8px;align-items:center;justify-content:space-between;min-height:42px;padding:5px 10px;background:#fff;border:1px solid #d8e2ef;border-top:0;border-radius:0 0 10px 10px;pointer-events:auto}
    #storm-reader h2,#storm-reader h3,#storm-reader p,#storm-reader figure{margin:0}
    #storm-reader .storm-heading{display:flex;align-items:center;gap:9px;min-width:0}
    #storm-reader .storm-heading h2{flex:none;font-size:clamp(17px,.9vw,20px);line-height:1.2;white-space:nowrap}
    #storm-reader .storm-heading>p{min-width:0;padding-inline-start:9px;border-inline-start:1px solid #d8e2ef;font-size:12px;line-height:1.25;color:#435873;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #storm-reader .storm-grid{display:grid;grid-template-columns:var(--storm-rail) minmax(0,1fr) var(--storm-notes-size);gap:var(--storm-gap);padding:12px 0 16px;min-height:0}
    #storm-reader .storm-index,#storm-reader .storm-text,#storm-reader .storm-pager,#storm-reader .storm-ppt{background:#fff;border:1px solid #d8e2ef;border-radius:12px;pointer-events:auto}
    #storm-reader button{padding:6px 10px;border-radius:7px;border:1px solid #d1dced;background:#fff;color:#23436e}
    #storm-reader button:hover{background:#ecf2ff}
    #storm-reader button[aria-pressed=true],#storm-reader button[aria-current=page],#storm-reader .storm-primary{color:#fff;background:#2352a9;border-color:#2352a9}
    #storm-reader .storm-actions,#storm-reader .storm-pager{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    #storm-reader .storm-head .storm-actions{flex:none;flex-wrap:nowrap;gap:6px}
    #storm-reader .storm-head button{padding:4px 8px;font-size:12px;line-height:1.5;white-space:nowrap}
    #storm-reader .storm-index{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:8px;overflow:auto}
    #storm-reader :is(.storm-index,.storm-pager,.storm-tabs) button{font-size:inherit}
    #storm-reader .storm-index button{position:relative;flex-shrink:0;min-block-size:40px;min-inline-size:40px;padding-block:5px;line-height:1.25;font-variant-numeric:tabular-nums}
    #storm-reader .storm-index button[data-merged]{padding-inline:3px;font-size:clamp(13px,.78vw,15px);overflow-wrap:anywhere}
    #storm-reader .storm-index button[aria-current=page]{font-weight:700;box-shadow:inset 3px 0 #a6ceff}
    #storm-reader .storm-index button::after{position:absolute;top:0;right:3px;font-size:11px;font-weight:700}
    #storm-reader .storm-index button[data-state=complete]::after{content:"✓";color:#187747}
    #storm-reader .storm-index button[data-state=running]::after{content:"●";color:#a7580b;animation:storm-pulse 1.4s ease-in-out infinite}
    #storm-reader .storm-index button[data-state=queued]::after{content:"◷";color:#546982}
    #storm-reader .storm-index button[data-state=paused]::after{content:"Ⅱ";color:#546982}
    #storm-reader .storm-index button[data-state=failed]::after{content:"!";color:#b33b32}
    #storm-reader .storm-index button[aria-current=page]::after{color:#fff}
    @keyframes storm-pulse{50%{opacity:.32}}
    @media(prefers-reduced-motion:reduce){#storm-reader .storm-index button::after{animation:none!important}}
    #storm-reader .storm-previews{position:fixed;z-index:3;display:grid;grid-template-columns:repeat(auto-fit,minmax(106px,1fr));gap:8px;width:min(540px,calc(100vw - 24px));max-height:70vh;overflow:auto;padding:10px;background:#fff;border:1px solid #bccde6;border-radius:12px;box-shadow:0 12px 38px #142b4a40;pointer-events:auto}
    #storm-reader .storm-previews button{display:grid;justify-items:start;gap:4px;min-width:0}
    #storm-reader .storm-previews img{width:100%;aspect-ratio:16/9;object-fit:contain;background:#edf2fa}
    #storm-reader .storm-tabs,#storm-reader .storm-tools{display:flex;align-items:center;gap:6px}
    #storm-reader .storm-tabs{justify-content:space-between;flex-wrap:wrap}
    #storm-reader .storm-tools{margin-inline-start:auto;max-width:100%;flex-wrap:wrap;justify-content:flex-end}
    #storm-reader .storm-batch-action{display:inline-flex;align-items:center;justify-content:center;gap:.35em;white-space:nowrap;font-variant-numeric:tabular-nums}
    #storm-reader .storm-batch-icon{font-size:1.2em;line-height:1;color:#843bd1;background:linear-gradient(135deg,#2c8de8 12%,#983ee8 46%,#e74f9b 68%,#f9bc52 86%);background-clip:text;-webkit-text-fill-color:transparent}
    @media(forced-colors:active){#storm-reader .storm-batch-icon{-webkit-text-fill-color:currentColor}}
    #storm-reader .storm-modes{display:flex;gap:2px;padding:2px;background:#f3f6fc;border:1px solid #dbe5f4;border-radius:9px}
    #storm-reader .storm-modes button{border:0;background:transparent;box-shadow:none;white-space:nowrap}
    #storm-reader .storm-modes button[aria-pressed=true]{background:#2352a9;color:#fff}
    #storm-reader [data-storm=rewrite]{padding-inline:6px;font-weight:700}
    #storm-reader .storm-ask{font-weight:650;white-space:nowrap}
    #storm-reader .storm-ask[aria-expanded=true]{background:#edf3ff;border-color:#9eb7e3;color:#23436e}
    #storm-reader .storm-versions{position:relative;font-size:13px}
    #storm-reader .storm-versions summary{padding:6px 7px;border:1px solid #d1dced;border-radius:7px;color:#23436e;cursor:pointer;white-space:nowrap}
    #storm-reader .storm-version-list{position:absolute;z-index:2;inset-inline-end:-55px;top:calc(100% + 6px);display:grid;gap:4px;width:min(260px,calc(100cqw - 24px));max-height:220px;overflow:auto;padding:6px;border:1px solid #d1dced;border-radius:9px;background:#fff;box-shadow:0 8px 22px #142b4a26}
    #storm-reader .storm-version-list button{text-align:start;overflow-wrap:anywhere}
    #storm-reader .storm-version-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px}
    #storm-reader button.storm-delete{color:#a12525}
    #storm-reader .storm-version-list small{display:block;margin-top:2px}
    #storm-reader:has(.zy-assistant-launcher) .storm-content{padding-bottom:48px}
    :host([data-storm-reading]) #ai-resume,:host([data-ai-workspace]) #storm-reader .zy-assistant-launcher{display:none!important}
    :host([data-storm-reading]) :is(#ai-learning,#ai-questions){z-index:210}
    :host([data-storm-reading]) #ai-learning{width:420px;max-width:calc(100vw - 28px);height:min(640px,calc(100dvh - 100px));top:auto;right:14px;bottom:14px}
    :host([data-storm-reading]) #ai-learning .ai-head{cursor:grab;touch-action:none}
    :host([data-storm-reading]) #ai-learning .ai-head:active{cursor:grabbing}
    :host([data-storm-reading]) #ai-learning[data-page-question] :is(#ai-add-slide,#ai-context-badge){display:none!important}
    :host([data-storm-reading]) #ai-learning[data-page-question] #ai-log:empty::before{content:none}
    :host([data-storm-reading]) #ai-learning[data-page-question] #ai-log:empty::after{content:'输入问题，或使用上方的讲解按钮。'}
    :host([data-storm-reading]) :is(#settings-dialog,#ai-image-viewer,#ai-crop,#ai-capture-session){z-index:230}
    @media(min-width:950px){
      :host([data-storm-reading]) #ai-learning{right:calc(var(--storm-side) + var(--storm-gap) + var(--storm-notes-size));bottom:84px;height:min(640px,calc(100dvh - 166px))}
    }
    @media(max-width:820px){
      :host([data-storm-reading]) #ai-learning{height:min(530px,65dvh)}
    }
    #storm-reader .storm-batch label{display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:center;gap:8px 12px;margin:14px 0}
    #storm-reader .storm-batch .storm-batch-current:not([hidden]){display:flex;gap:8px}
    #storm-reader .storm-batch .storm-batch-current[hidden]{display:none}
    #storm-reader .storm-batch label span,#storm-reader .storm-batch button{white-space:nowrap}
    #storm-reader .storm-batch select{width:100%;max-width:100%;min-width:0;text-overflow:ellipsis}
    #storm-reader .storm-batch [role=status]{white-space:pre-line;font-variant-numeric:tabular-nums}
    @media(max-width:460px){#storm-reader .storm-batch label{grid-template-columns:minmax(0,1fr)}}
    #storm-reader .storm-batch{color:#203248;pointer-events:auto;width:min(480px,calc(100vw - 32px));border:1px solid #a8b7cc;border-radius:14px;padding:20px;background:#fff}
    #storm-reader .storm-batch::backdrop{background:#142b4a40}
    #storm-reader .storm-batch p{margin:12px 0}
    #storm-reader .storm-visual,#storm-reader .storm-text{display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0}
    #storm-reader .storm-visual{position:relative}
    #storm-reader .storm-ppt{flex:1;min-height:0;padding:clamp(12px,.65vw,18px);display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;text-align:center;overflow:hidden}
    #storm-reader .storm-ppt img{display:block;max-height:100%;max-width:100%;width:100%;height:100%;min-height:0;object-fit:contain;user-select:none}
    #storm-reader .storm-ppt[data-ppt-zoomed]{cursor:grab}
    #storm-reader .storm-ppt[data-ppt-panning]{cursor:grabbing}
    #storm-reader .storm-ppt figcaption{color:#435873}
    #storm-reader .storm-pager{padding:clamp(8px,.45vw,12px);justify-content:center}
    #storm-reader .storm-pager select{max-width:100%;font:inherit;color:inherit;background:inherit;border:1px solid #d1dced;border-radius:7px;padding:5px}
    #storm-reader [data-storm=ppt-controls]{justify-content:center;font-size:clamp(12px,.65vw,15px)}
    #storm-reader .storm-splitter{position:absolute;inset-block:0;right:calc(-1 * var(--storm-gap));width:var(--storm-gap);cursor:col-resize;touch-action:none;pointer-events:auto;display:grid;place-items:center}
    #storm-reader .storm-splitter::after{content:'';width:4px;height:36px;border-radius:4px;background:#9cb4d2}
    #storm-reader .storm-splitter:is(:hover,:focus-visible,[data-dragging])::after{background:#2352a9}
    #storm-reader .storm-text{padding:clamp(14px,.8vw,22px);overflow:hidden;container-type:inline-size}
    #storm-reader .storm-content{flex:1;min-height:0;overflow:auto;padding-right:4px;overflow-wrap:anywhere}
    #storm-reader .storm-content p{font:inherit;color:inherit;white-space:pre-wrap}
    #storm-reader .storm-note-empty{box-sizing:border-box;min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:12px;text-align:center}
    #storm-reader .storm-note-empty p{font-size:13px;color:#405674}
    #storm-reader .storm-course-intro{display:grid;justify-items:center;gap:8px}
    #storm-reader .storm-course-intro h3{font-size:1.13em}
    #storm-reader .storm-head{z-index:4}
    #storm-reader .storm-sync{position:relative;flex:none;margin:0;font-size:12px;line-height:1.45;border:1px solid #d8e2ef;border-radius:20px;padding:2px 8px;color:#344e6d}
    #storm-reader .storm-sync>summary{margin:0;padding:0;min-height:0;line-height:18px;white-space:nowrap}
    #storm-reader .storm-sync-panel{position:absolute;top:calc(100% + 5px);left:0;width:min(320px,calc(100vw - 36px));max-height:60vh;overflow:auto;padding:12px;background:white;border:1px solid #cbd8e9;border-radius:10px;box-shadow:0 6px 24px #20324826}
    @media(max-width:820px){#storm-reader .storm-sync{position:static}#storm-reader .storm-sync-panel{left:4px;top:100%}}
    @media(max-width:460px){#storm-reader .storm-heading{gap:3px}#storm-reader .storm-heading>p{padding-inline-start:2px}#storm-reader .storm-sync{padding-inline:4px}}
    #storm-reader .storm-sync summary{cursor:pointer;font-weight:650}
    #storm-reader .storm-sync[data-phase=running]{background:#edf4ff;border-color:#a9bfe4}
    #storm-reader .storm-sync[data-phase=attention]{background:#fff8ed;border-color:#e8cf9e}
    #storm-reader .storm-sync p{margin-top:6px}
    #storm-reader .storm-sync ul{margin:5px 0;padding-left:20px;max-height:96px;overflow:auto}
    #storm-reader .storm-status{font-size:13px;color:#405674}
    #storm-reader .storm-line{display:grid;grid-template-columns:max-content 1fr;gap:8px;padding:8px 0;border-bottom:1px solid #edf2f8;align-items:start}
    #storm-reader .storm-line button,#storm-reader .storm-caption-time,#storm-reader .storm-reference{font-size:12px;font-variant-numeric:tabular-nums}
    #storm-reader .storm-caption-time{padding-top:3px;color:#405674}
    #storm-reader .storm-line:has(.storm-translate){grid-template-columns:max-content minmax(0,1fr) max-content}
    #storm-reader .storm-line .storm-translate{padding:3px 6px;border-color:transparent;color:#405674;white-space:nowrap}
    #storm-reader .storm-line .storm-translation{margin-top:4px;color:#405674;font-size:13px}
    #storm-reader .storm-reference{display:flex;gap:6px;flex-wrap:wrap;color:#506783;margin-top:7px}
    #storm-reader .storm-summary{color:#193664;padding:8px 0 14px;margin-bottom:2px}
    #storm-reader .storm-summary-line{padding:8px 12px;border-inline-start:3px solid #5378b2;background:#eff4ff;border-radius:0 7px 7px 0}
    #storm-reader .storm-summary .storm-topic{font-size:clamp(20px,4.2cqi,27px);font-weight:750;line-height:1.4}
    #storm-reader .storm-summary details{margin-top:7px;font-size:13px;color:#405674}
    #storm-reader .storm-summary details p{margin-top:4px}
    #storm-reader .storm-content summary{cursor:pointer}
    #storm-reader .storm-note{display:grid;grid-template-columns:minmax(0,1fr);row-gap:7px;padding:16px 0;border-bottom:1px solid #edf2f8}
    #storm-reader .storm-note-copy{--storm-action-width:28px;--storm-action-height:26px;--storm-action-gap:2px;min-width:0;font-size:clamp(15px,2.75cqi,17px);line-height:1.85;user-select:text}
    #storm-reader .storm-note-actions{display:inline-flex;gap:var(--storm-action-gap);user-select:none}
    #storm-reader .storm-note-actions button{display:grid;place-items:center;width:var(--storm-action-width);height:var(--storm-action-height);padding:0;border-color:transparent;background:transparent;color:#526c91;font-size:17px;line-height:1}
    #storm-reader .storm-note-quote::before{content:"❞"}
    #storm-reader .storm-note-ask::before{content:"✦"}
    #storm-reader .storm-note-actions button:hover,#storm-reader .storm-note-actions button[aria-expanded=true]{background:#edf3ff;border-color:#c8d7f0;color:#23436e}
    #storm-reader .storm-note-actions button:focus-visible{outline:2px solid #466cb2;outline-offset:1px}
    #storm-reader .storm-summary + .storm-note{padding-top:0}
    #storm-reader .storm-refs{grid-column:1/-1;margin-top:9px;padding:1px 10px;border-inline-start:2px solid #a9c0e4;border-radius:0 7px 7px 0;background:#f4f7fc;color:#405674;font-size:13px}
    #storm-reader .storm-refs .storm-line{gap:7px;padding:5px 0;border-bottom-color:#e3ebf7}
    #storm-reader .storm-refs .storm-line:last-child{border-bottom:0}
    #storm-reader .storm-note-copy > *{margin-block:0}
    #storm-reader .storm-note-copy > * + *{margin-block-start:13px}
    #storm-reader .storm-note-copy > .storm-note-actions{display:flex;width:max-content;margin-block:4px 0;margin-inline:auto 0}
    /* Reserve room on the final text line and align the buttons with the paragraph edge. */
    #storm-reader .storm-note-copy :has(> .storm-note-action-slot){position:relative;text-wrap:pretty}
    #storm-reader .storm-note-action-slot{display:inline-block;inline-size:calc(2 * var(--storm-action-width) + var(--storm-action-gap));block-size:var(--storm-action-height);margin-inline-start:6px;vertical-align:middle}
    #storm-reader .storm-note-action-slot:has(button:only-child){inline-size:var(--storm-action-width)}
    #storm-reader .storm-note-action-slot > .storm-note-actions{position:absolute;inset-inline-end:0}
    #storm-reader .storm-note-copy :is(h2,h3,h4){font-size:1.16em;line-height:1.45;font-weight:750;color:#193664}
    #storm-reader .storm-note-copy :is(h2,h3,h4) + *{margin-block-start:7px}
    #storm-reader .storm-note-copy :is(ul,ol){padding-inline-start:1.5em}
    #storm-reader .storm-note-copy ul{list-style:disc}
    #storm-reader .storm-note-copy ol{list-style:decimal}
    #storm-reader .storm-note-copy li{margin:0}
    #storm-reader .storm-note-copy li + li{margin-top:8px}
    #storm-reader .storm-note-copy li::marker{color:#345d97}
    #storm-reader .storm-note-copy strong{color:#193664;font-weight:700}
    #storm-reader .storm-note-copy :is(.ai-math-block,.ai-table,pre){overflow-x:auto}
    #storm-reader .storm-note-copy .ai-math-block{padding:9px 12px;background:#f3f7fd;border-radius:7px}
    #storm-reader .storm-note-copy blockquote{padding-inline-start:12px;border-inline-start:2px solid #a9c0e4;color:#405674}
    #storm-reader .storm-content > button{margin-top:12px}
    #storm-reader .storm-boundary{color:#81501a;font-size:12px;display:block}
    @media(max-width:820px){
      :host([data-storm-reading]){--storm-side:8px}
      #storm-reader .storm-head{padding-inline:8px}
      #storm-reader .storm-grid{grid-template-columns:1fr;grid-template-rows:auto minmax(100px,1fr) minmax(120px,1fr);gap:8px;padding:8px 0}
      #storm-reader .storm-index{flex-direction:row}
      #storm-reader .storm-splitter{display:none}
      #storm-reader .storm-video{height:clamp(95px,23vh,180px)}
    }
    @media(max-width:360px){
      #storm-reader .storm-head{flex-wrap:wrap}
      #storm-reader .storm-head .storm-actions{margin-inline-start:auto}
    }`;
  shadow.append(style,pane);
  if(launcher){
    const controls=doc.createElement('nav');
    controls.id='storm-launcher';
    controls.setAttribute('aria-label','学习助手');
    pane.append(controls);
    root.ZYWebAssistant.configureLauncher(controls,launcher,{capture:'storm-capture'},
      {getValue,setValue,positionKey:'storm-launcher-position-v1'});
  }
  const $=name=>pane.querySelector('[data-storm="'+name+'"]');
  const indexRail=$('index');
  const pptView=root.ZYPptViewport.mount({viewport:$('ppt'),image:$('image'),controls:$('ppt-controls'),getValue,setValue});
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
  let opened=false, course='', selected=0, mode='standard', noteMode='standard', data=null, source=null, viewKey='', viewPage='', video=null;
  let originalView=null, slideRanges=[], scanKey=null, slideScan=null, rangesChanged=false;
  let automaticVersion=true, preferredVersion=null;
  const selectedVersions=new Map();
  let lastImage='', pendingOpen=false, pendingBookmark=null, savedBookmark='';
  let generation=0, timer=0, stoppedAt=0, account='', nativePlaying=false;
  let activeFocus=null, headerAttached=false, nextHeaderCheck=0, routeKey='';
  let railKey='', previewTimer=0, nextVersionCheck=0;
  let wheelAt=-Infinity, wheelDistance=0, wheelFrame=0;
  const win=doc.defaultView;
  const notesWidthKey='storm-reading-notes-width-v1',minNotesWidth=290;
  const grid=$('grid'),splitter=$('splitter'),notes=shadow.getElementById('storm-notes');
  let desiredNotesWidth=getValue?.(notesWidthKey,null),splitDrag=null;
  const maxNotesWidth=()=>{
    const gap=parseFloat(win.getComputedStyle(grid).columnGap)||0;
    const spaceForNotes=grid.clientWidth-indexRail.offsetWidth-2*gap-380;
    return Math.max(minNotesWidth,Math.min(Math.round(grid.clientWidth*.55),spaceForNotes));
  };
  function applyNotesWidth(width=desiredNotesWidth){
    if(!grid.clientWidth||win.innerWidth<=820)return;
    const max=maxNotesWidth();
    if(Number.isFinite(width)){
      const next=Math.round(Math.max(minNotesWidth,Math.min(max,width)));
      shadow.host.style.setProperty('--storm-notes-width',next+'px');
    }else{
      shadow.host.style.removeProperty('--storm-notes-width');
    }
    const next=notes.offsetWidth;
    splitter.setAttribute('aria-valuemin',minNotesWidth);
    splitter.setAttribute('aria-valuemax',max);
    splitter.setAttribute('aria-valuenow',next);
    splitter.setAttribute('aria-valuetext',next+' 像素');
  }
  function saveNotesWidth(){
    desiredNotesWidth=Number(splitter.getAttribute('aria-valuenow'));
    setValue?.(notesWidthKey,desiredNotesWidth);
  }
  splitter.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    event.preventDefault();
    splitDrag={id:event.pointerId,x:event.clientX,width:notes.offsetWidth};
    splitter.focus({preventScroll:true});
    splitter.setPointerCapture(event.pointerId);
    splitter.setAttribute('data-dragging','');
  });
  splitter.addEventListener('pointermove',event=>{
    if(splitDrag?.id===event.pointerId)applyNotesWidth(splitDrag.width+splitDrag.x-event.clientX);
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
    splitter.addEventListener(event,e=>{
      if(splitDrag?.id!==e.pointerId)return;
      splitDrag=null;
      splitter.removeAttribute('data-dragging');
      saveNotesWidth();
    });
  }
  splitter.addEventListener('keydown',event=>{
    const width=Number(splitter.getAttribute('aria-valuenow'));
    const values={ArrowLeft:width+24,ArrowRight:width-24,Home:minNotesWidth,End:maxNotesWidth()};
    if(!Object.hasOwn(values,event.key))return;
    event.preventDefault();
    applyNotesWidth(values[event.key]);
    saveNotesWidth();
  });
  new win.ResizeObserver(()=>applyNotesWidth()).observe(grid);
  const modeKey='zy-storm-reader-mode-v1';
  const positionKey=lesson=>'storm-reading-position-v1:'+(lesson.startsWith('[null,null,')?routeKey:lesson);
  const scopeKey=snapshot=>win.location.origin+win.location.pathname+
    (snapshot.course.startsWith('[null,null,')?win.location.search+win.location.hash:':'+snapshot.course);
  const savedMode=()=>{try{return win.sessionStorage.getItem(modeKey);}catch{return null;}};
  function setReadingMode(value){
    try{
      if(value)win.sessionStorage.setItem(modeKey,routeKey);
      else if(savedMode()===routeKey)win.sessionStorage.removeItem(modeKey);
    }catch{}
  }
  function savePosition(){
    const page=pageNow();
    if(!page||pendingBookmark)return;
    const bookmark=slideBookmark(page);
    if(originalView!==null)bookmark.original=true;
    const key=JSON.stringify(bookmark);
    if(savedBookmark===key)return;
    savedBookmark=key;
    setValue?.(positionKey(course),bookmark);
  }
  let styles=[standardStyle], catalogRequest=null, catalogLoaded=false, versionRequest=null, versionKey='', batch=null, batchMessage='';
  const batchDialog=$('batch-dialog');
  let batchSetup=null, batchPlan=null, batchNotice='';
  const captionRequests=new Map();
  let groupedSupported=false;
  const versions=new Map();
  const deleteDialog=$('delete-dialog');
  let deleteTarget=null;
  const pageHashes=new Map();
  const noteCache=new Map(), pendingStatuses=new Map();
  let prefetchTimer=0, prefetching=null, prefetchAgain=false;
  const syncAction=$('sync-action');
  const syncPlayback=$('sync-playback');
  let syncRun=null, syncScope=null, syncPaused=false, syncOverride=false;
  let plannedCues=null, plannedDuration=0, plannedTargets=new Map();
  const syncResults=new Map();
  $('sync').hidden=!sync;

  function syncStatus(text,phase='',label='课程校准'){
    if($('sync').dataset.phase!==phase)$('sync').dataset.phase=phase;
    const status=$('sync-status');
    if(status.textContent!==text)status.textContent=text;
    const chip=$('sync-chip');
    if(chip.textContent!==label)chip.textContent=label;
    if(chip.parentElement.title!==text)chip.parentElement.title=text;
  }
  doc.addEventListener('pointerdown',event=>{
    if($('sync').open&&!event.composedPath().includes($('sync')))$('sync').open=false;
  });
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
    syncPlayback.hidden=true;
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
    if(!syncOverride&&!sync.enabled()){syncPlayback.hidden=true;syncStatus('字幕同步 · 自动校准已关闭','','校准已关闭');setSyncAction('本次自动匹配');return;}
    if(!credential){syncPlayback.hidden=true;syncStatus('字幕同步 · 登录后自动匹配','','登录后校准');setSyncAction('重试未匹配片段',true);return;}
    if(!cues.length||!video?.duration){syncPlayback.hidden=true;syncStatus('字幕同步 · 等待回放和带时间的字幕','','等待课程资料');setSyncAction('',true);return;}
    const media=sync.media(video);
    if(!media){
      syncStatus('字幕同步 · 无法单独打开回放音轨，已按现有时间分配字幕','attention','音轨待检查');
      setSyncAction('重试未匹配片段',true);
      syncPlayback.hidden=!sync.alignPlayback;
      return;
    }
    syncPlayback.hidden=true;
    if(plannedCues!==cues||plannedDuration!==media.duration){
      plannedCues=cues;plannedDuration=media.duration;plannedTargets=syncTargets(cues,media.duration);
    }
    if(!plannedTargets.size){syncStatus('字幕同步 · 暂无可取样的字幕片段','','暂无可校准片段');setSyncAction('',true);return;}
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
    const slots=[...plannedTargets.keys()].sort((a,b)=>a-b);
    syncStatus('正在校正字幕与回放的时间，共 '+slots.length+' 段。正在确认语音服务。','running','准备校准 · '+slots.length+' 段');
    void (async()=>{
      try{
        const allowed=await sync.prepare();
        signal.throwIfAborted();
        if(!allowed){syncPaused=true;syncStatus('字幕同步 · 当前账号无法使用语音校准','attention');return;}
        for(const row of pending){
          try{
            const report=stage=>{
              row.status=stage;
              if(signal.aborted)return;
              const position=(slots.indexOf(Math.floor(row.time/syncInterval))+1)+'/'+slots.length;
              syncStatus('课程校准 · 第 '+position+' 段 · '+captionTime(row.time)+' '+stage,'running',stage.replace(/^正在/,'')+' '+position);
              renderSync();
            };
            report('正在取音');
            const offset=await sync.sample(media,row.time,signal,report);
            signal.throwIfAborted();
            row.matched=offset!==null;
            row.status=row.matched?'已应用偏移 '+formatOffset(offset):'未找到可靠匹配';
          }catch(error){
            if(signal.aborted)return;
            row.status=error.name==='TimeoutError'?'取样超时':error.message||'匹配失败';
            if(!sync.permitted()){
              syncPaused=true;
              syncStatus('字幕同步 · 语音服务权限已失效','attention');
              return;
            }
          }
          renderSync();
        }
        showSyncSummary();
      }catch(error){
        if(!signal.aborted){syncPaused=true;syncStatus('字幕同步 · '+(error.message||'语音服务连接失败'),'attention');}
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
    syncPlayback.hidden=count===syncResults.size||!sync.alignPlayback;
    const total=syncResults.size, missed=total-count;
    syncStatus('课程校准 · 已校准 '+count+' 段'+(missed?'，'+missed+' 段待重试':''),missed?'attention':'','已校准 '+count+'/'+total);
    setSyncAction('重试未匹配片段',count===syncResults.size);
  }
  syncAction.onclick=()=>{
    if(syncRun){
      syncRun.abort();syncRun=null;syncPaused=true;
      for(const row of syncResults.values())if(!row.matched)row.status='已停止';
      syncStatus('字幕同步 · 已停止，保留已应用偏移','','校准已停止');
      setSyncAction('重试未匹配片段');
      renderSync();
    }else{
      syncPaused=false;syncOverride=true;
      for(const [slot,row] of syncResults)if(!row.matched)syncResults.delete(slot);
      updateSync(read());
    }
  };
  syncPlayback.onclick=()=>{
    setReadingMode(false);
    close(false,true);
    sync.alignPlayback();
  };
  function resetRequest(){
    ++generation;
    clearTimeout(timer);
    stoppedAt=0;
  }
  function close(restore=true,keepBatch=restore){
    if(!keepBatch)stopBatch();
    if(!opened)return;
    const previous=video, wasPlaying=nativePlaying;
    if(restore)setReadingMode(false);
    opened=false;
    pptView.leave();
    resetWheel();
    $('sync').open=false;
    resetSync();
    pane.hidden=true;
    shadow.host.removeAttribute('data-storm-reading');
    closeAssistant?.();
    cancelTranslations();
    clearTimeout(prefetchTimer);
    resetRequest();
    batchSetup=batchPlan=null;
    if(batchDialog.open)batchDialog.close();
    if($('rewrite-dialog').open)$('rewrite-dialog').close();
    if(deleteDialog.open)deleteDialog.close();
    if(slideScan){slideScan.controller.abort();slideScan=null;scanKey=null;}
    $('versions').open=false;
    $('previews').hidden=true;
    video?.removeEventListener('play',quiet,true);
    video=null;
    if(restore)onClose?.(previous,wasPlaying);
    if(restore){
      entry.hidden=!read().eligible;
      const target=activeFocus?.getClientRects().length?activeFocus:entry;
      target.focus({preventScroll:true});
    }
  }
  function show(){
    const snapshot=read();
    if(!snapshot.eligible)return;
    if(opened)return;
    opened=true;
    automaticVersion=true;
    mode='standard';
    viewPage='';
    shadow.host.setAttribute('data-storm-reading','');
    versionKey='';
    activeFocus=shadow.activeElement||doc.activeElement;
    if(activeFocus===doc.body)activeFocus=entry;
    pendingBookmark=getValue?.(positionKey(snapshot.course),null);
    if(pendingBookmark)originalView=pendingBookmark.original?pendingBookmark.index:null;
    savedBookmark='';
    setReadingMode(true);
    nativePlaying=!!snapshot.video&&!snapshot.video.paused;
    pane.hidden=false;
    applyNotesWidth();
    loadSources();
    update(true);
    $('close').focus();
  }
  function pageNow(){
    const group=data?.pages[selected];
    return group?.members?.find(page=>page.index===originalView)||group;
  }
  function linesNow(){return pageNow()?.cues||data?.unassigned||[];}
  function captionIssue(page){
    if(!page)return '等待 PPT 加载并匹配本页原字幕。';
    if(page.start===null)return '本页缺少 PPT 切页时间，暂时无法匹配原字幕。';
    if(page.cues.length)return '';
    return data.unassigned.length||data.pages.some(item=>item.cues.length)
      ?'本页暂无匹配的原字幕，匹配后可整理。'
      :'等待学校原字幕，匹配到本页后可整理。';
  }
  function latestPageData(){
    const snapshot=read();
    if(scopeKey(snapshot)!==routeKey)return;
    return sameSources(snapshot,source)&&!rangesChanged?data:
      groupPages(snapshot.slides,snapshot.cues,snapshot.videoTime,snapshot.pptOffset,
        snapshot.signature===scanKey?slideRanges:[]);
  }
  function sourcePage(page,current){
    return page.members?current?.pages.find(group=>group.index===page.index&&group.members):current?.originals[page.index];
  }
  function scanSlides(snapshot){
    if(snapshot.signature===scanKey)return;
    slideScan?.controller.abort();
    scanKey=snapshot.signature;
    slideRanges=[];
    rangesChanged=true;
    slideScan=null;
    if(!readSlideImage||snapshot.slides.length<2)return;
    const controller=new AbortController(), {signal}=controller;
    const scan={controller};
    slideScan=scan;
    scan.promise=findSlideRanges(snapshot.slides,async slide=>{
      const image=await readSlideImage(slide,signal);
      signal.throwIfAborted();
      return slideFingerprint(doc,image);
    },signal).then(ranges=>{
      if(slideScan!==scan||!ranges.length)return;
      slideRanges=ranges;
      rangesChanged=true;
      if(!batch)update();
    }).catch(()=>{}).finally(()=>{if(slideScan===scan)slideScan=null;});
  }
  function currentSlide(){
    const page=pageNow();
    if(!opened||!page||source?.course!==read().course)return null;
    const imagePage=page.members?.at(-1)||page;
    return {url:imagePage.slide.url,index:imagePage.index,time:imagePage.slide.time,title:source.title,
      imageElement:$('image'),viewportElement:$('ppt')};
  }
  function showQuestion(trigger,paragraph){
    const slide=currentSlide();
    if(!slide||!openQuestion)return;
    const captions=paragraph?.related.length?paragraph.related:pageNow().cues;
    const transcript=captions.map(line=>'['+captionTime(line.start)+'] '+line.text).join('\n');
    const glossary=String(getGlossary?.()||'').trim().slice(0,1000);
    const quote=paragraph?(paragraph.excerpt||paragraph.text):'';
    const range=pageNumber(pageNow());
    const captionLabel=paragraph?.sharedCues?'本组对应':paragraph?.related.length?'本段对应':pageNow().members?'整组老师':'本页老师';
    const preset=notePrompt(mode==='raw'?noteMode:mode)?.preset;
    const context=[paragraph?'【'+(paragraph.excerpt?'选中文字':'讲稿原文')+'】\n'+quote:'',
      '课程：'+slide.title,'课件页码：PPT 第 '+range+' 页'+(pageNow().members?'（附第 '+(slide.index+1)+' 页原图）':''),
      glossary?'【本课程术语表】\n'+glossary:'',
      transcript?'【'+captionLabel+'原字幕】\n'+transcript.slice(0,5400)+(transcript.length>5400?'\n（字幕仅附前段。）':''):'',
    ].filter(Boolean).join('\n');
    const onClose=restoreFocus=>{
      trigger.setAttribute('aria-expanded','false');
      if(opened&&restoreFocus)(trigger.isConnected?trigger:$('ask')).focus({preventScroll:true});
    };
    const question=paragraph?'请讲解第 '+range+' 页讲稿第 '+paragraph.number+' 段'+(paragraph.excerpt?'中选中的文字。':'。'):'';
    if(openQuestion({slide,context,hasCaptions:captions.length>0,paragraph:paragraph?.number,excerpt:paragraph?.excerpt,
      question,quote,prompt:preset?.scope==='historical'?undefined:preset,onClose}))
      trigger.setAttribute('aria-expanded','true');
  }
  function openNotes(nextMode,generate=false){
    const submit=generate&&records(pageNow())?.get(nextMode)?.state!=='complete';
    if(nextMode!==mode)changeMode(nextMode,submit);
    else if(generate)void requestNote(submit);
  }
  function pageInput(page,lesson=course){
    const last=page.members?.at(-1);
    const id=String(page.index)+':'+String(page.slide.time);
    return {lesson,page:last?id+'-'+last.index+':'+last.slide.time:id,cues:page.cues.map(line=>line.text)};
  }
  async function pageTerms(page){
    const imagePage=page.members?.at(-1)||page;
    try{return (await getTerms(imagePage.slide,imagePage.index)||'').slice(0,1600);}
    catch{return '';}
  }
  function pageKey(input){return JSON.stringify([input.lesson,input.page,input.cues]);}
  function matchesInput(page,key){
    return !!page?.cues.length&&pageKey(pageInput(page))===key;
  }
  function queuedFor(page){
    return batch?.queue.has(page?.index)&&matchesInput(page,batch.queue.get(page.index));
  }
  function records(page){return page?versions.get(pageKey(pageInput(page))):undefined;}
  function cacheNote(key,state){
    noteCache.delete(key);
    noteCache.set(key,state);
    if(noteCache.size>noteCacheLimit)noteCache.delete(noteCache.keys().next().value);
  }
  function cachedNote(key){
    const state=noteCache.get(key);
    if(!state)return;
    if(state.expires<Date.now()){
      noteCache.delete(key);
      return;
    }
    cacheNote(key,state);
    return state;
  }
  function remember(input,style,state){
    if(!state?.state)return;
    const key=pageKey(input), items=versions.get(key)||new Map();
    const previous=items.get(style.key);
    if(previous?.state==='complete'&&state.state!=='complete')return;
    if(state.state==='missing'){
      cacheNote(JSON.stringify([key,style.key]),{...state,expires:Date.now()+30000});
      return;
    }
    const {note,...record}=state;
    noteCache.delete(JSON.stringify([key,style.key]));
    if(previous&&previous.id===record.id&&previous.state===record.state&&!record.error)record.error=previous.error;
    if(record.state==='complete'&&record.id&&note)cacheNote(record.id,state);
    items.set(style.key,{style:style.key,label:style.label,...record});
    versions.set(key,items);
  }
  function currentNoteScope(){
    const credential=account, route=routeKey;
    return ()=>credential===account&&credential===gateway.credential()&&route===routeKey;
  }
  function clearNoteCache(){
    clearTimeout(prefetchTimer);
    prefetching=null;
    prefetchAgain=false;
    pendingStatuses.clear();
    noteCache.clear();
  }
  function readNoteStatuses(ids,refreshUsage=true){
    const fresh=[...new Set(ids)].filter(id=>!pendingStatuses.has(id));
    if(fresh.length){
      const sameScope=currentNoteScope();
      const states=Promise.resolve().then(async()=>{
        if(!sameScope())return fresh.map(()=>({state:'missing'}));
        if(fresh.length===1)return [await gateway.storm.status(fresh[0],{refreshUsage})];
        return gateway.storm.statuses(fresh,{refreshUsage});
      }).then(result=>{
        if(!Array.isArray(result)||result.length!==fresh.length)throw Error('没有收到完整的讲稿状态，请重试。');
        return result;
      });
      fresh.forEach((id,index)=>{
        const pending=states.then(result=>{
          const state=result[index];
          if(!sameScope()||pendingStatuses.get(id)!==pending)return {state:'missing'};
          if(state?.id===id&&state.state==='complete'&&state.note)cacheNote(id,state);
          return state;
        }).finally(()=>{if(pendingStatuses.get(id)===pending)pendingStatuses.delete(id);});
        pendingStatuses.set(id,pending);
      });
    }
    return ids.map(id=>pendingStatuses.get(id));
  }
  function scheduleNotePrefetch(){
    if(!opened||!account)return;
    clearTimeout(prefetchTimer);
    prefetchTimer=setTimeout(()=>{
      if(!opened||account!==gateway.credential())return;
      if(prefetching){prefetchAgain=true;return;}
      const ids=[0,1,-1,2,-2].map(offset=>{
        const page=offset===0?pageNow():data?.pages[selected+offset];
        return page&&records(page)?.get(offset===0?noteMode:noteModeFor(page));
      })
        .filter(record=>record?.state==='complete'&&record.id&&!noteCache.has(record.id)&&!pendingStatuses.has(record.id))
        .map(record=>record.id);
      if(!ids.length)return;
      const run=Promise.allSettled(readNoteStatuses(ids,false));
      prefetching=run;
      void run.finally(()=>{
        if(prefetching!==run)return;
        prefetching=null;
        if(prefetchAgain){prefetchAgain=false;scheduleNotePrefetch();}
      });
    },120);
  }
  function styleFor(key){return styles.find(style=>style.key===key);}
  function notePrompt(key){return styleFor(key)||styles.find(style=>style.legacyKeys?.includes(key));}
  function chooseStyle(key,generate=false){
    selectedVersions.set(viewPage,key);
    preferredVersion=key;
    automaticVersion=false;
    openNotes(key,generate);
  }
  function noteModeFor(page,identity=page?JSON.stringify(slideBookmark(page)):''){
    const chosen=selectedVersions.get(identity);
    if(chosen)return chosen;
    const items=records(page), preferred=standardStyle.key;
    if(batch&&(queuedFor(page)||items?.has(batch.style.key)))return batch.style.key;
    if(items?.has(preferredVersion))return preferredVersion;
    const versions=[...items?.values()||[]];
    const available=state=>items?.get(preferred)?.state===state?preferred:
      versions.find(item=>item.state===state)?.style;
    return available('complete')||available('running')||preferred;
  }
  function loadStyles(force=false){
    if(!account||catalogRequest||catalogLoaded&&!force)return catalogRequest;
    const owner=account;
    const labels=new Map([['reading-v2',' · 新版'],['reading-v3',' · 风格优先'],['reading-v4',' · 分段版']]);
    const formatKeys=[...labels.keys()];
    const pending=Promise.resolve().then(()=>Promise.all([
      gateway.prompts.list(), gateway.storm.noteFormat?.(formatKeys).catch(()=>undefined),
      gateway.storm.historicalPresets?.().catch(()=>[]),
    ])).then(async ([result,supportedFormat,historicalPresets])=>{
      const catalog=result.prompts||[];
      const suffix=labels.get(supportedFormat);
      const format=suffix?supportedFormat:undefined;
      const legacyFormats=formatKeys.slice(0,Math.max(0,formatKeys.indexOf(format)));
      const mapped=await Promise.all(catalog.filter(item=>item.enabled!==false&&item.revision>0).map(async item=>{
        const identity=[item.scope,item.id,item.revision,item.label,item.prompt];
        const legacyIdentities=[identity,...legacyFormats.map(version=>[...identity,version])];
        const legacyKeys=await Promise.all(legacyIdentities.map(digest));
        const label=item.label+' · v'+item.revision+(suffix||'');
        return {key:format?await digest([...identity,format]):legacyKeys[0],legacyKeys,label,option:label,format,
          preset:{scope:item.scope,id:item.id,revision:item.revision}};
      }));
      const historical=(historicalPresets||[]).filter(item=>item&&/^history-\d+$/.test(item.id)&&typeof item.label==='string'&&item.revision===1)
        .map(({id,label,revision})=>({key:id,label,option:label,preset:{scope:'historical',id,revision}}));
      if(account===owner&&gateway.credential()===owner){
        styles=[standardStyle,...historical,...mapped];catalogLoaded=true;
        renderVersions();
        scheduleNotePrefetch();
      }
    }).finally(()=>{if(catalogRequest===pending)catalogRequest=null;});
    catalogRequest=pending;
    return pending;
  }
  function refreshVersions(force=false){
    if(!account||!data)return;
    const pages=[...data.originals,...data.pages.filter(page=>page.members)]
      .filter(page=>page.cues.length).map(page=>pageInput(page)), keys=pages.map(pageKey);
    const key=JSON.stringify(keys);
    if(!pages.length||key===versionKey&&(!force||versionRequest))return versionRequest;
    versionKey=key;
    const owner=account,lesson=course;
    const rendered=records(pageNow())?.get(mode);
    const pending=(async()=>{
      const tasks=await Promise.all(keys.map(async(key,index)=>{
        if(!pageHashes.has(key))pageHashes.set(key,digest(JSON.parse(key)));
        return [await pageHashes.get(key),pages[index]];
      }));
      for(let index=0;index<tasks.length;index+=150){
        if(versionRequest!==pending||owner!==account||owner!==gateway.credential()||lesson!==course)return;
        const group=tasks.slice(index,index+150), result=await gateway.storm.pages(group.map(pair=>pair[0]));
        if(versionRequest!==pending||owner!==account||owner!==gateway.credential()||lesson!==course)return;
        for(const [hash,input] of group){
          for(const record of result.pages?.[hash]||[]){
            const previous=versions.get(pageKey(input))?.get(record.style);
            if(previous?.state==='running'&&!previous.id)continue;
            remember(input,{key:record.style,label:record.label},record);
          }
        }
      }
      renderRailStatus();
      if(opened){
        renderVersions();
        const current=records(pageNow())?.get(mode);
        if(mode!=='raw'&&rendered?.state==='running'&&current?.state!==rendered.state&&current?.id===rendered.id)
          void requestNote(false);
      }
      if(batchDialog.open)renderBatch();
      updateCourseStart();
      scheduleNotePrefetch();
    })().catch(()=>{
      if(versionRequest===pending)versionKey='';
      return false;
    }).finally(()=>{
      if(versionRequest!==pending)return;
      versionRequest=null;
      updateCourseStart();
    });
    versionRequest=pending;
    return pending;
  }
  function renderRailStatus(){
    if(!data)return;
    const version=styleFor(noteMode)?.label||records(pageNow())?.get(noteMode)?.label;
    const labels={running:'AI 整理中',queued:'批量排队中',complete:'AI 整理已完成',failed:'AI 整理失败',paused:'AI 整理已暂停'};
    for(const button of $('index').children){
      const page=data.pages[Number(button.dataset.pageIndex)];
      if(!page)continue;
      const record=records(page)?.get(noteMode);
      const queued=batch?.style.key===noteMode&&queuedFor(page)&&!['running','complete'].includes(record?.state);
      const state=queued?'queued':record?.state;
      const label=labels[state];
      button.dataset.state=label?state:'';
      button.setAttribute('aria-label','第 '+pageNumber(page)+' 页'+(label?'，'+label:''));
      const time=page.start===null?'本页暂无切页时间':captionTime(page.start);
      button.title=[time,record?.label||version,label||'未整理'].filter(Boolean).join(' · ');
    }
  }
  function fillStyleSelect(select){
    const entries=styles.map(style=>[style.key,style.option]);
    const key=JSON.stringify(entries);
    if(select.dataset.options===key)return;
    const previous=select.value;
    select.replaceChildren(...entries.map(([value,name])=>{
      const option=el('option',name);
      option.value=value;
      return option;
    }));
    if(styles.some(style=>style.key===previous))select.value=previous;
    select.dataset.options=key;
  }
  function pageVersions(page){
    const items=new Map(records(page));
    if(queuedFor(page)&&!['running','complete'].includes(items.get(batch.style.key)?.state)){
      items.set(batch.style.key,{style:batch.style.key,label:batch.style.label,state:'queued'});
    }
    return items;
  }
  function forgetVersion(input,item){
    const key=pageKey(input), items=versions.get(key);
    if(items?.get(item.style)?.id===item.id){
      items.delete(item.style);
      if(!items.size)versions.delete(key);
    }
    noteCache.delete(item.id);
    noteCache.delete(JSON.stringify([key,item.style]));
    pendingStatuses.delete(item.id);
  }
  function openDelete(item){
    if(!account||account!==gateway.credential()||!pageNow())return;
    deleteTarget={item,input:pageInput(pageNow()),sameScope:currentNoteScope(),busy:false};
    $('delete-name').textContent='确定删除「'+item.label+'」？删除后可重新整理。';
    $('delete-status').textContent='';
    $('delete-confirm').disabled=false;
    $('delete-cancel').disabled=false;
    deleteDialog.showModal();
  }
  $('delete-confirm').onclick=async()=>{
    const target=deleteTarget;
    if(!target?.sameScope()||target.busy)return;
    const {item,input,sameScope}=target;
    target.busy=true;
    $('delete-confirm').disabled=true;
    $('delete-cancel').disabled=true;
    $('delete-status').textContent='正在删除…';
    try{
      const result=await gateway.storm.remove(item.id);
      if(!sameScope())return;
      if(result?.state!=='missing'||result.id!==item.id)throw Error('未确认删除结果，请重试。');
      versionRequest=null;
      versionKey='';
      forgetVersion(input,item);
      if(deleteDialog.open&&deleteTarget===target)deleteDialog.close();
      if(opened&&matchesInput(pageNow(),pageKey(input))&&mode===item.style){
        selectedVersions.delete(viewPage);
        if(preferredVersion===item.style)preferredVersion=null;
        automaticVersion=true;
        changeMode(noteModeFor(pageNow(),viewPage));
      }
      renderVersions();
      renderRailStatus();
      updateCourseStart();
      if(batchDialog.open)renderBatch();
    }catch(error){
      if(deleteDialog.open&&deleteTarget===target){
        $('delete-status').textContent=error.message||'删除失败，请重试。';
        $('delete-confirm').disabled=false;
        $('delete-cancel').disabled=false;
      }
    }finally{target.busy=false;}
  };
  $('delete-cancel').onclick=()=>deleteDialog.close();
  deleteDialog.addEventListener('close',()=>{
    if(deleteDialog.open)return;
    if(opened)$($('versions').hidden?'ai':'versions-title').focus({preventScroll:true});
  });
  function renderVersions(){
    if($('rewrite-dialog').open)updateRewriteAction();
    const details=$('versions'), list=$('version-list'), items=pageVersions(pageNow());
    details.hidden=!items.size;
    if(details.hidden){details.open=false;return;}
    $('versions-title').textContent='整理版本 '+items.size;
    const active=items.get(mode);
    details.title=active?.label||'查看本页整理版本';
    const labels={queued:'排队中',running:'整理中',complete:'已完成',failed:'可重试',paused:'已暂停'};
    const key=JSON.stringify([pageNumber(pageNow()),mode,[...items.values()].map(({id,style,label,state})=>[id,style,label,state])]);
    if(list.dataset.options===key)return;
    list.dataset.options=key;
    const focused=shadow.activeElement?.dataset.stormVersion;
    list.replaceChildren(...Array.from(items.values(),item=>{
      const button=el('button');
      button.type='button';
      button.dataset.stormVersion=item.style;
      button.append(el('span',item.label),el('small',labels[item.state]));
      button.setAttribute('aria-pressed',String(mode===item.style));
      button.onclick=()=>{
        details.open=false;
        chooseStyle(item.style);
        $('versions-title').focus({preventScroll:true});
      };
      const row=el('div','','storm-version-row');
      row.append(button);
      if(item.state==='complete'&&item.id&&gateway.storm.remove){
        const remove=el('button','删除','storm-delete');
        remove.type='button';
        remove.setAttribute('aria-label','删除「'+item.label+'」');
        remove.onclick=()=>openDelete(item);
        row.append(remove);
      }
      return row;
    }));
    if(focused)[...list.querySelectorAll('[data-storm-version]')].find(button=>button.dataset.stormVersion===focused)?.focus({preventScroll:true});
  }
  function updateRewriteAction(){
    const existing=records(pageNow())?.get($('rewrite-prompt').value)?.state==='complete';
    $('rewrite-start').textContent=existing?'查看已有稿':'整理本页';
    return existing;
  }
  async function openRewrite(){
    if(captionIssue(pageNow()))return;
    if(!account){close();gateway.openAccount();return;}
    const dialog=$('rewrite-dialog'), select=$('rewrite-prompt'), status=$('rewrite-status');
    if(dialog.open)return;
    const sameScope=currentNoteScope(), route=viewPage;
    const available=()=>opened&&dialog.open&&sameScope()&&viewPage===route&&!captionIssue(pageNow());
    $('rewrite-start').disabled=true;
    select.disabled=true;
    status.textContent='正在读取整理方式…';
    dialog.showModal();
    try{
      await loadStyles(true);
      if(!available())return;
      fillStyleSelect(select);
      const current=notePrompt(noteMode);
      const firstCustom=styles.find(style=>style.preset&&style.preset.scope!=='historical');
      select.value=(current?.preset?current:firstCustom||styles[1]||standardStyle).key;
      updateRewriteAction();
      status.textContent='';
      select.disabled=false;
      $('rewrite-start').disabled=false;
      select.focus();
    }catch{
      if(available())status.textContent='读取整理方式失败。请关闭窗口后重试。';
    }
  }
  function cancelTranslations(){
    for(const request of captionRequests.values())request.abort();
    captionRequests.clear();
  }
  function addTranslation(block,text,caption){
    const button=el('button','翻译','storm-translate'), result=el('p','','storm-translation');
    button.type='button';
    result.hidden=true;
    result.setAttribute('role','status');
    button.onclick=async()=>{
      const request=translateCaption(caption);
      if(!request)return;
      captionRequests.set(block,request);
      button.disabled=true;
      result.hidden=false;
      result.textContent='正在翻译…';
      try{
        const translation=await request.promise;
        if(captionRequests.get(block)===request)result.textContent=translation;
      }catch(error){
        if(captionRequests.get(block)===request)result.textContent=error.message||'翻译失败，请重试。';
      }finally{
        if(captionRequests.get(block)===request){
          captionRequests.delete(block);
          button.disabled=false;
        }
      }
    };
    text.append(result);
    block.append(button);
  }
  function updateCaptionLine(block,line){
    const time=captionTime(line.start);
    block.querySelector('time').textContent=time;
    block.querySelector('.storm-boundary').hidden=!line.boundary;
    block.querySelector('.storm-translate')?.setAttribute('aria-label','翻译 '+time+' 的原字幕');
  }
  function appendLines(target,lines){
    const existing=new Map([...target.querySelectorAll(':scope > .storm-line')].map(block=>[block.dataset.cue,block]));
    let previous=null;
    for(const line of lines){
      let block=existing.get(line.key);
      if(block)existing.delete(line.key);
      else{
        block=el('div','','storm-line');
        block.dataset.cue=line.key;
        const text=el('div');
        text.append(el('p',line.text),el('small','跨换页点','storm-boundary'));
        block.append(el('time','','storm-caption-time'),text);
        if(translateCaption)addTranslation(block,text,line.text);
      }
      updateCaptionLine(block,line);
      const next=previous?previous.nextElementSibling:target.firstElementChild;
      if(block!==next)target.insertBefore(block,next);
      previous=block;
    }
    for(const block of existing.values()){
      const request=captionRequests.get(block);
      captionRequests.delete(block);
      request?.abort();
      block.remove();
    }
  }
  function renderRaw(){
    const content=$('content');
    const top=content.getBoundingClientRect().top, scroll=content.scrollTop;
    const anchor=[...content.querySelectorAll('.storm-line')].find(block=>block.getBoundingClientRect().bottom>top);
    const anchorTop=anchor?.getBoundingClientRect().top;
    const lines=linesNow();
    content.querySelector(':scope > [data-storm-empty]')?.remove();
    appendLines(content,lines);
    if(!lines.length){
      const empty=el('p',captionIssue(pageNow()));
      empty.dataset.stormEmpty='';
      content.prepend(empty);
    }
    let extra=content.querySelector(':scope > details');
    if(pageNow()&&data.unassigned.length){
      if(!extra){
        extra=el('details');
        extra.append(el('summary'),el('p','','storm-status'),el('div'));
        extra.addEventListener('toggle',()=>{
          if(extra.open&&extra.isConnected)appendLines(extra.children[2],data.unassigned);
        });
        content.append(extra);
      }
      const reason=data.pages.some(page=>page.start!==null)?'这些原字幕早于全课第一张带时间的 PPT。':'本课程课件暂无可读取的切页时间。';
      extra.children[0].textContent='全课未分配到 PPT 的原字幕（'+data.unassigned.length+'）';
      extra.children[1].textContent=reason;
      if(extra.open)appendLines(extra.children[2],data.unassigned);
    }else if(extra){
      appendLines(extra.children[2],[]);
      extra.remove();
    }
    content.scrollTop=anchor?.isConnected?content.scrollTop+anchor.getBoundingClientRect().top-anchorTop:scroll;
    $('status').textContent=lines.length?(pageNow()?'学校原字幕 · 已标注回放时间':'全课原字幕 · 等待匹配课件'):'';
  }
  function action(text,handler,target=$('content')){
    const button=el('button',text,'storm-primary');
    button.type='button';button.onclick=handler;
    target.append(button);
    return button;
  }
  function updateCourseStart(){
    const intro=$('course-intro');
    if(!intro)return;
    const matched=data.pages.filter(page=>page.cues.length);
    const started=matched.some(page=>[...records(page)?.values()||[]].some(item=>
      item.state==='complete'||item.state==='running'));
    const show=automaticVersion&&!batch&&!!versionKey&&!started&&matched.length>0;
    intro.hidden=!show;
    $('course-pages').textContent='可先整理已匹配原字幕的 '+matched.length+' 页。';
  }
  function renderTopic(summary){
    const box=el('section','','storm-summary'), heading=el('div','','storm-summary-line');
    const topic=summary.trim().replace(/\s+/g,' ')
      .replace(/^本页(?:主题|讲什么)(?:\s*[：:，,。？?]\s*|\s+|$)/u,'')
      .replace(/^(?:(?:本页|这一页|老师(?:在本页)?)\s*(?:主要)?\s*(?:讲解|讲述|讲|介绍|说明|讨论|解释|阐述)(?:了|的是)?|说明了)[\s：:，,。]*/u,'');
    if(!topic)return doc.createDocumentFragment();
    const limit=24, characters=Array.from(topic);
    let preview=topic;
    if(characters.length>limit){
      const prefix=characters.slice(0,limit+1).join('');
      const clause=prefix.match(/^(.{6,}?)[，。！？；]/u)?.[1];
      preview=clause||characters.slice(0,limit).join('').trimEnd()+'…';
    }
    heading.append(el('h3',preview,'storm-topic'));
    box.append(heading);
    if(preview!==topic){
      const more=el('details');
      more.append(el('summary','完整概要'),el('p',summary));
      box.append(more);
    }
    return box;
  }
  function selectedNoteText(copy){
    const selection=shadow.getSelection?.()||doc.getSelection();
    if(!selection||selection.isCollapsed||!copy.contains(selection.anchorNode)||!copy.contains(selection.focusNode))return '';
    return String(selection).trim();
  }
  function renderNote(state){
    const content=$('content');
    cancelTranslations();
    content.replaceChildren();
    if(state.state==='complete'){
      const note=state.note;
      const standard=mode==='standard';
      const custom=!standard&&!mode.startsWith('history-');
      content.append(renderTopic(note.summary));
      const sections=custom?note.paragraphs.flatMap(customNoteSections):note.paragraphs;
      for(const [index,paragraph] of sections.entries()){
        const block=el('section','','storm-note');
        const number=index+1;
        const relatedLines=()=>paragraph.cues.map(index=>linesNow()[index-1]).filter(Boolean);
        const related=relatedLines();
        const copy=el('div','','storm-note-copy');
        root.ZhiyunLearning.renderMarkdown(doc,copy,standard?readingMarkdown(paragraph.text):paragraph.text,
          {renderDiagrams:false,splitParagraphs:standard||!paragraph.text.includes('\n')});
        block.append(copy);
        const actions=el('span','','storm-note-actions');
        if(related.length){
          const refs=el('div','','storm-refs');
          refs.id='storm-refs-'+number;refs.hidden=true;
          const quote=el('button','','storm-note-quote');
          quote.type='button';quote.title=paragraph.sharedCues?'核对原稿这一组的字幕':'核对原字幕（'+related.length+' 句）';
          quote.setAttribute('aria-label','核对第 '+number+' 段原字幕（'+(paragraph.sharedCues?'本组 ':'')+related.length+' 句）');
          quote.setAttribute('aria-controls',refs.id);
          quote.setAttribute('aria-expanded','false');
          quote.onclick=()=>{
            refs.hidden=!refs.hidden;
            quote.setAttribute('aria-expanded',String(!refs.hidden));
            if(!refs.hidden&&!refs.childElementCount)appendLines(refs,relatedLines());
          };
          actions.append(quote);
          block.append(refs);
        }
        if(openQuestion){
          const ask=el('button','','storm-note-ask');
          ask.type='button';ask.title='立即讲解这段讲稿。选中文字后点击，可优先讲解所选内容。';
          ask.setAttribute('aria-label','问讲稿第 '+number+' 段');
          ask.setAttribute('aria-expanded','false');
          ask.setAttribute('aria-controls','ai-learning');
          let excerpt='';
          ask.onpointerdown=()=>{excerpt=selectedNoteText(copy);};
          ask.onpointercancel=()=>{excerpt='';};
          ask.onclick=event=>{
            const selected=event.detail?excerpt:selectedNoteText(copy);
            excerpt='';
            showQuestion(ask,{number,text:paragraph.text,related:relatedLines(),sharedCues:paragraph.sharedCues,excerpt:selected});
          };
          actions.append(ask);
        }
        if(actions.childElementCount){
          const tail=copy.querySelector(':scope > :is(p,h2,h3,h4,blockquote):last-child, :scope > :is(ul,ol):last-child > li:last-child');
          if(tail){
            const slot=el('span','','storm-note-action-slot');
            slot.append(actions);
            tail.append(slot);
          }else copy.append(actions);
        }
        content.append(block);
      }
      const label=records(pageNow())?.get(mode)?.label;
      $('status').textContent=(mode!=='standard'&&label?label+' · ':'')+'整理依据 · 本页原字幕与可用的 PPT 识别文字';
      return;
    }
    if(state.state==='running'||state.state==='queued'){
      const label=records(pageNow())?.get(mode)?.label||styleFor(mode)?.label;
      $('status').textContent=(label?label+' · ':'')+(state.state==='queued'?'排队中':'整理中');
      content.append(el('p',state.state==='queued'?'轮到本页后将自动开始。':'完成后，稿件会显示在这里。可切回原字幕继续阅读。'));
      return;
    }
    const style=styleFor(mode);
    $('status').textContent=state.state==='failed'?'AI 整理失败 · '+(state.error||'可以重试。'):state.error||'';
    if(!style)return;
    const empty=el('div','','storm-note-empty');
    if(state.state==='missing'&&!state.error){
      const intro=el('div','','storm-course-intro'), pages=el('p');
      intro.dataset.storm='course-intro';
      intro.hidden=true;
      pages.dataset.storm='course-pages';
      intro.append(el('h3','本课还没有 AI 整理稿'),pages);
      empty.append(intro);
      const launchBatch=action(batchLabel,event=>void openBatch(event.currentTarget),empty);
      launchBatch.classList.add('storm-batch-action');
      launchBatch.setAttribute('aria-haspopup','dialog');
      launchBatch.insertAdjacentHTML('afterbegin',batchIcon);
    }else if(state.state==='failed'||state.state==='paused'){
      const actionText=state.state==='failed'?'重试整理本页':'继续整理本页';
      const explain=action(actionText,()=>void requestNote(true),empty);
      explain.dataset.storm='explain';
      explain.title='整理成功后计 1 次 AI 问答额度';
      const hint=el('p',style.preset?'用「'+style.label+'」整理本页，成功后计 1 次 AI 问答额度。':
        '整理成功后计 1 次 AI 问答额度。');
      hint.dataset.storm='explain-hint';
      empty.append(hint);
    }
    content.append(empty);
    updateCourseStart();
  }
  async function requestNote(generate){
    const page=pageNow();
    const picked=mode;
    const request=++generation;
    clearTimeout(timer);
    const still=()=>opened&&mode===picked&&request===generation&&account===gateway.credential();
    const issue=captionIssue(page);
    if(issue){
      $('status').textContent=issue;
      $('content').replaceChildren();
      return;
    }
    if(!gateway.credential()){
      $('status').textContent='登录后即可使用 AI 整理稿。';
      $('content').replaceChildren();
      const empty=el('div','','storm-note-empty');
      action('登录账号',()=>{close();gateway.openAccount();},empty);
      $('content').append(empty);
      return;
    }
    if(!generate&&!queuedFor(page)){
      const known=records(page)?.get(picked);
      if(!known||automaticVersion&&!['complete','running'].includes(known.state)){
        $('content').replaceChildren();
        $('status').textContent='正在查找已有讲稿…';
        await Promise.allSettled([loadStyles(),refreshVersions()]);
        if(!still())return;
        if(automaticVersion){
          const available=noteModeFor(page,viewPage);
          if(available!==picked){changeMode(available);return;}
        }
      }
    }
    const saved=pageVersions(page).get(picked);
    const style=styleFor(picked)||(saved?{key:picked,label:saved.label}:null);
    if(!style){
      $('status').textContent='本页没有这份讲稿，请选择其他版本。';
      $('content').replaceChildren();
      return;
    }
    if(saved?.state==='queued'||!generate&&!saved?.id&&['running','paused','failed'].includes(saved?.state)){
      renderNote(saved);
      return;
    }
    const input=pageInput(page), inputKey=pageKey(input);
    const sameScope=currentNoteScope();
    const cached=!generate&&(saved?.id?cachedNote(saved.id):cachedNote(JSON.stringify([inputKey,picked])));
    if(cached){renderNote(cached);return;}
    const content=$('content');
    content.replaceChildren();
    $('status').textContent=generate?'正在提交本页整理…':'正在查找已有讲稿…';
    stoppedAt=Date.now()+190000;
    async function readState(state){
      if(!sameScope())return;
      remember(input,style,state);
      renderRailStatus();
      if(!still())return;
      renderVersions();
      const current=records(page)?.get(picked);
      const completed=state.state!=='complete'&&current?.state==='complete'&&cachedNote(current.id);
      if(completed){renderNote(completed);return;}
      renderNote(state);
      if(state.state!=='running')return;
      if(Date.now()>stoppedAt){$('status').textContent='整理仍在后台进行，可重新打开 AI 整理稿查询。';return;}
      timer=setTimeout(async()=>{
        try{await readState(await readNoteStatuses([state.id])[0]);}
        catch(error){failure(error);}
      },1600);
    }
    async function failure(error){
      if(generate&&sameScope()&&records(page)?.get(picked)?.state==='running'&&!records(page)?.get(picked)?.id){
        remember(input,style,{state:'failed',error:error.message});
        renderVersions();
        renderRailStatus();
      }
      if(!still())return;
      $('content').replaceChildren();
      $('status').textContent=error.message;
      if(error.code==='storm_preset_changed'){
        try{
          await loadStyles(true);
          if(!still())return;
          renderVersions();
          const updated=styles.find(item=>item.preset?.scope===style.preset?.scope&&item.preset?.id===style.preset?.id);
          if(updated&&updated.key!==picked){
            if(automaticVersion)openNotes(updated.key);
            else chooseStyle(updated.key);
            return;
          }
        }catch{}
        if(still())action('选择普通整理',()=>chooseStyle('standard'));
      }else if(records(page)?.get(picked)?.state==='failed'){
        renderNote({state:'failed',error:error.message});
      }else action('查询本页整理稿',()=>void requestNote(false));
    }
    try{
      if(saved?.id&&(!generate||saved.state==='running')){
        const result=await readNoteStatuses([saved.id])[0];
        if(result.state!=='missing'){await readState(result);return;}
        if(!still())return;
        forgetVersion(input,saved);
        renderVersions();
        renderRailStatus();
      }
      if(!styleFor(picked)){renderNote({state:'missing',error:'此版本的提示词已停用，可浏览仍保存的历史稿件。'});return;}
      const terms=await pageTerms(page);
      if(!sameScope()||!generate&&!still())return;
      if(!matchesInput(sourcePage(page,latestPageData()),inputKey)){
        if(still())update();
        return;
      }
      if(generate){
        remember(input,style,{state:'running'});
        renderVersions();
        renderRailStatus();
        if(still())renderNote({state:'running'});
      }
      await readState(await gateway.storm.note({...input,terms,generate,preset:style.preset,format:style.format}));
    }catch(error){failure(error);}
  }
  function changeMode(value,generate=false){
    mode=value;
    viewKey=pageViewKey(viewPage);
    if(mode!=='raw')noteMode=mode;
    cancelTranslations();
    resetRequest();
    $('raw').setAttribute('aria-pressed',String(mode==='raw'));
    $('ai').setAttribute('aria-pressed',String(mode!=='raw'));
    $('content').scrollTop=0;
    renderVersions();
    renderRailStatus();
    if(mode!=='raw')void requestNote(generate);
    else{
      $('content').replaceChildren();
      renderRaw();
    }
    scheduleNotePrefetch();
  }
  function resetWheel(){
    cancelAnimationFrame(wheelFrame);
    wheelFrame=0;
    wheelDistance=0;
    wheelAt=-Infinity;
  }
  function pick(index,fromWheel=false){
    if(!fromWheel)resetWheel();
    if(!pageNow())return;
    if(index<0||index>=data.pages.length||index===selected&&originalView===null){centerIndexPage();return;}
    pendingBookmark=null;
    selected=index;
    originalView=null;
    viewKey='';
    update(true);
  }
  function candidates(style){
    return data?.pages.filter(page=>page.cues.length&&!['complete','running'].includes(records(page)?.get(style.key)?.state))||[];
  }
  function renderBatch(){
    const status=$('batch-status');
    const select=$('batch-prompt');
    if(!batch)fillStyleSelect(select);
    const style=styleFor(select.value)||standardStyle;
    const eligible=candidates(style), current=data?.pages[selected];
    const include=$('batch-include-current');
    $('batch-current').hidden=!!batch||!!batchSetup||!eligible.includes(current);
    batchPlan=batch||batchSetup||!batchDialog.open?null:{style,pages:eligible.filter(page=>include.checked||page!==current)};
    const count=batchPlan?.pages.length||0;
    const waiting=data?.pages.filter(page=>!page.cues.length).length||0;
    const estimate=count?'准备整理 '+count+' 页。最多使用 '+count+' 次 AI 问答额度。':
      eligible.length?'当前页已排除，暂无其他待整理页。':
      data?.pages.some(page=>page.cues.length)?'当前提示词下，暂无需要提交的页面。':'等学校字幕与课件匹配后可以开始整理。';
    const unmatched=waiting?'另有 '+waiting+' 页暂未匹配到原字幕，匹配后可整理。':'';
    const message=batchSetup?(slideScan?'正在比较相邻 PPT 并读取已有讲稿…':'正在读取提示词和已有讲稿…'):
      batch?batchMessage:[batchMessage,batchNotice,estimate,unmatched].filter(Boolean).join('\n');
    if(status.textContent!==message)status.textContent=message;
    renderVersions();
    select.disabled=!!batch||!!batchSetup;
    $('batch-start').disabled=!count;
    $('batch-stop').hidden=!batch;
    $('batch-activity').hidden=!batch;
    $('batch-close').textContent=batch?'收起':'关闭';
    $('batch-label').textContent=batch?'批量整理 '+batch.done+' / '+batch.total:batchLabel;
    $('close').title=batch?'返回普通回放后，本次批量整理会继续进行。':'';
    updateCourseStart();
  }
  let batchTrigger=null;
  async function openBatch(trigger=$('batch')){
    if(!account){close();gateway.openAccount();return;}
    if(batchDialog.open)return;
    batchTrigger=trigger;
    if(batch){
      batchDialog.showModal();
      renderBatch();
      return;
    }
    const request={owner:account,route:routeKey};
    batchSetup=request;
    batchNotice='';
    $('batch-include-current').checked=true;
    batchDialog.showModal();
    renderBatch();
    const saved=async()=>{
      await slideScan?.promise;
      return refreshVersions();
    };
    const [catalog,savedVersions,grouped]=await Promise.allSettled([loadStyles(true),saved(),gateway.storm.grouped()]);
    if(batchSetup!==request||!batchDialog.open||request.owner!==gateway.credential()||request.route!==routeKey)return;
    batchSetup=null;
    groupedSupported=grouped.status==='fulfilled'&&!!grouped.value;
    batchNotice=[
      catalog.status==='rejected'?'暂时无法更新提示词。请核对已加载的选项。':'',
      savedVersions.value===false?'已有讲稿暂时无法核对，待整理页数可能偏多。':'',
    ].filter(Boolean).join(' ');
    const select=$('batch-prompt');
    fillStyleSelect(select);
    select.value=standardStyle.key;
    renderBatch();
  }
  function finishBatchQueue(work,message){
    const current=pageNow(), queued=queuedFor(current)&&mode===work.style.key;
    for(const [index,key] of work.queue){
      const page=data.pages.find(page=>page.index===index);
      if(!matchesInput(page,key)||records(page)?.get(work.style.key)?.state==='running')continue;
      remember(pageInput(page,work.course),work.style,{state:'paused',error:message});
    }
    batch=null;
    if(opened&&rangesChanged)update();
    if(opened&&queued){
      const record=records(current)?.get(mode);
      if(record?.state==='paused')renderNote(record);
    }
  }
  function stopBatch(){
    if(!batch)return;
    batch.cancelled=true;
    batchMessage='已停止发送剩余页。已发送的稿件仍会处理。';
    finishBatchQueue(batch,batchMessage);
    renderBatch();
    renderRailStatus();
  }
  async function startBatch(){
    if(!batchDialog.open||!batchPlan||account!==gateway.credential())return;
    const {style,pages}=batchPlan;
    if(!pages.length)return;
    const work={course,account,style,route:routeKey,total:pages.length,done:0,failed:0,skipped:0,size:groupedSupported?maxBatchPages:1,
      queue:new Map(pages.map(page=>[page.index,pageKey(pageInput(page))])),cancelled:false};
    batch=work;
    batchMessage='正在准备本次整理…';
    if(mode!=='raw'&&automaticVersion&&queuedFor(pageNow())){
      automaticVersion=false;
      changeMode(style.key);
    }
    renderRailStatus();
    renderBatch();
    const own=()=>work.route===routeKey&&work.account===account&&account===gateway.credential();
    const active=()=>batch===work&&own()&&!work.cancelled;
    function rememberBatch(input,state,page){
      if(!own())return;
      const prior=records(page)?.get(style.key);
      remember(input,style,state);
      renderRailStatus();
      if(opened&&pageNow()?.index===page.index&&pageKey(pageInput(pageNow()))===pageKey(input)){
        renderVersions();
        if(mode===style.key&&prior?.state!==state.state&&prior?.state!=='complete'&&
          (state.state!=='complete'||state.note))renderNote(state);
      }
      if(opened)updateCourseStart();
    }
    async function processGroup(entries){
      if(!active())return;
      const current=latestPageData();
      const group=entries.filter(({page,input})=>{
        const latest=current?.pages.find(item=>item.index===page.index);
        if(matchesInput(latest,pageKey(input)))return true;
        work.queue.delete(page.index);
        ++work.skipped;
        ++work.done;
        return false;
      });
      if(group.length!==entries.length){
        if(opened)update();
        renderRailStatus();
        renderBatch();
      }
      if(!group.length)return;
      const splitErrors=['storm_group_too_long','storm_input_too_long','storm_input','quota_exhausted'];
      const {page,input,terms}=group[0];
      batchMessage='正在提交 '+group.length+' 页，已处理 '+work.done+' / '+work.total+' 页。';
      renderBatch();
      try{
        const payload={lesson:work.course,preset:style.preset,format:style.format,
          pages:group.map(entry=>({page:entry.input.page,cues:entry.input.cues,terms:entry.terms}))};
        if(group.length>1&&JSON.stringify(payload).length>9500)
          throw Object.assign(Error('这组字幕较长，正在拆分。'),{code:'storm_group_too_long'});
        if(group.length===1&&(input.cues.length>500||JSON.stringify(payload).length>36000))
          throw Object.assign(Error('本页原字幕超出单次整理长度。'),{code:'storm_input_too_long'});
        const states=group.length===1
          ?[await gateway.storm.note({...input,terms,generate:true,preset:style.preset,format:style.format})]
          :await gateway.storm.batch(payload);
        if(!Array.isArray(states)||states.length!==group.length)throw Error('没有收到完整的整理状态，可重新打开后查询。');
        for(let index=0;index<group.length;index++){
          const entry=group[index];
          work.queue.delete(entry.page.index);
          rememberBatch(entry.input,states[index],entry.page);
        }
        if(active()&&states.some(state=>state.state==='running')){
          batchMessage='正在整理 '+group.length+' 页，已处理 '+work.done+' / '+work.total+' 页。';
          renderBatch();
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
        const retry=[];
        states.forEach((state,index)=>{
          if(group.length>1&&state.state==='failed')retry.push(group[index]);
          else{
            work.done++;
            if(state.state!=='complete')work.failed++;
          }
        });
        for(const entry of retry){
          if(!active())return;
          await processGroup([entry]);
        }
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
          page, input:pageInput(page,work.course), terms:await pageTerms(page),
        })));
        await processGroup(group);
      }catch(error){
        stopReason=error.message;
        break;
      }
    }
    if(!active())return;
    finishBatchQueue(work,stopReason?'批量整理已暂停 · '+stopReason:'此页批量整理已结束，可继续整理。');
    batchMessage=(stopReason?'批量整理已暂停。'+stopReason+' ':'批量处理完成。')+
      '成功 '+(work.done-work.failed-work.skipped)+' 页，未完成 '+(work.total-work.done+work.failed)+' 页。'+
      (work.skipped?' '+work.skipped+' 页的字幕匹配发生变化，已跳过，可重新选择整理。':'');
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
        thumb.append(el('span','第 '+pageNumber(page)+' 页'),image);
        image.alt='';image.loading='lazy';image.src=(page.members?.at(-1)||page).slide.url;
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
  function centerIndexPage(button=indexRail.querySelector('[aria-current=page]')){
    if(!button)return;
    const style=getComputedStyle(indexRail), horizontal=style.flexDirection==='row';
    const start=horizontal?'left':'top', end=horizontal?'right':'bottom', size=horizontal?'width':'height';
    const viewport=horizontal?indexRail.clientWidth:indexRail.clientHeight;
    const rail=indexRail.getBoundingClientRect(), page=button.getBoundingClientRect();
    const inset=horizontal?indexRail.clientLeft:indexRail.clientTop;
    const offset=page[start]+page[size]/2-(rail[start]+inset+viewport/2);
    indexRail.scrollBy({left:horizontal?offset:0,top:horizontal?0:offset,behavior:'instant'});
  }
  function pageViewKey(identity){
    const issue=captionIssue(pageNow());
    return mode==='raw'?JSON.stringify([identity,linesNow(),data.unassigned,issue]):
      JSON.stringify([identity,issue,pageNow()?.cues.map(line=>line.text)]);
  }
  const originalSelect=$('original-page');
  originalSelect.onchange=()=>{
    originalView=originalSelect.value===''?null:Number(originalSelect.value);
    update(true);
  };
  function renderOriginalSelect(group){
    originalSelect.hidden=!group?.members;
    if(originalSelect.hidden)return;
    const label=pageNumber(group);
    if(originalSelect.dataset.range!==label){
      const whole=el('option','整组 '+label+' 页');
      whole.value='';
      originalSelect.replaceChildren(whole,...group.members.map(member=>{
        const option=el('option','原第 '+pageNumber(member)+' 页');
        option.value=member.index;
        return option;
      }));
      originalSelect.dataset.range=label;
    }
    originalSelect.value=group.members.some(page=>page.index===originalView)?String(originalView):'';
  }
  function update(force=false){
    const snapshot=read();
    const keyForRoute=scopeKey(snapshot);
    if(routeKey!==keyForRoute){
      if(routeKey){
        close(false);
        course='';source=null;data=null;selected=0;mode='standard';noteMode='standard';viewKey='';viewPage='';railKey='';versionKey='';batchMessage='';
        originalView=null;scanKey=null;slideRanges=[];rangesChanged=false;
        automaticVersion=true;
        preferredVersion=null;
        selectedVersions.clear();
        versions.clear();
        pageHashes.clear();
        clearNoteCache();
      }
      routeKey=keyForRoute;
    }
    entry.hidden=!snapshot.eligible||opened;
    if(snapshot.eligible&&!opened&&(!entry.isConnected||!headerAttached&&performance.now()>=nextHeaderCheck)){
      headerAttached=placeReplayEntry(doc,entry);
      entry.toggleAttribute('data-in-header',headerAttached);
      nextHeaderCheck=performance.now()+1000;
    }
    if(!opened&&snapshot.eligible&&(pendingOpen||savedMode()===routeKey)){
      pendingOpen=false;
      show();
      globalThis.ZYStormEntry?.finish();
      return;
    }
    if(!opened){
      if(batch&&batch.account!==gateway.credential())stopBatch();
      return;
    }
    course=snapshot.course;
    updateSync(snapshot);
    if(video!==snapshot.video){
      video?.removeEventListener('play',quiet,true);
      video=snapshot.video;
      video?.addEventListener('play',quiet,true);
    }
    if(video&&!video.paused)video.pause();
    const previousAccount=account;
    account=gateway.credential();
    if(previousAccount!==account){
      batchSetup=batchPlan=null;
      if(batchDialog.open)batchDialog.close();
      if($('rewrite-dialog').open)$('rewrite-dialog').close();
      if(deleteDialog.open)deleteDialog.close();
      stopBatch();
      versions.clear();versionKey='';versionRequest=null;catalogRequest=null;catalogLoaded=false;styles=[standardStyle];batchMessage='';groupedSupported=false;
      clearNoteCache();
      noteMode='standard';
      automaticVersion=true;
      preferredVersion=null;
      selectedVersions.clear();
      if(mode!=='raw')mode='standard';
    }
    if(account&&!catalogLoaded&&previousAccount!==account)void loadStyles()?.catch(()=>{});
    if(!batch&&account&&performance.now()>=nextVersionCheck){
      nextVersionCheck=performance.now()+4000;
      if([...versions.values()].some(items=>[...items.values()].some(item=>item.state==='running')))void refreshVersions(true);
    }
    scanSlides(snapshot);
    const sourceChanged=rangesChanged||!sameSources(snapshot,source);
    if(sourceChanged){
      let index=pageNow()?.index??0;
      data=groupPages(snapshot.slides,snapshot.cues,snapshot.videoTime,snapshot.pptOffset,slideRanges);
      source=snapshot;
      rangesChanged=false;
      if(pendingBookmark&&data.originals.length){
        const restored=bookmarkIndex(data.originals,pendingBookmark);
        if(restored>=0){
          index=restored;
          originalView=pendingBookmark.original?restored:null;
          pendingBookmark=null;
        }
      }
      selected=Math.max(0,data.pages.findLastIndex(page=>page.index<=index));
    }
    if(!sourceChanged&&!force&&previousAccount===account)return;
    const group=data.pages[selected], page=pageNow(), pageIdentity=JSON.stringify(page?slideBookmark(page):null);
    pptView.setPage(snapshot.course,page?pageIdentity:'');
    const samePage=pageIdentity===viewPage;
    if(!samePage){
      automaticVersion=!selectedVersions.has(pageIdentity);
      noteMode=noteModeFor(page,pageIdentity);
      if(mode!=='raw')mode=noteMode;
    }
    const key=pageViewKey(pageIdentity);
    const courseTitle=$('course');
    courseTitle.textContent=courseTitle.title=snapshot.title;
    courseTitle.hidden=!snapshot.title;
    $('page').textContent=page?pageNumber(page)+' / '+data.originals.length:'暂无 PPT';
    renderOriginalSelect(group);
    $('previous').disabled=!page||selected===0;
    $('next').disabled=!page||selected===data.pages.length-1;
    savePosition();
    $('ask').disabled=!page||!openQuestion;
    const issue=captionIssue(page);
    $('rewrite').disabled=!!issue;
    $('rewrite').title=issue||'AI 改写';
    if(!samePage)$('versions').open=false;
    if((!samePage||issue)&&$('rewrite-dialog').open)$('rewrite-dialog').close();
    renderVersions();
    $('page-match').textContent=!page?'正在等待读取 PPT。':page.start===null?'本页缺少 PPT 切页时间。':
      (page.members?'第 '+pageNumber(page)+' 页':'本页')+'从 '+captionTime(page.start)+' 开始，已分配 '+page.cues.length+' 条原字幕。';
    const indexKey=JSON.stringify([snapshot.signature,snapshot.pptOffset,slideRanges]);
    if(indexKey!==railKey){
      railKey=indexKey;
      indexRail.replaceChildren(...data.pages.map((item,index)=>{
        const button=el('button',pageNumber(item).padStart(2,'0'));
        button.type='button';button.dataset.pageIndex=index;
        button.toggleAttribute('data-merged',!!item.members);
        button.onclick=()=>pick(index);
        return button;
      }));
    }
    const previousButton=indexRail.querySelector('[aria-current=page]');
    const currentButton=indexRail.children[selected];
    if(currentButton!==previousButton){
      previousButton?.removeAttribute('aria-current');
      currentButton?.setAttribute('aria-current','page');
      if(currentButton)centerIndexPage(currentButton);
    }
    renderRailStatus();
    void refreshVersions();
    updateCourseStart();
    if(batchDialog.open&&!batch)renderBatch();
    if(!$('previews').hidden)fillPreviews();
    const image=$('image'), imagePage=page?.members?.at(-1)||page, url=imagePage?.slide.url||'';
    if(url)image.alt='PPT 第 '+pageNumber(imagePage)+' 页';
    if(url!==lastImage||!image.getAttribute('src')&&url){
      lastImage=url;
      image.hidden=!url;
      $('image-empty').hidden=!!url;
      $('image-empty').textContent='等待学校 PPT 画面';
      if(url)image.src=url;
      else image.removeAttribute('src');
    }
    const keepView=samePage&&previousAccount===account&&!force;
    viewPage=pageIdentity;
    if(mode!=='raw'&&keepView&&key===viewKey){
      const lines=new Map(linesNow().map(line=>[line.key,line]));
      for(const block of $('content').querySelectorAll('.storm-line')){
        const line=lines.get(block.dataset.cue);
        if(line)updateCaptionLine(block,line);
      }
      return;
    }
    if(keepView&&key===viewKey)return;
    viewKey=key;
    if(mode==='raw'&&keepView)renderRaw();
    else changeMode(mode);
  }
  function quiet(event){if(opened)event.currentTarget.pause();}
  $('image').hidden=true;
  $('image-empty').textContent='等待学校 PPT 画面';
  $('image').onerror=()=>{$('image').hidden=true;$('image-empty').hidden=false;$('image-empty').textContent='PPT 图片暂不可用，请刷新页面后重试。';};
  $('image').onload=()=>{$('image').hidden=false;$('image-empty').hidden=true;};
  entry.onclick=show;
  entry.style.cssText='appearance:none;display:inline-flex;align-items:center;vertical-align:middle;margin-inline:10px;padding:3px 10px;height:28px;border:1px solid #839fc9;border-radius:6px;color:#fff;background:#284f89;font:600 13px/1 system-ui,sans-serif;white-space:nowrap;cursor:pointer';
  const entryStyle=el('style','#storm-open[hidden]{display:none!important} #storm-open{position:fixed;top:8px;right:clamp(10px,14vw,225px);z-index:2147483645} #storm-open[data-in-header]{position:static}');
  doc.head.append(entryStyle);
  $('close').onclick=()=>close();
  $('previous').onclick=()=>pick(selected-1);
  $('next').onclick=()=>pick(selected+1);
  $('raw').onclick=()=>openNotes('raw');
  $('ai').onclick=()=>{if(mode==='raw')openNotes(automaticVersion?noteModeFor(pageNow(),viewPage):noteMode);};
  $('rewrite').onclick=()=>void openRewrite();
  $('rewrite-prompt').onchange=updateRewriteAction;
  $('rewrite-close').onclick=()=>$('rewrite-dialog').close();
  $('rewrite-start').onclick=()=>{
    if(captionIssue(pageNow()))return;
    const style=styleFor($('rewrite-prompt').value);
    if(!style)return;
    const existing=updateRewriteAction();
    $('rewrite-dialog').close();
    chooseStyle(style.key,!existing);
  };
  doc.addEventListener('pointerdown',event=>{
    const details=$('versions');
    if(details.open&&!event.composedPath().includes(details))details.open=false;
  });
  $('ask').onclick=()=>showQuestion($('ask'));
  $('batch').onclick=()=>void openBatch();
  $('batch-prompt').onchange=()=>{batchMessage='';renderBatch();};
  $('batch-include-current').onchange=renderBatch;
  $('batch-start').onclick=()=>void startBatch();
  $('batch-stop').onclick=stopBatch;
  $('batch-close').onclick=()=>batchDialog.close();
  batchDialog.addEventListener('close',()=>{
    if(opened)(batchTrigger?.getClientRects().length?batchTrigger:$('batch')).focus({preventScroll:true});
    batchTrigger=null;
  });
  const preview=$('previews');
  new ResizeObserver(()=>{if(opened)centerIndexPage();}).observe(indexRail);
  function hidePreviewSoon(){
    clearTimeout(previewTimer);
    previewTimer=setTimeout(()=>{preview.hidden=true;},250);
  }
  indexRail.onpointerenter=()=>{clearTimeout(previewTimer);fillPreviews();};
  indexRail.onpointerleave=hidePreviewSoon;
  indexRail.onscroll=()=>{if(!preview.hidden)fillPreviews();};
  preview.onpointerenter=()=>clearTimeout(previewTimer);
  preview.onpointerleave=hidePreviewSoon;
  const ppt=$('ppt');
  ppt.addEventListener('pointerleave',resetWheel);
  ppt.addEventListener('wheel',event=>{
    const unit=event.deltaMode;
    const {deltaX,deltaY}=event;
    if(!opened||!pageNow()||event.ctrlKey||event.metaKey||Math.abs(deltaY)<=Math.abs(deltaX))return;
    event.preventDefault();
    const distance=deltaY*(unit===1?wheelPageDistance/3:unit===2?wheelPageDistance:1);
    const now=performance.now();
    if(now-wheelAt>wheelGestureGap||wheelDistance*distance<0)wheelDistance=0;
    wheelAt=now;
    wheelDistance+=distance;
    if(wheelFrame||Math.abs(wheelDistance)<wheelPageDistance)return;
    wheelFrame=requestAnimationFrame(()=>{
      wheelFrame=0;
      const pages=Math.trunc(wheelDistance/wheelPageDistance);
      wheelDistance%=wheelPageDistance;
      if(!pages||!pageNow())return;
      const last=data.pages.length-1;
      const target=Math.max(0,Math.min(last,selected+pages));
      if(target===0||target===last)wheelDistance=0;
      pick(target,true);
    });
  },{passive:false});
  // The assistant host stops keyboard events from bubbling to the classroom.
  doc.addEventListener('keydown',event=>{
    if(!opened||!pageNow()||event.defaultPrevented||event.isComposing||
      event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const {key}=event;
    if(key!=='ArrowUp'&&key!=='ArrowDown')return;
    if(batchDialog.open||$('rewrite-dialog').open||deleteDialog.open)return;
    const target=event.composedPath()[0];
    if(target!==doc.body&&target!==doc.documentElement&&!pane.contains(target))return;
    if(target.isContentEditable||target.closest?.('input,textarea,select,[role="textbox"],[role="combobox"],[role="listbox"],[role="slider"]'))return;
    event.preventDefault();
    pick(selected+(key==='ArrowUp'?-1:1));
  },true);
  doc.addEventListener('keydown',event=>{
    if(!opened||event.defaultPrevented||event.key!=='Tab'||event.altKey||event.ctrlKey||event.metaKey)return;
    const layers=['ai-learning','ai-questions','ai-capture-session','ai-selection-menu','ai-image-viewer','ai-crop',
      'ai-card-dialog-layer','settings-dialog','web-settings-dialog','gateway-guide','guide-image-viewer'];
    const dialog=[batchDialog,$('rewrite-dialog'),deleteDialog].find(item=>item.open);
    const scopes=dialog?[dialog]:[pane,...layers.map(id=>shadow.getElementById(id)).filter(Boolean)];
    const focusable=[...shadow.querySelectorAll('button,input,select,textarea,a[href],[tabindex],summary')].filter(node=>
      node.tabIndex>=0&&!node.matches(':disabled')&&node.getClientRects().length&&node.checkVisibility({visibilityProperty:true})&&
      scopes.some(scope=>scope.contains(node)));
    if(!focusable.length)return;
    const current=focusable.indexOf(shadow.activeElement);
    const next=current<0?(event.shiftKey?focusable.length-1:0):
      (current+(event.shiftKey?-1:1)+focusable.length)%focusable.length;
    event.preventDefault();
    focusable[next].focus();
  });
  doc.addEventListener('keydown',event=>{
    if(!opened||event.defaultPrevented||event.isComposing||event.key!=='Escape')return;
    if(['ai-image-viewer','ai-crop','ai-card-dialog-layer','settings-dialog'].some(id=>{
      const element=shadow.getElementById(id);
      return element&&!element.hidden;
    }))return;
    event.preventDefault();
    if(deleteDialog.open){if(!deleteTarget?.busy)deleteDialog.close();}
    else if($('batch-dialog').open)$('batch-dialog').close();
    else if($('rewrite-dialog').open)$('rewrite-dialog').close();
    else if($('versions').open){$('versions').open=false;$('versions-title').focus();}
    else if($('sync').open){$('sync').open=false;$('sync').querySelector('summary').focus();}
    else if(!preview.hidden)preview.hidden=true;
    else if(!closeAssistant?.())close();
    else if(!shadow.activeElement)$('ask').focus({preventScroll:true});
  });
  const extension=runtime();
  if(extension)void (globalThis.ZYStormEntry?.ready ?? extension.sendMessage({type:'zy-storm-entry',action:'consume'}).then(result=>result?.ok)).then(shouldOpen=>{
    if(!shouldOpen)return;
    pendingOpen=true;update();
  }).catch(()=>{});
  return {update,close,currentSlide,active:()=>opened};
}
root.ZYStormReading={groupPages,mount,mountTimetable,recordSample};
if(typeof module!=='undefined'&&module.exports)module.exports={...root.ZYStormReading,syncTargets};
})(typeof globalThis!=='undefined'?globalThis:this);
