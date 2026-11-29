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

function mountTimetable(){
  const extension=runtime();
  if(!extension || location.hostname!=='classroom.zju.edu.cn' || !/^\/(?:coursepage\/?)?$/.test(location.pathname))return;
  const selector='.personal_course_table .class_opt, .my-course-day-wrapper .day-type-list > div';
  const buttons=new WeakMap();
  const section=document.createElement('style');
  section.textContent='.zy-storm-timetable{display:inline-block;margin:3px 0 0 3px;padding:2px 6px;border:1px solid currentColor;border-radius:5px;background:#fff;color:#284d87;font:inherit;font-size:11px;font-weight:600;line-height:1.4;cursor:pointer;white-space:nowrap}';
  document.head.append(section);
  let timer, opening=false, sourcePath='', releaseTimer;
  function update(){
    if(opening && sourcePath!==location.pathname && /^\/living(?:room|page)\/?$/.test(location.pathname)){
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
        if(opening)return;
        opening=true;
        sourcePath=location.pathname;
        try{
          const response=await extension.sendMessage({type:'zy-storm-entry',action:'arm'});
          if(response?.ok && opening && card.isConnected){
            clearTimeout(releaseTimer);
            releaseTimer=setTimeout(()=>{opening=false;},12000);
            card.click();
            return;
          }
        }catch{}
        opening=false;
      };
      status.after(button);
      buttons.set(card,button);
    }
  }
  document.addEventListener('click',event=>{
    // A real click on the school's regular replay card supersedes a pending reading intent.
    if(!event.isTrusted || event.target.closest?.('.zy-storm-timetable'))return;
    if(event.target.closest?.(selector)){
      opening=false;
      void extension.sendMessage({type:'zy-storm-entry',action:'clear'}).catch(()=>{});
    }
  },true);
  new MutationObserver(()=>{
    clearTimeout(timer);
    timer=setTimeout(update,90);
  }).observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class']});
  update();
}

