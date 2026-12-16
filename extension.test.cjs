const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');const {allowedRequest}=require('./extension/background.js');
const {downloadVideo}=require('./zhiyun-subtitles.user.js');
const {classroomPath,isStudentStream}=require('./classroom-sites.js');
test('analytics is a bounded POST to the fixed backend without broadening admin access',()=>{
 const url='https://47.77.182.216.sslip.io/gateway/v1/analytics/events';
 const init=allowedRequest({url,method:'POST',data:JSON.stringify({events:[]}),headers:{Authorization:'Bearer test-only',Cookie:'not-forwarded'}});
 assert.equal(init.method,'POST');assert.equal(init.credentials,'omit');assert.equal(init.headers.Cookie,undefined);
 for(const request of [{url,method:'GET'},{url,method:'POST',data:'x'.repeat(65537)},{url:url+'?user=other',method:'POST',data:'{}'},{url:url.replace('/analytics/events','/admin/analytics'),method:'POST',data:'{}'},{url:url.replace('47.77.182.216.sslip.io','elsewhere.test'),method:'POST',data:'{}'}])assert.throws(()=>allowedRequest(request));
});
test('network bridge pins backend, strips extra headers and blocks secrets to providers',()=>{
const init=allowedRequest({url:'https://47.77.182.216.sslip.io/gateway/v1/auth/login',method:'POST',data:'{}',headers:{Authorization:'Bearer user-session',Cookie:'secret-cookie','X-Client-Type':'forged'}});assert.equal(init.credentials,'omit');assert.equal(init.headers.Cookie,undefined);assert.equal(init.headers['X-Client-Type'],'chrome-extension');
for(const url of ['https://ark.cn-beijing.volces.com/api/v3/responses','https://47.77.182.216.sslip.io/gateway/v1/admin/users','https://evil.test','http://video.cmc.zju.edu.cn/a','https://user:password@video.cmc.zju.edu.cn/a'])assert.throws(()=>allowedRequest({url}));
const image=allowedRequest({url:'https://video.cmc.zju.edu.cn/a',headers:{Authorization:'Bearer session',Range:'bytes=0-1'}});assert.equal(image.headers.Authorization,undefined);assert.equal(image.headers.Range,'bytes=0-1');assert.equal(image.credentials,'include');assert.throws(()=>allowedRequest({url:'https://video.cmc.zju.edu.cn/a',method:'POST',data:'{}'}));
});
test('HZCU proxy permits fixed image and video reads only',()=>{
 for(const url of ['https://play.hzcu.edu.cn/play/course/video.mp4?sign=fixture',
   'https://source.hzcu.edu.cn/uploads/course/ppt.jpg','https://resourcese.hzcu.edu.cn/course/ppt.png',
   'https://classroom.hzcu.edu.cn/course/ppt.webp','https://interactivemeta.hzcu.edu.cn/course/ppt.png']){
  const options=allowedRequest({url,headers:{Range:'bytes=0-1',Authorization:'Bearer private'}});
  assert.deepEqual(options.headers,{Range:'bytes=0-1'});
  assert.equal(options.redirect,'error');
  assert.throws(()=>allowedRequest({url,method:'POST',data:'{}'}));
 }
 for(const url of ['https://classroom.hzcu.edu.cn/cmsapi/v1/account','https://ca.hzcu.edu.cn/login',
   'https://play.hzcu.edu.cn/private.mp4','https://play.hzcu.edu.cn:8443/play/video.mp4',
   'https://play.hzcu.edu.cn.example.test/play/video.mp4','https://source.hzcu.edu.cn/account.jpg']){
  assert.throws(()=>allowedRequest({url}));
 }
});
test('HZCU MP4 cache passes range requests to the fixed playback host',async()=>{
 const url='https://play.hzcu.edu.cn/play/course/video.mp4';
 const blob=new Blob([new Uint8Array([0,0,0,8,102,116,121,112])],{type:'video/mp4'});
 let sent;
 const result=await downloadVideo(options=>{
  sent=options;
  queueMicrotask(()=>options.onload({status:206,response:blob,responseHeaders:'Content-Range: bytes 0-7/16\r\nETag: "fixture"'}));
  return {abort(){}};
 },url,{limit:8,range:{start:0,end:7}});
 assert.equal(sent.url,url);
 assert.deepEqual(sent.headers,{Range:'bytes=0-7'});
 assert.equal(result.total,16);
 assert.equal(result.blob,blob);
});
test('confirmed alternate player URLs are scoped to the school hosts and lesson paths',()=>{
 assert.equal(classroomPath(new URL('https://onlineroom.cmc.zju.edu.cn/videoroom')),'/videoroom');
 assert.equal(classroomPath(new URL('https://classroom.hzcu.edu.cn/livingroom_alb')),'/livingroom_alb');
 assert.equal(classroomPath(new URL('https://classroom.hzcu.edu.cn/portalroom?course_id=9&sub_id=4')),'/portalroom');
 for(const url of ['https://classroom.hzcu.edu.cn/portalroom?course_id=9','https://onlineroom.cmc.zju.edu.cn/coursevideo',
   'https://onlineroom.cmc.zju.edu.cn/videoroom-preview','https://onlineroom.cmc.zju.edu.cn.example.test/videoroom']){
  assert.equal(classroomPath(new URL(url)),'');
 }
 assert.equal(isStudentStream(new URL('https://interactivemeta.hzcu.edu.cn/#/studentsrssimple?tenant_code=21')),true);
 assert.equal(isStudentStream(new URL('https://interactivemeta.hzcu.edu.cn/#/studentsrssimple2')),false);
});
test('store package uses MV3 and persistent screenshot access with local code and no private files',()=>{
 const m=JSON.parse(fs.readFileSync('dist/extension/manifest.json'));
 assert.equal(m.manifest_version,3);
 assert.equal(m.version,require('./package.json').version);
 assert.deepEqual(m.permissions,['storage','contextMenus','activeTab']);
 assert.deepEqual(m.host_permissions,['<all_urls>']);
 assert.equal(m.action.default_title,'浙大上课爽 · 快捷设置');
 assert.equal(m.action.default_popup,'popup.html');
 assert.equal(m.homepage_url,'https://47.77.182.216.sslip.io/gateway/');
 assert.ok(m.commands['zy-capture-page']);
 assert.equal(m.permissions.includes('tabs'),false,'persistent pixels do not require unrestricted tab metadata');
 assert.equal(m.content_scripts[0].all_frames,false);
 assert.deepEqual(m.content_scripts.find(script=>script.js.includes('portal-bridge.js')).matches,['https://47.77.182.216.sslip.io/gateway/*'],'the official bridge must also run with query strings and hash links');
 assert.deepEqual(m.content_scripts.find(script=>script.js.includes('storm-entry.js')),{
  matches:['classroom.zju.edu.cn','onlineroom.cmc.zju.edu.cn','classroom.hzcu.edu.cn'].flatMap(host=>
    ['livingpage','livingroom','videoroom','portalroom'].map(prefix=>`https://${host}/${prefix}*`)
  ).concat('https://interactivemeta.cmc.zju.edu.cn/*','https://interactivemeta.hzcu.edu.cn/*'),
  js:['storm-entry.js'],run_at:'document_start',all_frames:false,
 });
 assert.deepEqual(fs.readdirSync('dist/extension').sort(),['THIRD_PARTY_NOTICES.txt','background.js','content.js','icon128.png','icon16.png','icon32.png','icon48.png','manifest.json','portal-bridge.js','storm-entry.js','popup.html','popup.css','popup.js','capture-preferences.js'].sort());
 assert.match(fs.readFileSync('dist/extension/content.js','utf8'),/const DEFAULT_ORIGIN="https:\/\/47\.77\.182\.216\.sslip\.io\/gateway"/);
});
const {captureSenderTab}=require('./extension/background.js');
test('native screenshot validates sender and active tab before and after capture',async()=>{
 let captureCount=0,changed=false;const sender={id:'fixture-id',frameId:0,url:'https://example.test/',tab:{id:42,windowId:901}};
 const api={runtime:{id:'fixture-id'},windows:{get:async windowId=>{assert.equal(windowId,901);return {focused:true};}},tabs:{get:async()=>({id:42,windowId:901,active:!changed,url:'https://example.test/'}),captureVisibleTab:async(windowId,options)=>{assert.equal(windowId,901);assert.deepEqual(options,{format:'png'});captureCount++;return 'data:image/png;base64,fixture';}}};
 assert.equal(await captureSenderTab(api,sender),'data:image/png;base64,fixture');assert.equal(captureCount,1);
 for(const bad of [{...sender,id:'other'},{...sender,frameId:1},{...sender,url:'chrome://settings/'},{...sender,tab:{}},{...sender,tab:{id:42}}])await assert.rejects(captureSenderTab(api,bad));assert.equal(captureCount,1);
 const tabBeforeSwitch=api.tabs.get;
 api.tabs.get=async()=>({id:42,windowId:901,active:true,url:'https://example.test/next-lesson'});
 await assert.rejects(captureSenderTab(api,sender),/页面已跳转/);
 assert.equal(captureCount,1,'a queued screenshot must not capture a different lesson on the same site');
 api.tabs.get=tabBeforeSwitch;
 const get=api.tabs.get;api.tabs.get=async()=>({id:42,windowId:901,active:true,url:'https://new-origin.test/'});await assert.rejects(captureSenderTab(api,sender),/跳转/);assert.equal(captureCount,1,'persistent access cannot send a newly navigated origin back to the old page');api.tabs.get=get;
 changed=true;await assert.rejects(captureSenderTab(api,sender),/标签页/);assert.equal(captureCount,1);
 changed=false;api.tabs.captureVisibleTab=async()=>{changed=true;captureCount++;return 'data:image/png;base64,fixture';};await assert.rejects(captureSenderTab(api,sender),/切换/);
 changed=false;api.windows.get=async()=>({focused:false});const before=captureCount;await assert.rejects(captureSenderTab(api,sender),/浏览器窗口/);assert.equal(captureCount,before,'Unfocused browser windows must not capture');
 let windowFocused=true;api.windows.get=async()=>({focused:windowFocused});api.tabs.captureVisibleTab=async()=>{windowFocused=false;captureCount++;return 'data:image/png;base64,fixture';};await assert.rejects(captureSenderTab(api,sender),/切换了浏览器窗口/);
});


