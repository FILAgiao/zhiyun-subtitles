/* Lightweight assistant for ordinary webpages. Reads only explicit selections and captures. */
(function(root){
'use strict';
const controls=[
 ['capture','随意摘','框选截图、圈画或收藏','M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 12h10'],
 ['conversation','AI 对话','AI 对话','M21 11a9 9 0 0 1-9 9H3l2-5a9 9 0 1 1 16-4Z'],
 ['history','历史对话','历史对话','M4 6h16M4 12h16M4 18h16'],
];
function makeLauncherDraggable(launcher,{getValue,setValue,positionKey},onDrag){
 const doc=launcher.ownerDocument,win=doc.defaultView;
 const saved=getValue(positionKey,null);
 let position=Number.isFinite(saved?.x)&&Number.isFinite(saved?.y)?saved:null;
 let drag=null,suppressClick=false;
 launcher.title='按住工具条拖动';
 function place(x,y){
  const {width,height}=launcher.getBoundingClientRect();
  if(!width||!height)return null;
  const left=Math.max(8,Math.min(x,win.innerWidth-width-8));
  const top=Math.max(8,Math.min(y,win.innerHeight-height-8));
  Object.assign(launcher.style,{left:left+'px',top:top+'px',right:'auto',bottom:'auto'});
  return {x:left,y:top};
 }
 function restore(){if(position)place(position.x,position.y);}
 function down(event){
  if(!event.isTrusted||event.button!==0||drag||event.target.closest?.('.zy-launcher-menu'))return;
  const {left,top}=launcher.getBoundingClientRect();
  const target=event.target;
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,left,top,target,moved:false};
  suppressClick=false;
  target.setPointerCapture(event.pointerId);
 }
 function move(event){
  if(drag?.id!==event.pointerId)return;
  const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<5)return;
  const next=place(drag.left+dx,drag.top+dy);
  if(!next)return;
  position=next;
  if(!drag.moved){
   drag.moved=true;
   drag.target=launcher;
   launcher.setPointerCapture(event.pointerId);
   launcher.setAttribute('data-launcher-dragging','');
   onDrag();
  }
  event.preventDefault();
 }
 function finish(event){
  if(!drag||(event.pointerId!==undefined&&event.pointerId!==drag.id))return;
  if(event.type==='lostpointercapture'&&event.target!==drag.target)return;
  const {id,target,moved}=drag;
  drag=null;
  launcher.removeAttribute('data-launcher-dragging');
  if(moved){suppressClick=true;setValue(positionKey,position);}
  if(target.hasPointerCapture(id))target.releasePointerCapture(id);
 }
 function click(event){
  if(!suppressClick||event.detail===0)return;
  suppressClick=false;event.preventDefault();event.stopImmediatePropagation();
 }
 launcher.addEventListener('pointerdown',down);
 launcher.addEventListener('pointermove',move);
 const finishEvents=['pointerup','pointercancel','lostpointercapture'];
 for(const type of finishEvents)launcher.addEventListener(type,finish);
 launcher.addEventListener('click',click,true);
 win.addEventListener('blur',finish);
 win.addEventListener('resize',restore);
 const observer=new win.ResizeObserver(restore);
 observer.observe(launcher);
 restore();
 return ()=>{
  observer.disconnect();
  launcher.removeEventListener('pointerdown',down);
  launcher.removeEventListener('pointermove',move);
  for(const type of finishEvents)launcher.removeEventListener(type,finish);
  launcher.removeEventListener('click',click,true);
  win.removeEventListener('blur',finish);
  win.removeEventListener('resize',restore);
 };
}
function configureLauncher(launcher,actions,ids={},dragStorage){
 const doc=launcher.ownerDocument,win=doc.defaultView,shadow=launcher.getRootNode();
 let menu=null;
 function closeMenu(restoreFocus=false){
  if(!menu)return;
  menu.remove();menu=null;
  menuButton.setAttribute('aria-expanded','false');
  if(restoreFocus)menuButton.focus();
 }
 function toggleMenu(){
  if(menu){closeMenu(true);return;}
  menu=doc.createElement('div');menu.id='zy-launcher-menu';menu.className='zy-launcher-menu';
  menu.setAttribute('role','group');menu.setAttribute('aria-label','学习助手菜单');
  for(const [label,action] of [['历史对话',actions.history],['截图设置',actions.settings]]){
   const item=doc.createElement('button');item.type='button';item.textContent=label;
   item.onclick=()=>{closeMenu(true);action();};menu.append(item);
  }
  launcher.append(menu);
  const box=launcher.getBoundingClientRect(),size=menu.getBoundingClientRect();
  const left=Math.max(8,Math.min(box.right-size.width,win.innerWidth-size.width-8));
  const top=box.top-size.height-8>=8?box.top-size.height-8:box.bottom+8;
  menu.style.left=left-box.left-launcher.clientLeft+'px';menu.style.top=top-box.top-launcher.clientTop+'px';
  menuButton.setAttribute('aria-expanded','true');menu.firstElementChild.focus();
 }
 const outside=event=>{if(!event.composedPath().includes(launcher))closeMenu();};
 const escape=event=>{if(menu&&event.key==='Escape'){event.stopPropagation();closeMenu(true);}};
 launcher.classList.add('zy-assistant-launcher');
 launcher.innerHTML=controls.map(([key,label,title,path])=>`
  <button type="button" data-action="${key}" aria-label="${label}" title="${title}" translate="no"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></button>`).join('');
 for(const button of launcher.children){
  const key=button.dataset.action;
  if(ids[key])button.id=ids[key];
  button.onclick=()=>actions[key]();
 }
 const menuButton=launcher.querySelector('[data-action=history]');
 if(actions.settings){
  menuButton.setAttribute('aria-label','学习助手菜单');menuButton.title='学习助手菜单';
  menuButton.setAttribute('aria-controls','zy-launcher-menu');menuButton.setAttribute('aria-expanded','false');
  menuButton.onclick=toggleMenu;
  doc.addEventListener('pointerdown',outside,true);launcher.addEventListener('keydown',escape);
 }
 const stop=actions.preferences?.onChange(({visible})=>{
  launcher.toggleAttribute('data-launcher-disabled',!visible);
  if(!visible)closeMenu();
 });
 const style=doc.createElement('style');
 style.textContent=`
  :is(#panel,#storm-launcher).zy-assistant-launcher{display:flex;align-items:center;gap:2px;position:fixed;right:20px;bottom:60px;width:max-content;max-width:calc(100vw - 16px);pointer-events:auto;padding:4px;border:1px solid var(--zy-border,#eadfd5);border-radius:999px;background:var(--zy-surface,#fffdf9);box-shadow:0 4px 18px #34271b18;overflow:visible}
  .zy-assistant-launcher{touch-action:none;user-select:none;cursor:grab}
  .zy-assistant-launcher[data-launcher-dragging],:is(#panel,#storm-launcher).zy-assistant-launcher[data-launcher-dragging]>button{cursor:grabbing}
  :is(#panel,#storm-launcher).zy-assistant-launcher[data-launcher-disabled]{display:none!important}
  .zy-launcher-menu{position:absolute;z-index:2;display:grid;gap:2px;width:132px;padding:5px;border:1px solid var(--zy-line,#eadbd1);border-radius:12px;background:var(--zy-card,#fff);box-shadow:0 8px 24px #34271b25}
  .zy-launcher-menu>button{border:0;border-radius:8px;background:transparent;font:inherit;text-align:left;color:var(--zy-text,#30343b);padding:6px 9px}
  .zy-launcher-menu>button:hover{background:var(--zy-soft,#f4e9df)}
  #storm-reader #storm-launcher.zy-assistant-launcher{right:calc(var(--storm-side, 0px) + 12px);bottom:14px}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button{display:grid;place-items:center;flex:none;width:32px;height:32px;margin:0;padding:0;border:0;border-radius:999px;background:transparent;color:var(--zy-text,#514b45);box-shadow:none;cursor:pointer}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button[data-action=capture]{background:#fff0df;color:#b84a1d}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button:hover{background:#f4e9df}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button:focus-visible{outline:2px solid #466cb2;outline-offset:1px}
  .zy-assistant-launcher svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
  @media(pointer:coarse){:is(#panel,#storm-launcher).zy-assistant-launcher>button{width:44px;height:44px}}
 `;
 shadow.append(style);
 const stopDragging=dragStorage&&makeLauncherDraggable(launcher,dragStorage,closeMenu);
 return ()=>{stopDragging?.();stop?.();doc.removeEventListener('pointerdown',outside,true);launcher.removeEventListener('keydown',escape);closeMenu();style.remove();};
}
function mount({request,getValue,setValue}){
 globalThis.ZYAppearance?.configure(getValue,setValue);
 if(document.getElementById('zy-subtitle-host'))return;
 const preferences=root.ZYCapturePreferences?.create(getValue,setValue);
 const host=document.createElement('div');host.id='zy-subtitle-host';host.setAttribute('data-zy-web-launcher','');host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483646';
 const shadow=host.attachShadow({mode:'open'});
 shadow.innerHTML=`<style>:host{font:14px/1.6 'Segoe UI','Microsoft YaHei',sans-serif;color:#233954}*{box-sizing:border-box}[hidden]{display:none!important}button{cursor:pointer;padding:8px 12px;border:1px solid #d6e3f0;border-radius:10px;background:#fff;color:#215da1}#panel{pointer-events:auto;position:fixed;right:18px;bottom:18px;width:330px;background:#fff;border:1px solid #dce6f1;border-radius:18px;overflow:hidden;box-shadow:0 10px 40px #17355325}#panel-head{display:flex;align-items:center;gap:8px;padding:12px;background:#123f73;color:#fff}#panel-head strong{font-size:15px}#ai-resume{bottom:140px!important}#settings-dialog{pointer-events:auto;position:fixed;inset:0;background:#1236;display:grid;place-items:center;padding:16px;z-index:90}#web-settings-card{width:560px;max-width:100%;max-height:85vh;overflow:auto;padding:24px;background:#fff;border-radius:18px}#web-settings-card header,#web-settings-tabs{display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:18px}input,textarea{font:inherit}label{display:flex;gap:10px;margin:10px 0}p{font-size:13px;color:#667b92}.capture-hint{padding:0 12px 12px;margin:0;font-size:11px}@media(max-width:400px){#panel{max-width:calc(100vw - 24px);right:12px}}</style><section id="panel" aria-label="学习助手"></section>`;
 shadow.querySelector('style').textContent+=(globalThis.ZYWarmTheme?.css||'');document.body.append(host);const $=id=>shadow.getElementById(id);const settingsShell=ZYStudyUI.mountSettingsShell({shadow,tabs:[...(preferences?[['capture','截图与工具条','常用']]:[]),['ai','AI 讲解','常用'],['appearance','界面外观','其他'],['connection','我的账号','其他'],['about','关于上课爽','其他']],onOpen:()=>host.setAttribute('data-web-settings-open',''),onClose:()=>host.removeAttribute('data-web-settings-open')});$('settings-about').insertAdjacentHTML('beforeend',"<p>个人学习工具，非浙江大学官方产品。</p><div class=\"social-accounts\"><p><strong>抖音 · 侃侃你的（浙大上岸版）</strong>抖音号：42249371667</p><p><strong>小红书 · 侃侃你的（浙大上岸版）</strong>小红书号：156626670</p></div>");globalThis.ZYAppearance?.attach(shadow);globalThis.ZYAppearance?.mountSettings($('settings-appearance'));
 if(preferences){
  const capture=shadow.getElementById('settings-capture');
  root.ZYCapturePreferences.mount(capture,preferences);
  const help=document.createElement('p');help.className='settings-help';
  help.textContent=root.ZY_CLIENT_TYPE==='chrome-extension'?'隐藏后，点击浏览器工具栏上的上课爽图标可恢复。':'隐藏后，可从油猴菜单的「截图与工具条设置」恢复。';capture.append(help);
 }
 function settings(name='connection'){settingsShell.open(name);}
 const gateway=ZYGateway.create({request,getValue,setValue});let assistant;
 gateway.mount(shadow,()=>assistant?.refreshAccess(),settings);
 assistant=ZhiyunLearning.mountLearningAssistant({shadow,analytics:gateway.analytics,request:gateway.transport,getValue,setValue,getApiKey:()=>gateway.configured()?gateway.credential():getValue('ark-api-key',''),getCourseId:()=>location.origin+location.pathname,getCourseTitle:()=>document.title,getContext:()=>'',allowMiddleCapture:preferences?()=>root.ZYCapturePreferences.allowsMiddle(preferences,location):undefined,canUse:gateway.canUse,getAccountSummary:gateway.statusSummary,studyStore:gateway.configured()?gateway.study:null,promptStore:gateway.configured()?gateway.prompts:null,onRequireLogin:feature=>gateway.requireFeature(feature),onOpenAccount:()=>gateway.openAccount(),onOpenSettings:()=>settings('ai')});
 const footer=document.createElement('footer');footer.id='web-history-tools';footer.innerHTML='<span>浙大上课爽</span><button id="web-settings-open" aria-label="账号与设置" title="账号与设置">⚙</button>';$('ai-questions').append(footer);
 const disposeLauncher=configureLauncher($('panel'),{capture:()=>assistant.startCapture(),conversation:()=>assistant.open(),history:()=>assistant.showQuestions(),settings:preferences?()=>settings('capture'):undefined,preferences},
  {capture:'web-page-ask',conversation:'web-ask',history:'transcript-open'},
  {getValue,setValue,positionKey:'web-launcher-position-v1'});
 const compactStyle=document.createElement('style');
 compactStyle.textContent=`:host([data-zy-web-launcher]) #ai-resume,:host([data-web-settings-open]) #panel{display:none!important}#web-history-tools{display:flex;align-items:center;justify-content:space-between;border-top:1px solid #eadfd5;padding:8px 12px;font-size:12px;color:#807367}#web-history-tools button{padding:4px 8px}`;
 shadow.append(compactStyle);
 const originalDestroy=assistant.destroy;assistant.destroy=()=>{disposeLauncher();preferences?.destroy();originalDestroy();gateway.destroy();host.remove();};
 function closeSettings(){settingsShell.close();}
 $('web-settings-open').onclick=()=>gateway.openAccount();$('settings-close').onclick=closeSettings;
 assistant.openSettings=settings;
 return assistant;
}
root.ZYWebAssistant={mount,configureLauncher};
})(globalThis);

