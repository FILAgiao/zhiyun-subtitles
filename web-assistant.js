/* Lightweight assistant for ordinary webpages. Reads only explicit selections and captures. */
(function(root){
'use strict';
const controls=[
 ['capture','随意摘','框选截图、圈画或收藏','M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 12h10'],
 ['conversation','AI 对话','AI 对话','M21 11a9 9 0 0 1-9 9H3l2-5a9 9 0 1 1 16-4Z'],
 ['history','历史对话','历史对话','M4 6h16M4 12h16M4 18h16'],
];
function configureLauncher(launcher,actions,ids={}){
 launcher.classList.add('zy-assistant-launcher');
 launcher.innerHTML=controls.map(([key,label,title,path])=>`
  <button type="button" data-action="${key}" aria-label="${label}" title="${title}" translate="no"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></button>`).join('');
 for(const button of launcher.children){
  const key=button.dataset.action;
  if(ids[key])button.id=ids[key];
  button.onclick=()=>actions[key]();
 }
 const style=launcher.ownerDocument.createElement('style');
 style.textContent=`
  :is(#panel,#storm-launcher).zy-assistant-launcher{display:flex;align-items:center;gap:2px;position:fixed;right:20px;bottom:60px;width:max-content;max-width:calc(100vw - 16px);pointer-events:auto;padding:4px;border:1px solid var(--zy-border,#eadfd5);border-radius:999px;background:var(--zy-surface,#fffdf9);box-shadow:0 4px 18px #34271b18;overflow:visible}
  #storm-reader #storm-launcher.zy-assistant-launcher{right:calc(var(--storm-side, 0px) + 12px);bottom:14px}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button{display:grid;place-items:center;flex:none;width:32px;height:32px;margin:0;padding:0;border:0;border-radius:999px;background:transparent;color:var(--zy-text,#514b45);box-shadow:none;cursor:pointer}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button[data-action=capture]{background:#fff0df;color:#b84a1d}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button:hover{background:#f4e9df}
  :is(#panel,#storm-launcher).zy-assistant-launcher>button:focus-visible{outline:2px solid #466cb2;outline-offset:1px}
  .zy-assistant-launcher svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
  @media(pointer:coarse){:is(#panel,#storm-launcher).zy-assistant-launcher>button{width:44px;height:44px}}
 `;
 launcher.getRootNode().append(style);
}
function mount({request,getValue,setValue}){
 globalThis.ZYAppearance?.configure(getValue,setValue);
 if(document.getElementById('zy-subtitle-host'))return;
 const host=document.createElement('div');host.id='zy-subtitle-host';host.setAttribute('data-zy-web-launcher','');host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483646';
 const shadow=host.attachShadow({mode:'open'});let suppressClick=false;
 shadow.addEventListener('click',e=>{if(suppressClick&&e.composedPath().includes(shadow.getElementById('panel'))){suppressClick=false;e.preventDefault();e.stopImmediatePropagation();}},true);
 shadow.innerHTML=`<style>:host{font:14px/1.6 'Segoe UI','Microsoft YaHei',sans-serif;color:#233954}*{box-sizing:border-box}[hidden]{display:none!important}button{cursor:pointer;padding:8px 12px;border:1px solid #d6e3f0;border-radius:10px;background:#fff;color:#215da1}#panel{pointer-events:auto;position:fixed;right:18px;bottom:18px;width:330px;background:#fff;border:1px solid #dce6f1;border-radius:18px;overflow:hidden;box-shadow:0 10px 40px #17355325}#panel-head{display:flex;align-items:center;gap:8px;padding:12px;background:#123f73;color:#fff}#panel-head strong{font-size:15px}#ai-resume{bottom:140px!important}#settings-dialog{pointer-events:auto;position:fixed;inset:0;background:#1236;display:grid;place-items:center;padding:16px;z-index:90}#web-settings-card{width:560px;max-width:100%;max-height:85vh;overflow:auto;padding:24px;background:#fff;border-radius:18px}#web-settings-card header,#web-settings-tabs{display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:18px}input,textarea{font:inherit}label{display:flex;gap:10px;margin:10px 0}p{font-size:13px;color:#667b92}.capture-hint{padding:0 12px 12px;margin:0;font-size:11px}@media(max-width:400px){#panel{max-width:calc(100vw - 24px);right:12px}}</style><section id="panel" aria-label="学习助手"></section>`;
 shadow.querySelector('style').textContent+=(globalThis.ZYWarmTheme?.css||'');document.body.append(host);const $=id=>shadow.getElementById(id);const settingsShell=ZYStudyUI.mountSettingsShell({shadow,tabs:[['connection','我的账号'],['ai','AI 讲解'],['appearance','界面外观'],['about','关于上课爽']],onOpen:()=>host.setAttribute('data-web-settings-open',''),onClose:()=>host.removeAttribute('data-web-settings-open')});$('settings-about').insertAdjacentHTML('beforeend',"<p>个人学习工具，非浙江大学官方产品。</p><div class=\"social-accounts\"><p><strong>抖音 · 侃侃你的（浙大上岸版）</strong>抖音号：42249371667</p><p><strong>小红书 · 侃侃你的（浙大上岸版）</strong>小红书号：156626670</p></div>");globalThis.ZYAppearance?.attach(shadow);globalThis.ZYAppearance?.mountSettings($('settings-appearance'));
 function settings(name='connection'){settingsShell.open(name);}
 const gateway=ZYGateway.create({request,getValue,setValue});let assistant;
 gateway.mount(shadow,()=>assistant?.refreshAccess(),settings);
 assistant=ZhiyunLearning.mountLearningAssistant({shadow,analytics:gateway.analytics,request:gateway.transport,getValue,setValue,getApiKey:()=>gateway.configured()?gateway.credential():getValue('ark-api-key',''),getCourseId:()=>location.origin+location.pathname,getCourseTitle:()=>document.title,getContext:()=>'',canUse:gateway.canUse,getAccountSummary:gateway.statusSummary,studyStore:gateway.configured()?gateway.study:null,promptStore:gateway.configured()?gateway.prompts:null,onRequireLogin:feature=>gateway.requireFeature(feature),onOpenAccount:()=>gateway.openAccount(),onOpenSettings:()=>settings('ai')});
 const footer=document.createElement('footer');footer.id='web-history-tools';footer.innerHTML='<span>浙大上课爽</span><button id="web-settings-open" aria-label="账号与设置" title="账号与设置">⚙</button>';$('ai-questions').append(footer);
 configureLauncher($('panel'),{capture:()=>assistant.startCapture(),conversation:()=>assistant.open(),history:()=>assistant.showQuestions()},
  {capture:'web-page-ask',conversation:'web-ask',history:'transcript-open'});
 const compactStyle=document.createElement('style');
 compactStyle.textContent=`:host([data-zy-web-launcher]) #ai-resume,:host([data-web-settings-open]) #panel{display:none!important}#web-history-tools{display:flex;align-items:center;justify-content:space-between;border-top:1px solid #eadfd5;padding:8px 12px;font-size:12px;color:#807367}#web-history-tools button{padding:4px 8px}`;
 shadow.append(compactStyle);
 // Drag from any part of the capsule; ordinary clicks retain their action.
 const launcher=$('panel'),positionKey='web-launcher-position-v1';let drag=null;
 launcher.style.touchAction='none';launcher.style.userSelect='none';launcher.title='拖动可移动位置';
 function place(x,y){const r=launcher.getBoundingClientRect();x=Math.max(8,Math.min(Number(x)||8,Math.max(8,innerWidth-r.width-8)));y=Math.max(8,Math.min(Number(y)||8,Math.max(8,innerHeight-r.height-8)));Object.assign(launcher.style,{left:x+'px',top:y+'px',right:'auto',bottom:'auto'});return {x,y};}
 const savedPosition=getValue(positionKey,null);if(savedPosition&&Number.isFinite(savedPosition.x)&&Number.isFinite(savedPosition.y))place(savedPosition.x,savedPosition.y);
 launcher.addEventListener('pointerdown',e=>{if(e.button!==0)return;suppressClick=false;const r=launcher.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top,moved:false,target:e.target};e.target.setPointerCapture(e.pointerId);});
 launcher.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!drag.moved&&Math.hypot(dx,dy)<5)return;if(!drag.moved){drag.moved=true;}e.preventDefault();place(drag.left+dx,drag.top+dy);});
 function endDrag(e){if(!drag||drag.id!==e.pointerId)return;if(drag.moved){suppressClick=true;const r=launcher.getBoundingClientRect();setValue(positionKey,place(r.left,r.top));}const target=drag.target;drag=null;if(target.hasPointerCapture(e.pointerId))target.releasePointerCapture(e.pointerId);}
 document.addEventListener('pointerup',endDrag);launcher.addEventListener('pointercancel',endDrag);
 function clampLauncher(){if(launcher.style.left){const x=parseFloat(launcher.style.left),y=parseFloat(launcher.style.top);if(launcher.getBoundingClientRect().width)place(x,y);}}
 window.addEventListener('resize',clampLauncher);const launcherObserver=new MutationObserver(clampLauncher);launcherObserver.observe(host,{attributes:true});
 const originalDestroy=assistant.destroy;assistant.destroy=()=>{document.removeEventListener('pointerup',endDrag);window.removeEventListener('resize',clampLauncher);launcherObserver.disconnect();originalDestroy();gateway.destroy();host.remove();};
 function closeSettings(){settingsShell.close();}
 $('web-settings-open').onclick=()=>gateway.openAccount();$('settings-close').onclick=closeSettings;
 for(const id of ['connection','ai','appearance','about'])$('settings-tab-'+id).onclick=()=>settings(id);
 $('settings-dialog').addEventListener('keydown',e=>{if(e.key==='Escape')closeSettings();});
 return assistant;
}
root.ZYWebAssistant={mount,configureLauncher};
})(globalThis);

