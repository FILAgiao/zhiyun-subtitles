(function(root){
'use strict';

function reference(slide,course){
 if(!slide?.url||!course)return null;
 try{
  const url=new URL(slide.url);
  const sites=root.ZYClassroomSites??require('./classroom-sites.js');
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||!sites.isImage(url))return null;
  return {course,key:url.host+url.pathname+url.search,index:slide.index,time:slide.time};
 }catch{return null;}
}

function localStore(idb=globalThis.indexedDB){
 let pending;
 function open(){
  if(!pending)pending=new Promise((resolve,reject)=>{
   if(!idb){reject(Error('课件文字缓存不可用。'));return;}
   const request=idb.open('zy-ppt-ocr-v1',1);
   request.onupgradeneeded=()=>request.result.createObjectStore('pages');
   request.onerror=()=>reject(request.error);
   request.onblocked=()=>reject(Error('课件文字缓存正在被其他窗口使用。'));
   request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();resolve(request.result);};
  });
  return pending;
 }
 async function access(mode,operation){
  const db=await open();
  return new Promise((resolve,reject)=>{
   const transaction=db.transaction('pages',mode),request=operation(transaction.objectStore('pages'));
   transaction.oncomplete=()=>resolve(request.result);
   transaction.onabort=()=>reject(transaction.error||request.error);
   transaction.onerror=()=>reject(transaction.error||request.error);
  });
 }
 return {get:key=>access('readonly',store=>store.get(key)),put:(key,row)=>access('readwrite',store=>store.put(row,key))};
}

async function fingerprint(image){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(image));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function create({read,recognize,store=localStore(),hash=fingerprint,onStatus=()=>{},onResult=()=>{}}){
 let owner='',course='',enabled=false,engine='local',active=null;
 const queue=new Map(),seen=new Set(),failed=new Set(),memory=new Map();
 const storageKey=(owner,course,kind,value,engine)=>JSON.stringify(engine==='cloud'?[owner,course,kind,value,engine]:[owner,course,kind,value]);
 async function cached(key){
  if(memory.has(key))return memory.get(key);
  try{
   const record=await store.get(key);
   if(record&&typeof record.text==='string')return record;
  }catch{}
  return null;
 }
 async function save(key,record,signal){
  if(signal.aborted)return;
  memory.set(key,record);
  try{await store.put(key,record);}catch{/* Keep the result in this classroom tab. */}
 }
 function setScope(nextOwner,nextCourse,nextEnabled,nextEngine='local'){
  if(owner===nextOwner&&course===nextCourse&&enabled===nextEnabled&&engine===nextEngine)return;
  owner=nextOwner;course=nextCourse;enabled=nextEnabled;engine=nextEngine;
  active?.abort();queue.clear();seen.clear();failed.clear();memory.clear();
 }
 async function consume(){
  if(active||!queue.size||!enabled)return;
  const [key,task]=queue.entries().next().value;
  queue.delete(key);
  const controller=active=new AbortController(),{signal}=controller;
  try{
   let record=await cached(key),image;
   if(signal.aborted)return;
   if(!record){
    onStatus('正在识别课件文字…');
    image=await read(task.slide,signal);
    if(signal.aborted)return;
    const digest=await hash(image);
    if(signal.aborted)return;
    const digestKey=storageKey(task.owner,task.ref.course,'sha256',digest,task.engine);
    record=await cached(digestKey);
    if(signal.aborted)return;
    if(!record){
     const result=await recognize(image,signal,task.engine);
     if(typeof result?.text!=='string')throw Error('课件 OCR 返回格式异常。');
     record={text:result.text.slice(0,12000),at:Date.now(),fingerprint:digest};
     if(signal.aborted)return;
     await save(digestKey,record,signal);
    }
    if(!record.fingerprint)record={...record,fingerprint:digest};
    await save(key,record,signal);
   }
   if(signal.aborted)return;
   memory.set(key,record);
   onStatus(record.text?'已保存本页课件文字。':'已识别本页，本页无可读文字。');
   onResult(task.ref,record,image);
  }catch(error){
   if(!signal.aborted){failed.add(key);onStatus(error.message||'课件 OCR 暂不可用。',true);}
  }finally{
   active=null;
   void consume();
  }
 }
 function sample(slide,{latest=false}={}){
  const ref=reference(slide,course);
  if(!enabled||!owner||!ref)return;
  const key=storageKey(owner,course,'source',ref.key,engine);
  if(latest){
   for(const pending of queue.keys()){
    if(pending!==key){queue.delete(pending);seen.delete(pending);}
   }
  }
  if(seen.has(key))return;
  seen.add(key);
  queue.set(key,{owner,ref,slide,engine});
  void consume();
 }
 async function lookupRecord(ref,{anyEngine=true}={}){
  if(!owner||!ref?.course||typeof ref.key!=='string')return null;
  const account=owner,chosen=engine;
  let record=await cached(storageKey(account,ref.course,'source',ref.key,chosen));
  if(anyEngine&&!record?.text&&account===owner&&chosen===engine){
   record=await cached(storageKey(account,ref.course,'source',ref.key,chosen==='cloud'?'local':'cloud'));
  }
  return account===owner&&chosen===engine?record:null;
 }
 async function lookup(ref,options){return (await lookupRecord(ref,options))?.text||'';}
 function retryFailed(){for(const key of failed)seen.delete(key);failed.clear();}
 return {setScope,sample,lookup,lookupRecord,retryFailed};
}

const api={reference,localStore,create};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.ZYPptOCR=api;
})(typeof globalThis!=='undefined'?globalThis:this);