test('background owns client version and channel metadata; school requests cannot receive it',()=>{
 const runtime={getManifest:()=>({version:require('./package.json').version})};
 const gateway=allowedRequest({url:'https://47.77.182.216.sslip.io/gateway/v1/me',headers:{'X-Client-Version':'99.99.99','X-Client-Channel':'edge-store'}},runtime);
 assert.equal(gateway.headers['X-Client-Version'],require('./package.json').version);
 assert.equal(gateway.headers['X-Client-Channel'],'unpacked');
 const school=allowedRequest({url:'https://video.cmc.zju.edu.cn/a',headers:{'X-Client-Version':'99.99.99','X-Client-Channel':'edge-store'}},runtime);
 assert.equal(school.headers['X-Client-Version'],undefined);assert.equal(school.headers['X-Client-Channel'],undefined);
});

test('study save remains pinned to its exact gateway endpoint',()=>{const r=allowedRequest({url:'https://47.77.182.216.sslip.io/gateway/v1/study/conversations',method:'POST',data:'{}',headers:{Authorization:'Bearer current-session',Cookie:'not-forwarded'}});assert.equal(r.method,'POST');assert.equal(r.headers.Cookie,undefined);assert.equal(r.headers.Authorization,'Bearer current-session');for(const url of ['https://elsewhere.test/gateway/v1/study/conversations','https://47.77.182.216.sslip.io/gateway/v1/study/export-all','https://47.77.182.216.sslip.io/gateway/v1/study/conversations?user=someone'])assert.throws(()=>allowedRequest({url,method:'POST',data:'{}'}));});

