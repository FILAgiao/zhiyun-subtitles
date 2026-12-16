/* School classroom DOM adapters shared by replay and live lessons. */
(function(root){
'use strict';
function isClassroom(page){
 return page.hostname==='interactivemeta.cmc.zju.edu.cn'||!!root.ZYClassroomSites.classroomPath(page)||root.ZYClassroomSites.isInteractiveLesson(page);
}
function voicePane(){
 // studentsrs keeps an empty tab shell beside its actual live caption list.
 // Limit this fallback to that pair: an empty replay caption list must not
 // fall through to the separate transform-wrapper search results.
 const replay=document.querySelector('#pane-voice'),live=document.querySelector('.trans-contain');
 if(replay&&!replay.querySelector('.trans-item')&&live?.querySelector('.trans-item'))return live;
 return replay||document.querySelector(':is(.spoken-language-body,.spoken-language-body-new) .voice-body_wrap')||document.querySelector('.transform-wrapper .trans-list_wrap')||live;
}
function voiceContent(element,parseTime){
 return [...(element?.querySelectorAll('.trans-item')||[])].map(row=>{
  const lines=row.querySelector('.trans-lan')?.children;
  // The shared livingroom/livingpage replay component renders the time as a
  // sibling before the text card. Only accept that immediate time element;
  // walking farther back would assign another caption's time to untimed rows.
  const previous=row.previousElementSibling;
  const time=row.querySelector('.item-title,.item-time')||(previous?.matches('.item-title,.item-time')?previous:null);
  return {element:row,start:parseTime(time?.textContent||''),original:(row.querySelector('.item-origin')?.textContent||lines?.[0]?.textContent||'').trim(),translation:(row.querySelector('[class*="item-tanslate-"]')?.textContent||lines?.[1]?.textContent||'').trim()};
 }).filter(row=>row.original);
}
function voiceRows(element,parseTime){return voiceContent(element,parseTime).filter(row=>Number.isFinite(row.start)).map(({element,...row})=>row);}
function liveTranscriptPane(){return root.ZYClassroomSites.classroomPath(location)?document.querySelector(':is(.spoken-language-body,.spoken-language-body-new) > .live-spoken-body'):null;}
function liveTranscriptRows(element){
 return [...(element?.querySelectorAll(':scope > .video-trans-item > p')||[])].map(text=>({element:text.parentElement,original:text.textContent.trim(),translation:''})).filter(row=>row.original);
}
function isLivingroomLiveVideo(video){return video?.id==='cmc_player_video'&&!!root.ZYClassroomSites.classroomPath(location)&&!!document.querySelector('.header-status-living');}
const imageSelector='#pane-ppt img,.note-ppt_item img,.ppt-section-wrapper .ppt-item-wrapper img';
function imageURL(image){
 for(const raw of [image.getAttribute('data-src'),image.getAttribute('data-original'),image.currentSrc,image.getAttribute('src')]){
  if(!raw || (['loading','error'].includes(image.getAttribute('lazy')) && raw!==image.getAttribute('data-src') && raw!==image.getAttribute('data-original')))continue;try{const url=new URL(raw,document.baseURI);if(/^https?:$/.test(url.protocol))return url.href;}catch{}
 }return '';
}
function imageKey(url){try{const u=new URL(url);return u.origin+u.pathname.replace(/\/s_([^/]+)$/,'/$1');}catch{return url;}}
function slides(parseTime){
 const replayPane=document.querySelector('#pane-ppt'),list=document.querySelector('.note-scroll_body');
 const replayRows=[...(replayPane?.querySelectorAll('img')||[])].filter(image=>imageURL(image));
 // An empty/placeholder tab is not a replay PPT source. Live note images and
 // the current thumbnail remain available even while that tab shell exists.
 const replay=replayRows.length?replayPane:null;
 const thumbnail=[...document.querySelectorAll('.student-list .video-item')].find(card=>card.querySelector('.tag span')?.textContent.trim()==='PPT')?.querySelector('img');
 const current=[document.querySelector('.ppt-section-wrapper .ppt-item-wrapper img'),thumbnail].find(image=>image&&imageURL(image));
 const images=[...new Set([...document.querySelectorAll(imageSelector),current].filter(Boolean))],full=current?imageURL(current):'',entries=[];
 const rows=replay?replayRows:[...document.querySelectorAll('.note-ppt_item img')];
 for(const image of rows){let url=imageURL(image);if(!url)continue;if(full&&imageKey(url)===imageKey(full))url=full;
  const card=image.closest('.tab-ppt,.note-ppt_item');entries.push({url,time:['.time','.ppt_time','.ppt_order'].map(selector=>parseTime(card?.querySelector(selector)?.textContent||'')).find(Number.isFinite)??NaN,image});
 }
 let activeIndex=-1;
 if(full){activeIndex=entries.findIndex(e=>imageKey(e.url)===imageKey(full));if(activeIndex<0&&!replay){activeIndex=entries.length;entries.push({url:full,time:null,image:current});}}
 if(activeIndex<0&&!replay)activeIndex=entries.findIndex(e=>{const mask=e.image.closest('.note-ppt_item')?.querySelector('.ppt_mask');return mask&&getComputedStyle(mask).display==='none';});
 return{element:replay||list||current?.parentElement||replayPane||null,items:images,entries,activeIndex,signature:JSON.stringify(entries.map(e=>[e.url,e.time]))};
}
function isStudentLiveVideo(video){
 if(!root.ZYClassroomSites.isStudentStream(location))return false;
 const stream=video.closest('#stream-list-wrapper');
 return !!video.srcObject||!!stream&&getComputedStyle(stream).display!=='none';
}
function isLive(video){
 if(!video)return false;
 const route=location.hash+location.pathname;
 return isLivingroomLiveVideo(video)||/(?:^|[\/#?&=])live(?:[\/?&=]|$)/i.test(route)||!!video.srcObject||isStudentLiveVideo(video)||(!Number.isFinite(video.duration)&&!!video.closest('.player-wrapper'));
}
// Paid OCR and reminders require positive classroom evidence. isLive also
// supplies a player fallback while replay metadata is loading.
function classroomMode(video,localPlayback=false){
 if(!video)return '';
 if(localPlayback)return 'replay';
 const classroom=root.ZYClassroomSites.classroomPath(location);
 if(classroom){
  if(document.querySelector('.header-status-living'))return isLivingroomLiveVideo(video)?'live':'';
  if(video.id==='cmc_player_video'&&document.querySelector('.header-status-video'))return 'replay';
  if(classroom==='/livingpage')return 'replay';
 }else if(root.ZYClassroomSites.isInteractive(location)){
  if(/^#\/live(?:[/?]|$)/i.test(location.hash))return 'live';
  if(isStudentLiveVideo(video))return 'live';
 }
 return Number.isFinite(video.duration)&&video.duration>0?'replay':'';
}
function timeline(video,live=isLive(video)){
 const ranges=[];
 if(live){try{for(let i=0;i<video.seekable.length;i++){const start=video.seekable.start(i),end=video.seekable.end(i);if(Number.isFinite(start)&&Number.isFinite(end)&&end>start)ranges.push([start,end]);}}catch{}}
 else if(Number.isFinite(video?.duration)&&video.duration>0)ranges.push([0,video.duration]);
 return{live,ranges,start:ranges[0]?.[0]||0,end:ranges.at(-1)?.[1]||0};
}
function seekTime(video,time){
 if(!Number.isFinite(time))return null;const {ranges}=timeline(video);if(!ranges.length)return null;
 let closest=null,distance=Infinity;
 for(const [start,end] of ranges){const value=Math.max(start,Math.min(Math.max(start,end-.05),time)),d=Math.abs(value-time);if(d<distance){closest=value;distance=d;}}
 return closest;
}
function pairedLayout(bounds,videoRatio=16/9,slideRatio=4/3){
 const {left,top,width,height}=bounds;
 const gap=Math.min(12,width*.02), usableHeight=height-Math.min(96,height*.18);
 // In split view match the painted heights even for a 4:3 slide next to 16:9 video.
 const slideHeight=Math.min((width-gap)/(slideRatio+videoRatio),usableHeight);
 const slideWidth=slideHeight*slideRatio,videoWidth=slideHeight*videoRatio;
 const x=left+(width-slideWidth-gap-videoWidth)/2,center=top+usableHeight/2;
 return{slide:{left:x,top:center-slideHeight/2,width:slideWidth,height:slideHeight},
        video:{left:x+slideWidth+gap,top:center-slideHeight/2,width:videoWidth,height:slideHeight}};
}
function focusLayout(bounds,videoRatio,slideRatio){
 const {left,top,width,height}=bounds;
 const inset=Math.min(12,width*.025,height*.025);
 const gap=Math.min(24,width*.03);
 const rowWidth=width-2*inset-gap,usableHeight=height-2*inset;
 const captionSpace=Math.min(132,usableHeight*.3);
 const slideWidth=Math.min(rowWidth*.64,(usableHeight-captionSpace)*slideRatio);
 const videoWidth=Math.min(rowWidth*.36,usableHeight*.56*videoRatio);
 const videoHeight=videoWidth/videoRatio;
 return {
  slide:{left:left+inset,top:top+inset,width:slideWidth,height:slideWidth/slideRatio},
  video:{left:left+width-inset-videoWidth,top:top+height-inset-videoHeight,width:videoWidth,height:videoHeight}
 };
}
// A transformed live-player ancestor is the fixed containing block. Measure its
// actual scale and origin instead of treating its local CSS coordinates as screen coordinates.
function placeVideo(video,r){
 const values={position:'fixed',left:'0px',top:'0px',right:'auto',bottom:'auto',width:r.width+'px',height:r.height+'px',margin:'0','z-index':'20','object-fit':'contain',transform:'none',translate:'none',rotate:'none',scale:'none','box-sizing':'border-box','min-width':'0','min-height':'0','max-width':'none','max-height':'none'};
 for(const [key,value] of Object.entries(values))video.style.setProperty(key,value,'important');
 for(const side of ['top','right','bottom','left'])video.style.setProperty('padding-'+side,'0px','important');
 const origin=video.getBoundingClientRect(),sx=origin.width/r.width||1,sy=origin.height/r.height||1;
 video.style.setProperty('width',r.width/sx+'px','important');video.style.setProperty('height',r.height/sy+'px','important');
 video.style.setProperty('left',(r.left-origin.left)/sx+'px','important');video.style.setProperty('top',(r.top-origin.top)/sy+'px','important');
}
root.ZYClassroomMedia={isClassroom,voicePane,voiceContent,voiceRows,liveTranscriptPane,liveTranscriptRows,isLivingroomLiveVideo,slides,imageSelector,imageURL,isLive,classroomMode,timeline,seekTime,pairedLayout,focusLayout,placeVideo,videoStyleKeys:['width','height','margin','margin-left','margin-top','margin-right','margin-bottom','padding-top','padding-right','padding-bottom','padding-left','position','left','top','right','bottom','z-index','object-fit','transform','translate','rotate','scale','box-sizing','min-width','min-height','max-width','max-height']};
})(typeof globalThis!=='undefined'?globalThis:this);
