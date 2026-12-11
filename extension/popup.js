'use strict';
(async()=>{
 const status=document.getElementById('popup-status');
 async function open(type){
  status.textContent='';
  try{
   const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
   if(Number.isInteger(tab?.id)){
    const result=await chrome.tabs.sendMessage(tab.id,{type},{frameId:0}).catch(()=>null);
    if(result?.ok){window.close();return;}
   }
   if(type==='zy-open'){
    await chrome.tabs.create({url:'https://47.77.182.216.sslip.io/gateway/account?tab=register&login=1'});
    window.close();return;
   }
   status.textContent=type==='zy-capture-page'?'请在已授权的网页上使用随意摘。':'请在已授权的网页上打开完整设置。';
  }catch(_){status.textContent='暂时无法打开，请重试。';}
 }
 document.getElementById('full-settings').onclick=()=>void open('zy-open-settings');
 document.getElementById('open-account').onclick=()=>void open('zy-open');
 document.getElementById('open-capture').onclick=()=>void open('zy-capture-page');
 try{
  const values=await chrome.storage.local.get(['capture-launcher-visible','middle-capture-scope','ai-learning-settings-v1']);
  const preferences=ZYCapturePreferences.create((key,fallback)=>values[key]??fallback,async(key,value)=>{
   await chrome.storage.local.set({[key]:value});values[key]=value;
  },(keys,refresh)=>{
   chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local')return;
    const changed=keys.filter(key=>Object.hasOwn(changes,key));
    for(const key of changed)values[key]=changes[key].newValue;
    if(changed.length)refresh();
   });
  });
  ZYCapturePreferences.mount(document.getElementById('capture-preferences'),preferences);
 }catch(_){status.textContent='暂时无法读取截图设置。';}
})();
