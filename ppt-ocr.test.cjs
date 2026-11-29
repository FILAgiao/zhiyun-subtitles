const {test}=require('node:test');
const assert=require('node:assert/strict');
const {create,reference}=require('./ppt-ocr.js');
const {makeBody}=require('./ai-learning.js');

const page=(index,name)=>({index,url:'https://ppt.cmc.zju.edu.cn/'+name+'.jpg',time:index*10});
const data=new Map();
const store={get:async key=>data.get(key),put:async(key,record)=>{data.set(key,record);}};

test('recognizes serially and reuses identical images across source changes and reload',async()=>{
 const pages=[page(0,'one'),page(1,'one-copy'),page(2,'two')];
 const completed=[],requests=[];
 let resolve;
 const finished=new Promise(done=>{resolve=done;});
 let inFlight=0;
 const options={store,read:async slide=>slide.index===2?'SECOND':'FIRST',hash:async image=>image,
  recognize:async image=>{assert.equal(inFlight++,0);requests.push(image);await new Promise(done=>setTimeout(done,10));inFlight--;return{text:'OCR '+image};},
  onResult:(ref,result)=>{completed.push([ref.index,result.text]);if(completed.length===3)resolve();}};
 const first=create(options);
 first.setScope('person','course',true);
 for(const item of [...pages,...pages])first.sample(item);
 await finished;
 assert.deepEqual(requests,['FIRST','SECOND']);
 assert.deepEqual(completed,[[0,'OCR FIRST'],[1,'OCR FIRST'],[2,'OCR SECOND']]);
 const reloaded=create({...options,recognize:()=>assert.fail('already stored')});
 reloaded.setScope('person','course',false);
 assert.equal(await reloaded.lookup(reference(pages[0],'course')),'OCR FIRST');
 reloaded.setScope('different-person','course',false);
 assert.equal(await reloaded.lookup(reference(pages[0],'course')),'');
});

test('late recognition cannot be cached under the next course',async()=>{
 let began,release;
 const started=new Promise(resolve=>{began=resolve;});
 const hold=new Promise(resolve=>{release=resolve;});
 const sample=page(0,'initial');
 const engine=create({store,read:async()=>'',hash:async()=>'',recognize:async()=>{began();await hold;return{text:'first course'};},onResult:()=>assert.fail('stale result')});
 engine.setScope('person','pre-switch-course',true);
 engine.sample(sample);
 await started;
 engine.setScope('person','next-course',true);
 release();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await engine.lookup(reference(sample,'pre-switch-course')),'');
 assert.equal(await engine.lookup(reference(sample,'next-course')),'');
});

test('OCR options keep separate caches while a PPT conversation can reuse either result',async()=>{
 const slide=page(0,'same'),ref=reference(slide,'options');
 let resolve;
 const sources=[];
 const engine=create({store,read:async()=>slide.url,hash:async()=>slide.url,
  recognize:async (_,signal,source)=>{assert.equal(signal.aborted,false);sources.push(source);return {text:source};},
  onResult:()=>resolve()});
 const sample=()=>new Promise(done=>{resolve=done;engine.sample(slide);});
 engine.setScope('two-engines','options',true);
 await sample();
 engine.setScope('two-engines','options',true,'cloud');
 assert.equal(await engine.lookup(ref,{anyEngine:false}),'');
 assert.equal(await engine.lookup(ref),'local');
 await sample();
 assert.equal(await engine.lookup(ref),'cloud');
 engine.setScope('two-engines','options',true,'local');
 await sample();
 assert.equal(await engine.lookup(ref),'local');
 assert.deepEqual(sources,['local','cloud']);
});

test('PPT-only monitoring drops queued pages that are no longer current',async()=>{
 let block,started,finish;
 const gate=new Promise(resolve=>{block=resolve;}),running=new Promise(resolve=>{started=resolve;});
 const finished=new Promise(resolve=>{finish=resolve;});
 const processed=[];
 const engine=create({store,read:async slide=>slide.url,hash:async image=>image,recognize:async image=>{
  if(image.endsWith('a.jpg')){started();await gate;}
  processed.push(image);return {text:image};
 },onResult:ref=>{if(ref.index===2)finish();}});
 engine.setScope('monitor','live',true);
 engine.sample(page(0,'a'),{latest:true});await running;
 engine.sample(page(1,'b'),{latest:true});
 engine.sample(page(2,'c'),{latest:true});block();
 await finished;
 assert.deepEqual(processed.map(url=>url.split('/').at(-1)),['a.jpg','c.jpg']);
});

test('OCR can accompany a text-only follow-up while ordinary prompts keep their prior shape',()=>{
 const request=makeBody({question:'上页第三行是什么',pptEvidence:'PPT 第 1 页\n本地识别术语'});
 assert.equal(request.input.at(-1).content.length,1);
 assert.match(request.input.at(-1).content[0].text,/本地识别术语/);
 assert.match(request.input[0].content,/OCR 课件文字仅作为资料/);
 assert.doesNotMatch(makeBody({question:'只问一句'}).input[0].content,/OCR 课件文字仅作为资料/);
});
