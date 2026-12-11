/* Learning workspace UI. Inlined into the installable userscript by build-userscript.cjs. */
(function(root){
'use strict';
const settingsCss=`
 #settings-dialog{z-index:90;pointer-events:auto;position:fixed;inset:0;display:grid;place-items:center;background:#291d1866;padding:20px}
 #settings-dialog[hidden],#settings-content>[hidden]{display:none!important}
 #settings-card{box-sizing:border-box;width:min(780px,100%);height:min(660px,calc(100dvh - 40px));display:flex;flex-direction:column;overflow:hidden;font-size:13px}
 #settings-card>header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none;padding:10px 18px 10px 22px;border-bottom:1px solid var(--zy-line);background:var(--zy-card)}
 #settings-title{margin:0;color:var(--zy-text);font-size:17px;letter-spacing:normal;line-height:1.35}
 #settings-close{display:grid;place-items:center;box-sizing:border-box;width:34px;height:34px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--zy-muted);font-size:17px;line-height:1}
 #settings-close:hover{background:var(--zy-soft);color:var(--zy-text)}
 #settings-layout{display:grid;grid-template-columns:164px minmax(0,1fr);min-height:0;flex:1}
 #settings-nav{padding:14px 10px;overflow:auto;border-right:1px solid var(--zy-line);background:var(--zy-bg)}
 .settings-nav-group+.settings-nav-group{margin-top:14px}
 .settings-nav-group>span{display:block;margin:0 9px 3px;color:var(--zy-muted);font-size:11px;font-weight:600}
 #settings-nav button{display:block;width:100%;margin:1px 0;padding:7px 10px;border:0;border-radius:8px;background:transparent;text-align:left;line-height:1.5}
 #settings-nav button:hover{background:var(--zy-soft)}
 #settings-nav button[aria-selected=true]{box-shadow:none}
 #settings-picker-label{display:none}
 #settings-content{min-width:0;padding:20px 24px;overflow:auto;overscroll-behavior:contain}
 #settings-content>section{min-width:0}
 #settings-content h4{margin:0 0 14px;color:var(--zy-text);font-size:21px;font-weight:650;line-height:1.35;letter-spacing:0}
 #settings-content .section{padding:10px 0}
 #settings-content input:not([type=checkbox]),#settings-content select{max-width:min(100%,280px)}
 #settings-content textarea{box-sizing:border-box;width:100%;min-height:75px;resize:vertical;padding:10px;border:1px solid var(--zy-line);border-radius:10px;font:inherit}
 #settings-content .settings-help{margin:9px 1px 16px;color:var(--zy-muted);font-size:12px}
 #settings-content .settings-fold,#settings-content #cache-batch{margin:12px 0 0;padding:0 12px;border:1px solid var(--zy-line);border-radius:12px;background:var(--zy-card)}
 #settings-content :is(.settings-fold,#cache-batch)>summary{display:list-item;padding:10px 0;cursor:pointer;color:var(--zy-text);font-weight:600}
 #settings-content :is(.settings-fold,#cache-batch)[open]{padding-bottom:10px}
 #settings-content .settings-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;margin:0;padding:10px 0}
 #settings-content .settings-row select{flex:0 1 230px;min-width:0;padding:6px;border:1px solid var(--zy-line);border-radius:8px;font:inherit}
 #settings-content .settings-row input[type=checkbox]{width:17px;height:17px;margin:0;flex:none}
 #settings-content .settings-row+.settings-row{border-top:1px solid var(--zy-line)}
 #settings-content .ai-prompt-row{min-width:0;display:flex;flex-wrap:wrap;gap:4px}
 #settings-content .ai-prompt-row>span{overflow-wrap:anywhere}
 #settings-content .ai-prompt-row button{padding:3px 6px;font-size:12px}
 @media(max-width:600px){
  #settings-dialog{padding:10px}#settings-card{height:calc(100dvh - 20px);border-radius:16px}
  #settings-card>header{padding:8px 12px 8px 14px}
  #settings-layout{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  #settings-nav{display:none}
  #settings-picker-label{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:0;padding:8px 14px;border-bottom:1px solid var(--zy-line);background:var(--zy-bg);color:var(--zy-muted);font-size:12px}
  #settings-picker{min-width:0;max-width:68%;margin:0;padding:5px 8px;border:1px solid var(--zy-line);border-radius:7px;font:inherit}
  #settings-content{padding:16px 14px}#settings-content h4{font-size:19px}
 }
 `;
function mountSettingsShell({shadow,tabs,onOpen=()=>{},onClose=()=>{}}){
 const doc=shadow.ownerDocument,$=id=>shadow.getElementById(id),style=doc.createElement('style');
 style.textContent=(globalThis.ZYWarmTheme?.css||'')+settingsCss;
 shadow.append(style);
 const wrapper=doc.createElement('div');
 wrapper.innerHTML='<div id="settings-dialog" hidden role="dialog" aria-modal="true" aria-labelledby="settings-title"><section id="settings-card"><header><h3 id="settings-title">设置</h3><button type="button" id="settings-close" aria-label="关闭设置">✕</button></header><div id="settings-layout"><nav id="settings-nav" role="tablist" aria-label="设置分类"></nav><label id="settings-picker-label">设置分类<select id="settings-picker"></select></label><div id="settings-content"></div></div></section></div>';
 shadow.append(...wrapper.childNodes);
 const nav=$('settings-nav'),picker=$('settings-picker'),content=$('settings-content'),groups=new Map(),buttons=[];
 for(const [id,title,group] of tabs){
  if(group&&!groups.has(group)){
   const list=doc.createElement('div'),label=doc.createElement('span'),options=doc.createElement('optgroup');
   list.className='settings-nav-group';list.setAttribute('role','group');list.setAttribute('aria-label',group);
   label.textContent=group;label.setAttribute('aria-hidden','true');list.append(label);nav.append(list);
   options.label=group;picker.append(options);groups.set(group,{list,options});
  }
  const panelId=id==='layout'?'settings-layout-panel':'settings-'+id;
  const button=doc.createElement('button');button.type='button';button.dataset.settings=id;button.id='settings-tab-'+id;
  button.setAttribute('role','tab');button.setAttribute('aria-controls',panelId);button.textContent=title;
  (groups.get(group)?.list||nav).append(button);buttons.push(button);
  const option=doc.createElement('option');option.value=id;option.textContent=title;(groups.get(group)?.options||picker).append(option);
  const panel=doc.createElement('section');panel.id=panelId;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);
  const heading=doc.createElement('h4');heading.textContent=title;panel.append(heading);content.append(panel);
 }
 let returnFocus=null,current='';
 function tab(name){
  if(!buttons.some(button=>button.dataset.settings===name))return;
  if(current!==name)content.scrollTop=0;
  current=name;picker.value=name;$('settings-title').textContent=name==='connection'?'我的学习账号':'设置';
  for(const button of buttons){const active=button.dataset.settings===name;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;$(button.getAttribute('aria-controls')).hidden=!active;}
 }
 const dialog=$('settings-dialog');
 function open(name){
  if(dialog.hidden)returnFocus=shadow.activeElement||doc.activeElement;
  if(name)tab(name);
  dialog.hidden=false;onOpen();$('settings-close').focus();
 }
 function close(){if(dialog.hidden)return;dialog.hidden=true;onClose();returnFocus?.focus?.();}
 $('settings-close').onclick=close;picker.onchange=()=>tab(picker.value);
 dialog.addEventListener('click',event=>{if(event.target===dialog)close();});
 dialog.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
  if(event.key==='Tab'){
   const controls=[...$('settings-card').querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex="0"]')].filter(el=>!el.disabled&&el.getClientRects().length&&el.tabIndex>=0);
   const index=controls.indexOf(shadow.activeElement);
   if(event.shiftKey&&index<=0){event.preventDefault();controls.at(-1)?.focus();}
   else if(!event.shiftKey&&index===controls.length-1){event.preventDefault();controls[0]?.focus();}
  }
 });
 for(const button of buttons){
  button.onclick=()=>tab(button.dataset.settings);
  button.addEventListener('keydown',event=>{
   const step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
   if(!step)return;
   event.preventDefault();const next=buttons[(buttons.indexOf(button)+step+buttons.length)%buttons.length];tab(next.dataset.settings);next.focus();
  });
 }
 tab(tabs[0][0]);
 if(globalThis.ZY_CLIENT_TYPE==='chrome-extension')globalThis.ZYExtensionSettings={open};
 return {open,close,tab};
}
function makeCompactLauncherDraggable(launcher, getValue, setValue) {
 const doc=launcher.ownerDocument,win=doc.defaultView,positionKey='classroom-launcher-position-v1';
 const saved=getValue(positionKey,null);
 let position=Number.isFinite(saved?.x)&&Number.isFinite(saved?.y)?saved:null;
 let drag=null,suppressClick=false;
 launcher.title='按住拖动可移动课堂快捷入口';
 function place(x,y) {
  const box=launcher.getBoundingClientRect();
  if(!box.width||!box.height)return null;
  const left=Math.max(8,Math.min(x,win.innerWidth-box.width-8));
  const extra=launcher.hasAttribute('data-attendance')?40:0;
  const top=Math.max(8,Math.min(y,win.innerHeight-box.height-extra-8));
  const scale=box.width/parseFloat(win.getComputedStyle(launcher).width)||1;
  Object.assign(launcher.style,{left:left/scale+'px',top:top/scale+'px',right:'auto'});
  launcher.toggleAttribute('data-sync-notice-above',top+box.height+42>win.innerHeight);
  return {x:left,y:top};
 }
 function restorePosition() {
  if(position)place(position.x,position.y);
  else launcher.toggleAttribute('data-sync-notice-above',launcher.getBoundingClientRect().bottom+42>win.innerHeight);
 }
 launcher.addEventListener('pointerdown',event=>{
  if(event.button!==0||drag)return;
  suppressClick=false;
  const box=launcher.getBoundingClientRect();
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:box.left,top:box.top,moved:false};
  // Keep capture on the original button so a short press still clicks it.
  event.target.setPointerCapture(event.pointerId);
 });
 launcher.addEventListener('pointermove',event=>{
  if(drag?.id!==event.pointerId)return;
  const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<5)return;
  const moved=place(drag.left+dx,drag.top+dy);
  if(!moved)return;
  position=moved;
  drag.moved=true;
  launcher.dataset.dragging='true';
  event.preventDefault();
 });
 function finishDrag(event) {
  if(!drag||(event.pointerId!==undefined&&drag.id!==event.pointerId))return;
  suppressClick=drag.moved;
  drag=null;
  delete launcher.dataset.dragging;
  if(suppressClick)setValue(positionKey,position);
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])launcher.addEventListener(event,finishDrag);
 launcher.addEventListener('click',event=>{
  if(!suppressClick||event.detail===0)return;
  suppressClick=false;
  event.preventDefault();
  event.stopImmediatePropagation();
 },true);
 win.addEventListener('blur',finishDrag);
 win.addEventListener('resize',restorePosition);
 doc.addEventListener('fullscreenchange',restorePosition);
 launcher.addEventListener('zy-attendance-layout',restorePosition);
 new win.ResizeObserver(restorePosition).observe(launcher);
}
function mount({shadow,mascot,getValue=(_key,fallback)=>fallback,setValue=()=>{},capturePreferences}){
 const $=id=>shadow.getElementById(id),style=document.createElement('style');
 style.textContent=`
 :host{color:#233954;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;text-align:left;letter-spacing:normal}button{color:#214f81;border-color:#d8e4f0}button:hover{background:#edf4ff}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline-color:#347acd}
 #panel{background:#fffefa;border-color:#dfe7ef;width:350px;box-shadow:0 18px 64px #112e572b;border-radius:22px}#panel-head{background:linear-gradient(125deg,#eaf3ff 10%,#fff8dc);padding:16px 14px 14px;gap:9px}
 .mascot{background:#fff;border:1px solid #fff1b0;border-radius:14px;overflow:hidden;width:46px;height:46px}.mascot img{width:44px;height:44px;object-fit:contain}
 .subtitle{color:#5b7190;font-size:10px;white-space:nowrap}h3{color:#174d8c;font-size:18px;letter-spacing:.3px}.primary{background:#215da1;border-color:#215da1}.primary:hover{background:#174d8c}.section{border-color:#e0e9f4}p{color:#65778b;line-height:1.6}
 #settings-open,#collapse{padding:4px 5px;border:0;background:transparent;font-size:17px;min-width:26px}#settings-open{margin-left:auto}#collapse{margin-left:0}input[type=checkbox],progress{accent-color:#2969ad}
 #video-edit-box,#caption-edit-box{z-index:35}#compact{top:64px;min-width:110px;min-height:40px;padding:10px 16px;color:#215da1;background:#fff;border:1px solid #dce5ef;font:600 14px/20px "Segoe UI","Microsoft YaHei",sans-serif;white-space:nowrap;letter-spacing:normal}
 #panel-body{padding:2px 16px 7px}#study-caption{padding:9px 0 11px;border:0;display:grid;grid-template-columns:1fr auto;gap:0 10px;align-items:center}#study-caption>label{margin:0;justify-content:flex-start;gap:12px}#study-caption select{max-width:none;flex:1;background:#fff;border-color:#dce6f1;font-size:12px;padding:7px}#study-caption .study-switch{width:28px;justify-content:center}#enabled{width:17px;height:17px;margin:0}#translation-status{grid-column:1 / -1;font-size:10px;margin:5px 0 0;color:#667b92;line-height:1.45;max-height:29px;overflow:auto}#translation-status:empty{display:none}
 #study-actions{display:grid;grid-template-columns:1fr 92px;gap:8px}#study-actions button{padding:11px 9px;font-size:13px;font-weight:600;border-radius:12px}#ai-open{background:#215da1;color:#fff;border-color:#215da1;box-shadow:0 5px 13px #215da11c}#ai-open:hover{background:#164d8c}#ai-capture{background:#fff7db;border-color:#eee3bd;color:#6a5a2f}#study-tools{display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin:8px 0 5px}#study-tools button{background:transparent;border:0;padding:7px 2px;font-size:11px;white-space:nowrap;color:#4f6b89}#study-tools button:hover{background:#eef4fc}#study-cache{padding:8px 0 5px;border-top:1px solid #e3eaf1;border-bottom:0}#study-cache>summary{font-size:12px;color:#4f6b89;font-weight:500;padding:3px 0}#study-cache[open]>summary{margin-bottom:9px;color:#214f81}#cache-download{width:100%;background:#e9f2ff;border-color:#d2e3f8;font-weight:600}#study-cache p{font-size:11px}#settings-shortcut{margin-top:10px;width:100%;font-size:11px;background:transparent;border-style:dashed}#study-sync{border-top:1px solid #e3eaf1;padding:8px 0;font-size:12px}#study-sync summary{cursor:pointer;color:#214f81}#study-sync .section{border:0}#study-sync progress{width:100%}#study-sync input{width:80px}#study-sync p{font-size:11px}#study-tip{margin:0}#study-feedback{font-size:11px;line-height:1.5;color:#805f16;background:#fff5d6;padding:8px;border-radius:8px;margin:5px 0}
 #transcript{z-index:25;pointer-events:auto;position:fixed;right:16px;top:70px;bottom:86px;width:min(330px,35vw);display:flex;flex-direction:column;background:#f7fafff5;border:1px solid #d5e4f5;border-radius:18px;box-shadow:0 10px 36px #07214430;overflow:hidden;font-size:13px}
 #transcript header{display:flex;gap:5px;align-items:center;padding:12px;border-bottom:1px solid #dce7f3}#transcript header strong{margin-right:auto}#transcript header button{padding:5px 8px}#transcript-list{overflow:auto;padding:10px;scrollbar-width:thin}
 .transcript-cue{display:block;text-align:left;width:100%;border:0;background:transparent;padding:12px;margin-bottom:3px;line-height:1.6}.transcript-cue[aria-current=true]{background:#e1edff;color:#174d8c}.transcript-cue small{display:block;color:#6080a2}.transcript-cue em{display:block;font-style:normal;color:#5d6f89;margin-top:5px}
 #fullscreen-notice{position:fixed;z-index:60;bottom:22px;left:50%;transform:translateX(-50%);background:#fff4cd;padding:12px;border-radius:12px;pointer-events:auto}
 #cache-progress{width:100%;height:8px;display:block;margin:10px 0 5px}#cache-stage{display:block;color:#386a94;font-size:11px}#cache-progress-area{background:#edf4ff;padding:10px;border-radius:11px;margin:10px 0}
 @media(max-width:600px){#transcript{width:calc(100vw - 32px);top:100px}#panel{right:12px;max-height:calc(100dvh - 30px)}}`;
 style.textContent+=`#panel{width:390px;background:#fff;border:1px solid #e2e5ea;border-radius:20px;box-shadow:0 12px 42px #1825331c;font-family:"Segoe UI","Microsoft YaHei",sans-serif}#panel-head{position:relative;isolation:isolate;background:#fff;color:#202b39;padding:16px;gap:10px;border-bottom:1px solid #edf0f3;flex-wrap:wrap}#panel-head h3{color:#202b39;font-size:18px;letter-spacing:0}#panel-head .subtitle{color:#82909e;font-size:11px}#panel-head:before{content:'';position:absolute;inset:0;z-index:-1;opacity:.035;background:url("${typeof ZY_BRAND_EAGLE!=='undefined'?ZY_BRAND_EAGLE:''}") right center/170px no-repeat}#panel-head>div{min-width:0}#panel-head .mascot{border:0;background:#fff8dc;border-radius:12px}#panel-head #settings-open,#panel-head #collapse{color:#647382}#panel-head #account-entry{color:#6f7e8e}#panel-head #account-open{background:#f0f3f6;color:#466078;border-radius:7px}#panel-body{padding:14px 16px 8px}#study-caption{padding:10px 12px;margin-bottom:14px;background:#f3f5f7;border:1px solid #eceff2;border-radius:12px}#study-caption>label{font-size:14px;font-weight:600;color:#36485b;gap:14px}#study-caption select{font-size:13px;font-weight:400;border:0;background:transparent;padding:5px 2px}#study-caption .study-switch{width:22px}#translation-status{font-size:11px;margin-top:5px}#study-actions{grid-template-columns:2fr 1fr;gap:10px}#study-actions button,#sync-toggle{height:42px;font-size:13px;font-weight:600;border-radius:11px;padding:0 10px}#ai-open,#sync-toggle{background:#215da1;border:1px solid #215da1;color:#fff;box-shadow:none}#ai-open:hover,#sync-toggle:hover{background:#174d8c}#transcript-open{background:#f3f5f7;border:1px solid #e9edf1;color:#405970}#sync-toggle{width:100%;margin-top:12px;display:flex;align-items:center;justify-content:center;gap:8px}#sync-complete{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;background:#238f60;color:white;font-size:12px}#study-sync{padding:0;border:0}#study-sync[open]{padding:12px;background:#f5f7f9;border-radius:12px;margin-top:8px}#study-sync .section{padding:0}#study-sync .section-title{display:none}#sync-params{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px}#sync-stepper{display:flex;align-items:center;background:#fff;border:1px solid #e0e5eb;border-radius:10px;overflow:hidden;flex-shrink:0}#sync-stepper button{border:0;border-radius:0;background:#fff;color:#215da1;width:34px;height:32px;padding:0;font-size:20px;line-height:1}#sync-stepper button:hover{background:#eaf1fa}#sync-stepper label{font-size:0;margin:0;gap:0}#sync-stepper input{width:56px;border:0;background:transparent;text-align:center;font-size:13px;font-variant-numeric:tabular-nums;padding:0;appearance:textfield}#sync-stepper input::-webkit-inner-spin-button{appearance:none}#sync-stepper .sync-unit{font-size:11px;color:#8391a0;padding-right:6px}#sync-saved{font-size:11px;color:#647b90}#align-feedback{margin:0}#align-progress{height:5px;margin:0 0 6px}#align-label{font-size:12px;color:#45627e}#align-status{font-size:12px;line-height:1.6;margin:0;color:#647b90}#align-feedback:not([hidden])+#align-status{margin-top:6px}#offset-hint{display:none}#study-capture-hint{margin:10px 0 0;font-size:11px;line-height:1.6;color:#8b97a4;text-align:center}#study-tools{grid-template-columns:1fr 1fr;margin:12px 0 0;padding-top:10px;border-top:1px solid #edf0f3}#study-tools button{font-size:12px;padding:7px 2px;color:#657a90}#study-cache{border:0}#study-cache>summary{display:none}@media(max-width:600px){#panel{width:350px}#panel-head h3{font-size:16px}}`;shadow.append(style);
 const mascotEl=shadow.querySelector('.mascot');mascotEl.replaceChildren();const img=document.createElement('img');img.src=mascot;img.alt='求知小鹰';mascotEl.append(img);
 shadow.querySelector('#panel-head h3').textContent='浙大上课爽';shadow.querySelector('#panel-head .subtitle').textContent='网课不硬扛，浙大上课爽！';$('compact').textContent='🐥 上课爽';
 $('collapse').setAttribute('aria-label','收起上课爽');$('compact').setAttribute('aria-label','展开上课爽');
 $('collapse').insertAdjacentHTML('beforebegin','<button id="settings-open" aria-label="打开设置" title="设置">⚙</button>');
 // PPT explanation lives in the shared launcher and the main panel.
 $('stream-status').insertAdjacentHTML('beforebegin','<div id="cache-progress-area" hidden><progress id="cache-progress" max="100"></progress><span id="cache-stage" role="status"></span></div>');
 const captionSection=$('mode').closest('.section'),syncSection=$('auto-align').closest('.section'),layoutSection=$('show-slides').closest('.section'),cacheSection=$('cache-download').closest('details');
 const wrapper=document.createElement('div');wrapper.innerHTML=`<aside id="transcript" hidden aria-label="课堂字幕列表"><header><strong>课堂字幕</strong><button id="transcript-follow" aria-pressed="true">跟随</button><button id="transcript-close" aria-label="关闭字幕列表">✕</button></header><div id="transcript-list"></div></aside><div id="fullscreen-notice" hidden><span>带上 PPT 和字幕一起全屏。</span><button id="fullscreen-recover">进入课堂全屏</button></div>`;
 shadow.append(...wrapper.childNodes);
 const settingsShell=mountSettingsShell({shadow,tabs:[
  ['capture','截图与工具条','常用'],['translation','字幕与翻译','常用'],['ai','AI 讲解','常用'],
  ['layout','画面与布局','课堂'],['sync','时间同步','课堂'],['attendance','课程提醒','课堂'],['storage','缓存与下载','课堂'],
  ['appearance','界面外观','其他'],['connection','我的账号','其他'],['about','关于上课爽','其他']]});
 style.textContent+=`#batch-list{display:grid;gap:10px;margin:14px 0}#batch-list .cache-course{display:grid;gap:12px;padding:14px;background:#fff;border:1px solid #e1e8f0;border-radius:12px}#batch-list .cache-course label{display:flex;align-items:flex-start;justify-content:flex-start;gap:10px;margin:0;min-width:0}#batch-list input[type=checkbox]{flex:none;margin:4px 0 0;width:16px;height:16px}#batch-list .cache-course-info{display:grid;gap:5px;min-width:0}#batch-list .cache-course-title{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-weight:600;line-height:1.6;overflow-wrap:anywhere;color:#304b68}#batch-list .cache-course-state{font-size:11px;color:#6b8197}#batch-list .cache-course .actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;border-top:1px solid #edf1f6;padding-top:10px;margin:0}#batch-list .cache-course button{width:auto;flex:none;padding:6px 10px;font-size:12px}#batch-list .cache-course button[data-erase=true]{color:#a55252;border-color:#efdcdc;background:#fffafa}`;
 const capture=$('settings-capture');
 if(capturePreferences)globalThis.ZYCapturePreferences.mount(capture,capturePreferences);
 const captureHelp=document.createElement('p');captureHelp.className='settings-help';
 captureHelp.textContent=globalThis.ZY_CLIENT_TYPE==='chrome-extension'?'隐藏后，点击浏览器工具栏上的上课爽图标可恢复。':'隐藏后，可从油猴菜单的「截图与工具条设置」恢复。';capture.append(captureHelp);
 const prefs=$('configure-key').closest('details');prefs.open=true;prefs.querySelector('summary').firstChild.textContent='显示偏好 ';$('settings-translation').append(prefs);
 for(const id of ['configure-key','speech-key']){const b=$(id),label=b.previousElementSibling;$('settings-connection').append(label,b);}
 $('settings-connection').append($('key-summary'));$('settings-connection').insertAdjacentHTML('beforeend','<p>翻译和 AI 讲解共用豆包 API Key，语音校准使用独立凭证。Key 仅保存在本机油猴存储；已保存不代表接口权限已验证。</p>');
 for(const id of ['cache-progressive','cache-auto'])$('settings-storage').append($(id).closest('label'));
 for(const id of ['cache-folder','cache-default-folder','cache-location'])$('settings-storage').append($(id));
 
 $('settings-translation').insertAdjacentHTML('beforeend',`
   <details class="settings-fold">
     <summary>高级翻译设置</summary>
     <label class="settings-row">每批最多字幕条数<input id="translation-batch-size" type="number" min="1" max="24" step="1" value="12"></label>
     <p id="translation-seed-note" class="settings-help">豆包 Seed Translation 按原文字符单独计量。优先翻译当前字幕，设为 1 条时逐条发送。</p>
   </details>`);
 const syncBox=document.createElement('details');syncBox.id='study-sync';syncBox.innerHTML='<summary aria-label="打开手动时间微调"><span>手动时间微调</span><span class="sync-manual-access">免登录可以使用</span></summary>';syncBox.append(syncSection);shadow.append(syncBox);for(const details of syncSection.querySelectorAll('details'))details.open=true;
 $('settings-sync').insertAdjacentHTML('beforeend','<label>定时自动校准（每 20 分钟）<input id="auto-sync" type="checkbox"></label><p id="sync-status" role="status"></p><p>录播按播放进度累计计时。开启时，手动微调或归零会从头计时，继续播放 20 分钟后再次校准。优先流式识别，可靠匹配后立即结束；每次最多听取 20 秒课程音轨，按实际使用时长计费。</p>');
 // Keep the existing controls and listeners; only their visual home changes.
 const layoutSettings=$('settings-layout-panel');
 for(const id of ['reset-ppt','slides-status','edit-layout','layout-editor'])layoutSettings.append($(id));
 $('settings-about').insertAdjacentHTML('beforeend','<p><strong>浙大上课爽 · v0.20.18</strong></p><p>网课不硬扛，浙大上课爽！</p><p>个人学习工具，非浙江大学官方产品。</p><div class="social-accounts"><p><strong>侃侃你的（浙大上岸版） · 抖音</strong>抖音号：42249371667</p><p><strong>侃侃你的（浙大上岸版） · 小红书</strong>小红书号：156626670</p></div>');
 for(const p of prefs.querySelectorAll('p'))if(p.textContent.includes('翻译仅发送'))p.textContent='平台已有译文优先使用。导出前请加载完整字幕。';
 // A small daily workspace: captions, one primary action, and contextual tools.
 $('settings-translation').prepend($('translation-ready'));
 const modeLabel=$('mode').closest('label'),enabled=$('enabled'),status=$('translation-status');
 const enabledLabel=document.createElement('label');enabledLabel.className='study-switch';enabledLabel.title='显示字幕';enabledLabel.append(enabled);
 captionSection.id='study-caption';captionSection.replaceChildren(modeLabel,enabledLabel,status);
 const sourceStatus=document.createElement('div');sourceStatus.id='classroom-sources';sourceStatus.setAttribute('aria-label','翻译与课堂资料状态');sourceStatus.innerHTML='<span id="classroom-translation-source" role="status"></span><span id="classroom-caption-source" role="status"></span><span id="classroom-ppt-source" role="status"></span>';captionSection.append(sourceStatus);
 style.textContent+='#classroom-sources{grid-column:1 / -1;min-width:0;display:flex;align-items:center;gap:10px;white-space:nowrap;font-size:11px;line-height:1.5;color:var(--zy-muted,#647b90)}#classroom-sources span{min-width:0}#classroom-sources [data-warning=true]{color:#a65a22}';
 $('mode').querySelector('[value="both"]').textContent='中外对照';
 style.textContent+=`#study-sync-tools{margin-top:12px;padding:0;display:grid;gap:8px;border:0;border-radius:0;background:transparent;box-shadow:none}#study-sync-tools #sync-toggle{margin:0;min-width:0;height:42px}#study-sync-tools #study-sync{margin:0;padding:0;background:transparent;border:0;border-radius:0}#study-sync>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:8px;text-align:left;min-height:38px;padding:7px 10px;color:var(--zy-text,#36485b);font-size:12px;background:var(--zy-card,#fff);border:1px solid var(--zy-line,#dce6f1);border-radius:10px}#study-sync>summary::-webkit-details-marker{display:none}#study-sync>summary::after{content:'＋';float:none;margin-left:0;color:var(--zy-muted,#647b90);font-size:14px;font-weight:400}#study-sync[open]>summary::after{content:'−'}#study-sync>summary:hover{background:var(--zy-soft,#edf4ff)}#study-sync .sync-manual-access{margin-left:auto;font-size:10px;font-weight:400;color:var(--zy-muted,#647b90);white-space:nowrap}#study-sync>summary>span:first-child{white-space:nowrap}#study-sync>.section{padding:12px 4px 4px}#study-sync-tools #sync-params{flex-wrap:wrap;gap:8px}`;
 const syncTitle=document.createElement('strong');syncTitle.id='sync-workspace-title';syncTitle.textContent='字幕、PPT 同步';syncSection.prepend(syncTitle);
 style.textContent+='#sync-workspace-title{display:block;color:var(--zy-text,#513d32);font-size:13px;margin:0 0 10px}';
 const syncToggle=document.createElement('button');syncToggle.id='sync-toggle';syncToggle.type='button';syncToggle.innerHTML='<span id="sync-button-label">↻ 智能字幕同步</span><span id="sync-complete" hidden aria-label="字幕已匹配">✓</span><span id="sync-auto-indicator" hidden role="img" aria-label="定时字幕校准已开启">🕒</span>';syncToggle.onclick=()=>{$('auto-align').click();};
 const manualToggle=document.createElement('button');manualToggle.id='sync-manual-toggle';manualToggle.type='button';manualToggle.textContent='＋';manualToggle.title='展开识别状态与手动微调';manualToggle.setAttribute('aria-label','展开识别状态与手动微调');manualToggle.setAttribute('aria-controls','sync-result study-sync');manualToggle.setAttribute('aria-expanded','false');manualToggle.onclick=()=>{const open=syncResult.hidden&&!syncBox.open;syncBox.open=open;syncResult.hidden=!open||syncResult.dataset.available!=='true';};
 const syncResult=document.createElement('div');syncResult.id='sync-result';syncResult.hidden=true;syncResult.dataset.available='false';const live=document.createElement('p');live.id='sync-live-status';live.setAttribute('role','status');live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');const recognized=document.createElement('p');recognized.id='align-transcript';recognized.setAttribute('aria-label','已返回的识别原文');recognized.setAttribute('aria-live','off');const attempts=document.createElement('ol');attempts.id='align-attempts';attempts.setAttribute('aria-label','每轮识别匹配结果');syncResult.append(live,$('align-feedback'),recognized,$('align-status'),attempts);shadow.append(syncResult);
 style.textContent+=`#sync-action-row{display:grid;grid-template-columns:minmax(0,1fr) 30px;align-items:center;gap:7px}#sync-manual-toggle{width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--zy-muted,#647b90);font:20px/1 sans-serif}#sync-manual-toggle:hover{background:var(--zy-soft,#edf4ff);color:var(--zy-accent,#215da1)}#study-sync>summary{display:none}#sync-result{font-size:12px;line-height:1.6;overflow-wrap:anywhere}#align-transcript{margin:2px 0 0;overflow:hidden;white-space:nowrap;line-height:20px;color:var(--zy-text,#36485b)}#align-transcript:empty{display:none}#align-attempts{margin:6px 0;padding-left:0;list-style:none;color:var(--zy-muted,#647b90)}#align-attempts li{margin:4px 0}#align-progress[hidden]{display:none!important}@media(pointer:coarse){#sync-action-row{grid-template-columns:minmax(0,1fr) 44px}#sync-manual-toggle{width:44px;height:44px}}`;
 style.textContent+=`#sync-result{min-width:0;max-width:100%;overflow:hidden}#sync-result[hidden]{display:none!important}#sync-live-status{margin:0;min-width:0;max-width:100%;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--zy-muted,#647b90)}#sync-result #align-status,#sync-result #align-attempts,#sync-result #align-label{display:none!important}#sync-result #align-feedback{margin:0;line-height:0}#sync-result #align-progress{height:3px;margin:4px 0 0;width:100%;display:block}`;
 const followRecognizedText=()=>{recognized.scrollLeft=recognized.scrollWidth;};
 new ResizeObserver(followRecognizedText).observe(recognized);
 const refreshSyncControl=()=>{
  const busy=$('auto-align').textContent==='停止匹配',expanded=!syncResult.hidden||syncBox.open;
  syncToggle.querySelector('#sync-button-label').textContent=busy?'停止匹配':'↻ 智能字幕同步';syncToggle.setAttribute('aria-busy',String(busy));
  manualToggle.setAttribute('aria-expanded',String(expanded));manualToggle.textContent=expanded?'−':'＋';manualToggle.title=expanded?'收起识别状态与手动微调':'展开识别状态与手动微调';manualToggle.setAttribute('aria-label',manualToggle.title);
  const status=$('align-status').textContent.trim(),phase=busy?$('align-label').textContent.trim():'',latest=attempts.lastElementChild?.textContent.trim()||'',text=recognized.textContent.trim();
  const current=phase||status||latest;if(live.textContent!==current)live.textContent=current;
  recognized.title=text;followRecognizedText();
  live.title=[current,status,latest,text?'识别原文：'+text:''].filter((value,index,list)=>value&&list.indexOf(value)===index).join('\n');
 };
 const syncObserver=new MutationObserver(refreshSyncControl);syncObserver.observe($('auto-align'),{childList:true,subtree:true});syncObserver.observe(syncBox,{attributes:true,attributeFilter:['open']});syncObserver.observe(syncResult,{attributes:true,attributeFilter:['hidden']});
 for(const element of [$('align-status'),$('align-label'),recognized,attempts])syncObserver.observe(element,{childList:true,characterData:true,subtree:true});
 refreshSyncControl();
 const actionRow=document.createElement('div');actionRow.id='study-actions';actionRow.innerHTML='<button id="ai-open">✦ 讲解这页</button><button id="transcript-open">☷ 问题列表</button>';
 const compactLauncher=document.createElement('nav');compactLauncher.id='compact-launcher';compactLauncher.hidden=true;compactLauncher.setAttribute('aria-label','课堂快捷入口');$('compact').before(compactLauncher);compactLauncher.append($('compact'));compactLauncher.insertAdjacentHTML('beforeend','<button id="compact-explain" type="button" aria-label="讲解这页 PPT">✦ 讲解这页</button><button id="compact-history" type="button" aria-label="AI对话" title="AI对话" translate="no">AI对话</button>');
 const compactSyncStatus=document.createElement('span');compactSyncStatus.id='compact-sync-status';compactSyncStatus.setAttribute('role','status');compactLauncher.append(compactSyncStatus);
 style.textContent+='#compact-sync-status{position:absolute;top:calc(100% + 6px);left:0;padding:4px 10px;border:1px solid var(--zy-line,#dce5ef);border-radius:999px;background:var(--zy-card,#fff);color:var(--zy-text,#405970);box-shadow:0 3px 12px #18392b20;white-space:nowrap;pointer-events:none;font:500 12px/18px "Segoe UI","Microsoft YaHei",sans-serif}#compact-sync-status:empty{opacity:0}#compact-launcher[data-sync-notice-above] #compact-sync-status{top:auto;bottom:calc(100% + 6px)}';
 makeCompactLauncherDraggable(compactLauncher,getValue,setValue);
 $('compact-explain').onclick=()=>$('ai-open').click();
 style.textContent+=`#compact-launcher{z-index:40;pointer-events:auto;position:fixed;width:max-content;box-sizing:border-box;touch-action:none;user-select:none;cursor:grab;right:20px;left:auto;top:64px;display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--zy-line,#dce5ef);border-radius:999px;background:var(--zy-card,#fff);box-shadow:0 5px 20px #18392b26;max-width:calc(100vw - 24px);font:600 14px/20px "Segoe UI","Microsoft YaHei",sans-serif}#compact-launcher[hidden]{display:none!important}#compact-launcher[data-dragging=true]{cursor:grabbing}#compact-launcher button{cursor:inherit;position:static;min-width:0;min-height:40px;top:auto;right:auto;margin:0;padding:7px 12px;border:0;border-radius:999px;background:transparent;color:var(--zy-text,#405970);box-shadow:none;white-space:nowrap;font:inherit}#compact-launcher #compact{font-size:14px;min-width:110px}#compact-launcher #compact-explain{background:var(--zy-soft,#edf4ff);color:var(--zy-accent,#215da1)}#compact-launcher #compact-history{width:auto;padding:7px 12px;font-size:14px}#sync-auto-indicator[data-busy=true]{animation:zy-sync-working 1.4s linear infinite}@keyframes zy-sync-working{to{transform:rotate(360deg)}}:host([data-ai-workspace]) #compact-launcher{display:none!important}@media(max-width:600px){#compact-launcher{right:12px}#compact-launcher button{padding:7px 10px}#compact-launcher #compact{min-width:100px}}@media(prefers-reduced-motion:reduce){#sync-auto-indicator{animation:none!important}}`;
 const syncParams=document.createElement('div');syncParams.id='sync-params';const stepper=document.createElement('div');stepper.id='sync-stepper';const offsetLabel=$('offset').closest('label');stepper.append($('earlier'),offsetLabel);const unit=document.createElement('span');unit.className='sync-unit';unit.textContent='秒';stepper.append(unit,$('later'));const syncSaved=document.createElement('span');syncSaved.id='sync-saved';syncSaved.textContent='尚未匹配';syncParams.append(syncSaved,stepper);
 $('auto-align').hidden=true;$('reset-offset').hidden=true;$('settings-sync').append($('reset-offset'));syncSection.prepend($('auto-align'));syncSection.append(syncParams);
 $('offset').title='微调时间，单位为秒';$('offset').setAttribute('aria-label','同步微调秒数');$('earlier').textContent='−';$('earlier').title='提前 0.5 秒';$('earlier').setAttribute('aria-label','提前 0.5 秒');$('later').textContent='＋';$('later').title='延后 0.5 秒';$('later').setAttribute('aria-label','延后 0.5 秒');$('offset-hint').parentElement.hidden=true;syncSection.append($('offset-hint'));$('align-status').textContent='';
 for(const details of syncSection.querySelectorAll('details'))details.hidden=true;
 status.textContent='';
 const toolsRow=document.createElement('nav');toolsRow.id='study-tools';toolsRow.setAttribute('aria-label','课堂工具');toolsRow.innerHTML='';
 $('show-slides').textContent='▣ 看 PPT';$('focus-fullscreen').textContent='⛶ 课堂全屏';toolsRow.prepend($('show-slides'));toolsRow.append($('focus-fullscreen'));
 cacheSection.id='study-cache';cacheSection.open=false;
 const cacheIntro=cacheSection.querySelector(':scope > p');if(cacheIntro&&!cacheIntro.id)cacheIntro.remove();
 cacheSection.insertAdjacentHTML('beforeend','<button id="settings-shortcut">缓存偏好与清单 →</button>');
 const cacheQuick=document.createElement('section');cacheQuick.id='study-cache-quick';cacheQuick.setAttribute('aria-label','视频缓存');
 const cacheRow=document.createElement('div');cacheRow.id='cache-primary-row';const cacheMore=document.createElement('button');cacheMore.id='cache-details-toggle';cacheMore.type='button';cacheMore.textContent='缓存详情';cacheMore.setAttribute('aria-label','展开缓存详情');cacheMore.setAttribute('aria-expanded','false');cacheMore.setAttribute('aria-controls','cache-quick-details');
 const cacheBody=document.createElement('div');cacheBody.id='cache-quick-details';cacheBody.hidden=true;$('cache-download').textContent='缓存当前视频';cacheRow.append($('cache-download'),cacheMore);cacheQuick.append(cacheRow,cacheBody);cacheMore.onclick=()=>{cacheBody.hidden=!cacheBody.hidden;cacheMore.textContent=cacheMore.dataset.cacheActive==='true'?'🟢 使用缓存中':cacheBody.hidden?'缓存详情':'收起详情';cacheMore.setAttribute('aria-expanded',String(!cacheBody.hidden));cacheMore.setAttribute('aria-label',cacheBody.hidden?'展开缓存详情':'收起缓存详情');};
 style.textContent+='#cache-details-toggle[data-cache-active="true"]{background:#e8f5ed;color:#247647;border-color:#c6e5d1}';
 const cacheOptions=document.createElement('div');cacheOptions.id='cache-quick-options';cacheOptions.append($('stream-minutes').closest('label'),$('stream-from').closest('label'));cacheBody.append(cacheOptions);cacheBody.querySelector('#stream-from').value='current';
 const cachePlayback=document.createElement('div');cachePlayback.id='cache-playback-actions';cachePlayback.className='cache-quick-playback';cachePlayback.hidden=true;$('cache-play').hidden=true;$('cache-play').textContent='▶ 播放缓存';$('cache-online').textContent='切回在线';$('cache-online').hidden=true;cachePlayback.append($('cache-play'),$('cache-online'));cacheBody.append(cachePlayback,$('cache-progress-area'),$('stream-play'),$('stream-status'),$('cache-source'),$('cache-status'));cacheBody.querySelector('#cache-status').textContent='';cacheBody.append($('cache-transport'),$('cache-details'),$('settings-shortcut'));
 style.textContent+='#cache-playback-actions[hidden]{display:none}';
 style.textContent+=`#study-cache-quick{padding:0;margin:12px 0 0;background:transparent;border:0;display:grid;gap:0}#cache-primary-row{display:grid;grid-template-columns:2fr 1fr;gap:10px}#cache-primary-row #cache-download{width:100%;margin:0}#cache-details-toggle{height:42px;width:100%;border-radius:11px;padding:0;font-size:12px;background:#f3f5f7;border:1px solid #e9edf1;color:#405970}#cache-quick-details{display:grid;gap:10px;padding:12px;margin-top:8px;border:1px solid #e7edf4;border-radius:12px;background:#f3f6fa}#study-cache-quick>strong{font-size:13px;color:#38536f;font-weight:600}#cache-quick-options{display:grid;grid-template-columns:1fr 1fr;gap:12px}#cache-quick-options label{font-size:11px;margin:0;gap:6px;color:#718398}#cache-quick-options select{font-size:12px;padding:4px 2px;border:0;background:transparent;max-width:none;min-width:0}#study-cache-quick #cache-download{height:42px;font-size:13px;border-radius:11px;background:#215da1;color:#fff;border-color:#215da1}#cache-download:before{content:'↓';margin-right:7px}.cache-quick-playback{display:grid;grid-template-columns:1fr;gap:8px}.cache-quick-playback button{font-size:12px;height:32px;padding:0;border-radius:8px;background:#fff;color:#45627e;border:1px solid #e0e8f1}#study-cache-quick p{margin:0;font-size:11px;line-height:1.6}#study-cache-quick p:empty{display:none}#study-cache-quick #cache-progress-area{padding:0;background:transparent;margin:0}#study-cache-quick #stream-play{width:100%;font-size:12px;background:#e1edf9;color:#215da1}#study-capture-hint{padding-top:7px;margin-top:0;text-align:center}#panel-body{overflow:auto;min-height:0}#study-cache-quick #cache-source{color:#7a8ca0}`;
 const feedbackEl=document.createElement('p');feedbackEl.id='study-feedback';feedbackEl.hidden=true;feedbackEl.setAttribute('role','status');
 const captureHint=document.createElement('p');captureHint.id='study-capture-hint';
 const updateCaptureHint=()=>{captureHint.textContent=!capturePreferences||globalThis.ZYCapturePreferences.allowsMiddle(capturePreferences,location)?'按住鼠标中键拖动截图。':'点击截图按钮开始框选。';};
 if(capturePreferences){capturePreferences.onChange(updateCaptureHint);window.addEventListener('hashchange',updateCaptureHint);}else updateCaptureHint();
 layoutSection.remove();const syncTools=document.createElement('section');syncTools.id='study-sync-tools';syncTools.setAttribute('aria-label','字幕与课件同步');const syncActionRow=document.createElement('div');syncActionRow.id='sync-action-row';syncActionRow.append(syncToggle,manualToggle);syncTools.append(syncActionRow,syncResult,syncBox);$('panel-body').replaceChildren(captionSection,actionRow,syncTools,cacheQuick,toolsRow,captureHint,feedbackEl);$('settings-storage').append(cacheSection);cacheSection.open=true;
 function feedback(text){feedbackEl.textContent=text||'';feedbackEl.hidden=!text;}
 const {open,close,tab}=settingsShell;
 $('settings-open').onclick=()=>open();$('settings-shortcut').onclick=()=>open('storage');
 style.textContent+=(globalThis.ZYWarmTheme?.css||'');globalThis.ZYAppearance?.attach(shadow);globalThis.ZYAppearance?.mountSettings($('settings-appearance'));return{open,close,tab,feedback};
}
root.ZYStudyUI={mount,mountSettingsShell};
})(typeof globalThis!=='undefined'?globalThis:this);