function mount({shadow, entry, read, gateway, getTerms, loadSources, prepareVideo, onClose}){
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
        <button type="button" data-storm="replay">回看本页视频</button>
        <button type="button" data-storm="close">返回普通回放</button>
      </div>
    </header>
    <div class="storm-grid">
      <nav aria-label="课件页码" class="storm-index" data-storm="index"></nav>
      <section class="storm-visual" aria-label="PPT 原图">
        <figure class="storm-ppt" data-storm="ppt"><img data-storm="image" alt=""><figcaption data-storm="image-empty"></figcaption></figure>
        <div class="storm-video" data-storm="video" hidden></div>
        <div class="storm-pager">
          <button type="button" data-storm="previous">上一页</button><span data-storm="page"></span><button type="button" data-storm="next">下一页</button>
          <button type="button" data-storm="video-close" hidden>收起视频</button>
          <button type="button" data-storm="sources">重读资料</button>
        </div>
      </section>
      <section class="storm-text">
        <div role="group" aria-label="讲稿版本" class="storm-tabs">
          <button type="button" data-storm="raw" aria-pressed="true">原字幕</button>
          <button type="button" data-storm="ai" aria-pressed="false">AI 整理稿</button>
        </div>
        <p class="storm-status" role="status" data-storm="status"></p>
        <div class="storm-content" data-storm="content"></div>
      </section>
    </div>`;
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
    #storm-reader .storm-visual,#storm-reader .storm-text{display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0}
    #storm-reader .storm-ppt{flex:1;min-height:0;padding:12px;display:grid;place-items:center;text-align:center;overflow:auto}
    #storm-reader .storm-ppt img{display:block;max-height:100%;max-width:100%;width:100%;height:100%;min-height:0;object-fit:contain}
    #storm-reader .storm-ppt figcaption{color:#435873}
    #storm-reader .storm-video{height:clamp(100px,30vh,280px);flex-shrink:0;pointer-events:none;outline:1px solid #a8b7cc}
    #storm-reader .storm-pager{padding:8px;justify-content:center}
    #storm-reader .storm-text{padding:14px;overflow:hidden}
    #storm-reader .storm-content{flex:1;min-height:0;overflow:auto;padding-right:4px;overflow-wrap:anywhere}
    #storm-reader .storm-content p{font:inherit;color:inherit;white-space:pre-wrap}
    #storm-reader .storm-status{font-size:13px;color:#405674}
    #storm-reader .storm-line{display:grid;grid-template-columns:max-content 1fr;gap:8px;padding:8px 0;border-bottom:1px solid #edf2f8;align-items:start}
    #storm-reader .storm-line button,#storm-reader .storm-reference{font-size:12px;font-variant-numeric:tabular-nums}
    #storm-reader .storm-reference{display:flex;gap:6px;flex-wrap:wrap;color:#506783;margin-top:7px}
    #storm-reader .storm-summary{background:#eff4ff;color:#193664;border-radius:9px;padding:13px;margin-bottom:12px}
    #storm-reader .storm-note{padding:8px 0;border-bottom:1px solid #edf2f8}
    #storm-reader .storm-note details{margin-top:5px;font-size:13px;color:#405674}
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
  let activeFocus=null;
  function restoreVideo(){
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
    if(placed && !placed.paused)placed.pause();
    restoreVideo();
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
  function showVideo(time){
    const current=read().video;
    const target=ZYClassroomMedia.seekTime(current,time);
    if(target===null){$('status').textContent='视频还没准备好定位，请稍候重试。';return;}
    if(placed!==current){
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
    try{
      current.currentTime=target;
      const playing=current.play();
      playing?.catch(()=>{if(opened&&placed===current)$('status').textContent='已定位，请点击小窗内的播放按钮。';});
      $('status').textContent='回看 '+captionTime(target);
    }catch{$('status').textContent='视频定位未完成，请重试。';}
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
    pane.hidden=true;
    resetRequest();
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
    activeFocus=shadow.activeElement||entry;
    nativePlaying=!!snapshot.video&&!snapshot.video.paused;
    pane.hidden=false;
    loadSources();
    update(true);
    $('close').focus();
  }
  function pageNow(){return data?.pages[selected];}
  function linesNow(){return pageNow()?.cues||data?.unassigned||[];}
  function timeButton(line){
    const button=el('button',captionTime(line.start));
    button.type='button';
    button.title='回听这句原声';
    button.onclick=()=>showVideo(line.start);
    return button;
  }
  function appendLines(target,lines){
    for(const line of lines){
      const block=el('div','','storm-line'),text=el('div');
      text.append(el('p',line.text));
      if(line.boundary)text.append(el('small','跨换页点','storm-boundary'));
      block.append(timeButton(line),text);
      target.append(block);
    }
  }
  function renderRaw(){
    const content=$('content');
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
  function renderNote(state){
    const content=$('content');
    content.replaceChildren();
    if(state.state==='complete'){
      const note=state.note, lines=linesNow(), box=el('section','','storm-summary');
      box.append(el('h3','老师这页讲了什么'),el('p',note.summary));
      content.append(box);
      for(const paragraph of note.paragraphs){
        const block=el('section','','storm-note');
        const related=paragraph.cues.map(index=>lines[index-1]).filter(Boolean);
        block.append(el('p',paragraph.text));
        if(related.length){
          const refs=el('details'), summary=el('summary','核对原字幕（'+related.length+'）');
          refs.append(summary);
          appendLines(refs,related);
          block.append(refs);
        }
        content.append(block);
      }
      $('status').textContent='AI 整理稿 · 可展开原句核对';
      return;
    }
    if(state.state==='running'){
      $('status').textContent='正在整理本页，可切回原字幕继续阅读。';
      content.append(el('p','正在提炼本页重点并整理老师讲述…'));
      return;
    }
    $('status').textContent=state.error||'整理成功占用 1 次 AI 问答额度。同一页已生成的稿件可直接复用。';
    content.append(el('p','AI 整理会发送本页原字幕和已识别的课件术语，整理稿可随时对照原句。'));
    action(state.state==='failed'?'重试整理本页':'整理本页',()=>void requestNote(true));
  }
  async function requestNote(generate){
    const page=pageNow(), lines=linesNow();
    const request=++generation;
    clearTimeout(timer);
    const still=()=>opened&&mode==='ai'&&request===generation&&account===gateway.credential();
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
    $('content').replaceChildren();
    $('status').textContent=generate?'正在提交本页整理…':'正在查找本页已有整理稿…';
    stoppedAt=Date.now()+190000;
    async function readState(state){
      if(!still())return;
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
      const terms=(await getTerms(page.slide, page.index)||'').slice(0,1600);
      if(!still())return;
      const input={lesson:course,page:String(page.index)+':'+String(page.slide.time),cues:lines.map(line=>line.text),terms,generate};
      await readState(await gateway.storm.note(input));
    }catch(error){failure(error);}
  }
  function changeMode(value){
    mode=value;
    resetRequest();
    $('raw').setAttribute('aria-pressed',String(mode==='raw'));
    $('ai').setAttribute('aria-pressed',String(mode==='ai'));
    $('content').scrollTop=0;
    if(mode==='ai')void requestNote(false);
    else{
      $('status').textContent=source?.cues.length?'学校原字幕 · 点时间可回听':'正在等待读取学校原字幕';
      renderRaw();
    }
  }
  function pick(index){
    selected=index;
    viewKey='';
    update(true);
  }
  function update(force=false){
    const snapshot=read();
    entry.hidden=!snapshot.eligible;
    if(course&&course!==snapshot.course){
      close(false);
      course='';source=null;data=null;selected=0;mode='raw';viewKey='';
    }
    if(pendingOpen&&snapshot.eligible){pendingOpen=false;show();return;}
    if(!opened)return;
    if(!snapshot.eligible){close(false);return;}
    course=snapshot.course;
    if(video!==snapshot.video){
      if(placed)hideVideo();
      video?.removeEventListener('play',quiet,true);
      video=snapshot.video;
      video?.addEventListener('play',quiet,true);
    }
    if(video && !placed && !video.paused)video.pause();
    if(placed)positionVideo();
    const previousAccount=account;
    account=gateway.credential();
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
    $('replay').textContent=page?.start==null?'回看本页视频':'回看本页视频 '+captionTime(page.start);
    $('index').replaceChildren(...data.pages.map(item=>{
      const button=el('button',String(item.index+1).padStart(2,'0'));
      button.type='button';button.title=item.start===null?'本页暂无切页时间':captionTime(item.start);
      if(item.index===selected)button.setAttribute('aria-current','page');
      button.onclick=()=>pick(item.index);
      return button;
    }));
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
  $('raw').onclick=()=>changeMode('raw');
  $('ai').onclick=()=>changeMode('ai');
  $('sources').onclick=()=>{const image=$('image');image.removeAttribute('src');loadSources();update(true);};
  $('replay').onclick=()=>{const page=pageNow();if(page?.start!=null)showVideo(page.start);};
  $('video-close').onclick=hideVideo;
  doc.addEventListener('keydown',event=>{if(opened&&event.key==='Escape'){event.preventDefault();close();}});
  const extension=runtime();
  if(extension)void extension.sendMessage({type:'zy-storm-entry',action:'consume'}).then(result=>{
    if(!result?.ok)return;
    pendingOpen=true;update();
  }).catch(()=>{});
  return {update,close,active:()=>opened,videoOpen:()=>!!placed};
}
root.ZYStormReading={groupPages,mount,mountTimetable};
if(typeof module!=='undefined'&&module.exports)module.exports=root.ZYStormReading;
})(typeof globalThis!=='undefined'?globalThis:this);