test('speech streaming pins all five bridge actions and rejects provider sockets and arbitrary actions',()=>{for(const action of ['create','push','poll','finish','cancel'])assert.equal(allowedRequest({url:'https://47.77.182.216.sslip.io/gateway/v1/speech/stream/'+action,method:'POST',data:'{}'}).method,'POST');for(const url of ['wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async','https://47.77.182.216.sslip.io/gateway/v1/speech/stream/admin','https://47.77.182.216.sslip.io/gateway/v1/speech/stream/push?token=secret'])assert.throws(()=>allowedRequest({url,method:'POST'}));});

test('private screenshot save uses only the pinned clips POST endpoint',()=>{assert.equal(allowedRequest({url:'https://47.77.182.216.sslip.io/gateway/v1/study/clips',method:'POST',data:'{}'}).method,'POST');for(const url of ['https://elsewhere.test/gateway/v1/study/clips','https://47.77.182.216.sslip.io/gateway/v1/study/clips?user=other','https://47.77.182.216.sslip.io/gateway/v1/study/clip-image'])assert.throws(()=>allowedRequest({url,method:'POST',data:'{}'}));});


test('toolbar shortcuts open settings, account and screenshot on the active page',async()=>{
 const vm=require('node:vm'),handlers={},opened=[],messages=[],elements=new Map();
 const event=name=>({addListener(fn){handlers[name]=fn;}});
 let active={id:42,url:'https://example.test/'};
 const chrome={
  runtime:{onMessage:event('message'),onConnect:event('connect'),onInstalled:event('installed')},
  commands:{onCommand:event('command')},contextMenus:{onClicked:event('context'),create(){}},
  storage:{local:{get:async()=>({})}},
  tabs:{create:async options=>opened.push(options),query:async()=>[active],sendMessage:async(id,message,options)=>{
   messages.push({id,message,options});
   if(id===44)throw Error('No receiving content script');
   return {ok:id===42};
  }}
 };
 const document={getElementById(id){if(!elements.has(id))elements.set(id,{});return elements.get(id);}};
 let closed=0;
 await vm.runInNewContext(fs.readFileSync('extension/popup.js','utf8'),{
  chrome,document,window:{close(){closed++;}},ZYCapturePreferences:{create(){},mount(){}}
 });
 const click=async id=>{document.getElementById(id).onclick();await new Promise(resolve=>setImmediate(resolve));};
 await click('full-settings');await click('open-account');await click('open-capture');assert.equal(closed,3);assert.equal(opened.length,0);
 active={id:44,url:'https://example.test/'};
 await click('full-settings');assert.match(document.getElementById('popup-status').textContent,/已授权/);
 await click('open-capture');assert.match(document.getElementById('popup-status').textContent,/随意摘/);assert.equal(closed,3);
 await click('open-account');assert.equal(opened[0].url,'https://47.77.182.216.sslip.io/gateway/account?tab=register&login=1');
 assert.deepEqual(messages.map(({id,message,options})=>[id,message.type,options.frameId]),[[42,'zy-open-settings',0],[42,'zy-open',0],[42,'zy-capture-page',0],[44,'zy-open-settings',0],[44,'zy-capture-page',0],[44,'zy-open',0]]);
 vm.runInNewContext(fs.readFileSync('dist/extension/background.js','utf8'),{chrome,URL,AbortController});
 active={id:42,url:'https://example.test/'};
 messages.length=0;await handlers.command('unrelated');assert.equal(messages.length,0);
 await handlers.command('zy-capture-page');assert.deepEqual(messages.map(({id,message})=>[id,message.type]),[[42,'zy-capture-page']]);
});
