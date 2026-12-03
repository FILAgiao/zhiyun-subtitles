(function(root){
'use strict';
const launcherKey='capture-launcher-visible',scopeKey='middle-capture-scope';
const legacyKey='ai-learning-settings-v1';
const scopes=[['classroom','仅上课页面'],['all','所有支持的网页'],['off','关闭']];
function create(getValue,setValue,subscribe){
 const storage=root.ZYExtensionStorage;
 subscribe??=storage?.onChange;
 setValue=storage?.setPreference||setValue;
 const listeners=new Set();
 const read=()=>{
  const scope=getValue(scopeKey,null);
  return {visible:getValue(launcherKey,true)!==false,
   scope:scopes.some(([id])=>scope===id)?scope:getValue(legacyKey,null)?.middleClick===false?'off':'classroom'};
 };
 const refresh=()=>{const value=read();for(const listener of listeners)listener(value);};
 const stop=subscribe?.([launcherKey,scopeKey,legacyKey],refresh);
 return {read,onChange(listener){listeners.add(listener);listener(read());return ()=>listeners.delete(listener);},
  async set(key,value){await setValue(key,value);refresh();},
  destroy(){stop?.();listeners.clear();}};
}
function mount(container,preferences){
 const doc=container.ownerDocument;
 const style=doc.createElement('style');
 style.textContent=[
 '.zy-capture-settings{border:1px solid var(--zy-line,#eadbd1);border-radius:16px;background:var(--zy-card,#fff);overflow:hidden;color:var(--zy-text,#30343b)}',
 '.zy-capture-settings .zy-capture-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 16px;margin:0;cursor:pointer}',
 '.zy-capture-settings .zy-capture-row+.zy-capture-row{border-top:1px solid var(--zy-line,#eadbd1)}',
 '.zy-capture-row span{display:grid;gap:4px;min-width:0}.zy-capture-row strong{font-size:14px;line-height:1.4}.zy-capture-row small{font-size:12px;line-height:1.55;color:var(--zy-muted,#68717d)}',
 '.zy-capture-settings .zy-capture-row select{flex:none;max-width:none;padding:7px 9px;border:1px solid var(--zy-line,#eadbd1);border-radius:8px;font:inherit;background:var(--zy-card,#fff);color:inherit;cursor:pointer}',
 ':is(#settings-content,.zy-capture-settings) .zy-capture-row input{appearance:none;flex:none;width:40px;height:23px;border:0;border-radius:20px;margin:0;background:#797e86;position:relative;cursor:pointer}',
 ':is(#settings-content,.zy-capture-settings) .zy-capture-row input::before{content:"";position:absolute;left:3px;top:3px;width:17px;height:17px;border-radius:50%;background:white}',
 ':is(#settings-content,.zy-capture-settings) .zy-capture-row input:checked{background:var(--zy-accent,#b74822)}:is(#settings-content,.zy-capture-settings) .zy-capture-row input:checked::before{left:20px}',
 '.zy-capture-settings [role=status]{margin:0;color:#a63828;padding:0 16px 12px}.zy-capture-settings [role=status]:empty{display:none}',
 '@media(max-width:600px){.zy-capture-settings .zy-capture-row{padding:12px;gap:8px}.zy-capture-settings .zy-capture-row select{font-size:12px;padding:6px}}'
 ].join('');
 const form=doc.createElement('div');
 form.className='zy-capture-settings';
 form.innerHTML='<label class="zy-capture-row"><span><strong>显示右下角工具条</strong><small id="capture-launcher-help">普通网页和暴风吸入的快捷入口。</small></span><input type="checkbox" role="switch" aria-label="显示右下角工具条" aria-describedby="capture-launcher-help"></label><label class="zy-capture-row"><span><strong>中键截图</strong><small id="middle-capture-help">中键拖动框选。</small></span><select aria-label="中键截图" aria-describedby="middle-capture-help"></select></label><p role="status"></p>';
 const toggle=form.querySelector('input'),scope=form.querySelector('select'),status=form.querySelector('[role=status]');
 for(const [value,label] of scopes){
  const option=doc.createElement('option');option.value=value;option.textContent=label;scope.append(option);
 }
 const sync=({visible,scope:current})=>{toggle.checked=visible;scope.value=current;};
 const unsubscribe=preferences.onChange(sync);
 async function save(key,value,control){
  control.disabled=true;status.textContent='';
  try{await preferences.set(key,value);}
  catch(_){sync(preferences.read());status.textContent='未能保存设置，请重试。';}
  finally{control.disabled=false;}
 }
 toggle.onchange=()=>void save(launcherKey,toggle.checked,toggle);
 scope.onchange=()=>void save(scopeKey,scope.value,scope);
 container.append(style,form);
 return unsubscribe;
}
function allowsMiddle(preferences,page){
 const {scope}=preferences.read();
 if(scope==='all')return true;
 if(scope!=='classroom')return false;
 return page.hostname==='classroom.zju.edu.cn'&&/^\/(?:livingpage|livingroom)\/?$/.test(page.pathname)||
  page.hostname==='interactivemeta.cmc.zju.edu.cn'&&/^#\/(?:live|replay|studentsrs)(?:[/?]|$)/i.test(page.hash);
}
root.ZYCapturePreferences={create,mount,allowsMiddle};
})(globalThis);
