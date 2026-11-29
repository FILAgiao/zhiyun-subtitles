const test=require('node:test');
const assert=require('node:assert/strict');
const {DEFAULT_KEYWORDS,customKeywords,matchingKeyword,detectCandidate,detectPptCandidate,reviewBody,parseReview,create}=require('./attendance-reminder.js');

test('PPT candidates require attendance text and retain only nearby evidence for AI',()=>{
 const raw='远处的课程内容\n课堂活动\n手 势\n签 到\n请同学操作\n无关页脚';
 const candidate=detectPptCandidate(raw,[]);
 assert.equal(candidate.keyword,'手势签到');
 assert.match(candidate.text,/手 势\n签 到/);
 assert.doesNotMatch(candidate.text,/远处的课程内容|无关页脚/);
 assert.equal(detectPptCandidate('签 到 二 维 码',[]).keyword,'签到二维码');
 assert.equal(detectPptCandidate('出勤码',[]).keyword,'出勤码');
 assert.equal(detectPptCandidate('蓝鲸课堂出勤', ['蓝鲸课堂出勤']).source,'ppt');
 for(const text of ['请扫二维码','答题二维码','九宫格练习','本课程有签到要求'])assert.equal(detectPptCandidate(text,[]),null,text);
 const body=reviewBody([{...candidate,id:1,context:[]}]);
 assert.match(body.input[0].content,/source=ppt/);
 assert.deepEqual(JSON.parse(body.input[1].content),[{id:1,text:candidate.text,context:[],keyword:'手势签到',source:'ppt'}]);
});

test('AI review attaches one classroom image only to its matching candidate',()=>{
 const batch=[{id:1,text:'课件 OCR',context:['近邻字幕'],source:'ppt',keyword:'签到二维码'},{id:2,text:'老师的新字幕',context:[],keyword:'签到'}];
 const image='data:image/png;base64,AA==';
 const body=reviewBody(batch,{id:1,image});
 assert.match(body.input[0].content,/仅供核对编号 1/);
 const [text,attachment]=body.input[1].content;
 assert.equal(text.type,'input_text');
 assert.deepEqual(JSON.parse(text.text),batch);
 assert.deepEqual(attachment,{type:'input_image',image_url:image});
 for(const visual of [{id:3,image},{id:1,image:'https://example.test/photo.png'}])assert.deepEqual(reviewBody(batch,visual),reviewBody(batch));
});

test('QR-only fallback needs opt-in and a concrete attendance cue from AI',async()=>{
 let clock=1000;
 const reviews=[],mail=[];
 const engine=create({delay:0,now:()=>clock,review:async batch=>{
  reviews.push(...batch);
  return new Map(batch.map(row=>[row.id,{kind:'start',reason:'核对画面中的标识',cue:reviews.length>1?'课堂签到':'二维码'}]));
 },send:async row=>{mail.push(row);return 'sent';}});
 const idle=async()=>{for(let count=0;count<50&&engine.state().busy;count++)await new Promise(resolve=>setTimeout(resolve,5));};
 engine.configure('','changes',true);
 engine.enable(null);
 engine.samplePpt('',clock,'','plain-qr',undefined,true);
 assert.equal(engine.state().busy,false);
 engine.configure('','changes',true,false,true);
 assert.equal(engine.needsQr('扫码填问卷'),false);
 assert.equal(engine.needsQr('签到二维码'),false);
 engine.samplePpt('问卷调查',clock,'','survey',undefined,true);
 assert.equal(engine.state().busy,false);
 engine.samplePpt('',clock,'','plain-qr',undefined,true);
 await idle();
 assert.equal(engine.state().records.at(-1).kind,'uncertain');
 assert.match(engine.state().records.at(-1).reason,/未给出具体签到依据/);
 assert.equal(mail.length,0);
 clock+=13000;
 engine.samplePpt('课堂活动',clock,'','labelled-qr',undefined,true);
 await idle();
 assert.equal(reviews.every(row=>row.qrOnly),true);
 assert.equal(mail.length,1);
 assert.equal(mail[0].kind,'start');
});

test('PPT OCR shares state and waits for AI, with one review for successive sign-in frames',async()=>{
 let clock=1000,release,reviewed;
 const held=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{reviewed=resolve;});
 const calls=[],mail=[];
 const engine=create({delay:0,now:()=>clock,review:async batch=>{
  calls.push(...batch);reviewed();await held;
  return new Map(batch.map(item=>[item.id,'start']));
 },send:async item=>{mail.push(item);return 'sent';}});
 engine.enable(null);
 engine.samplePpt('手势签到',clock);
 engine.configure('','changes',true);
 engine.samplePpt('答题二维码',clock);
 engine.samplePpt('手势签到\n已参与 3 人',clock);
 await started;
 assert.equal(engine.state().phase,'unknown');
 assert.deepEqual(mail,[]);
 engine.samplePpt('手势签到\n已参与 15 人',++clock);
 release();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,1);
 assert.equal(mail.length,1);
 assert.equal(mail[0].source,'ppt');
 assert.equal(engine.state().phase,'open');
});

test('an older PPT recognition cannot undo a newer caption decision',async()=>{
 let clock=5000,resolveMail;
 const mail=new Promise(resolve=>{resolveMail=resolve;});
 const engine=create({delay:0,now:()=>clock,review:async batch=>new Map(batch.map(item=>[item.id,item.source==='ppt'?'start':'cancel'])),send:async item=>{resolveMail(item);return 'sent';}});
 engine.configure('','changes',true);
 const row={element:{classList:{contains:()=>false}},original:'今天不用签到'};
 engine.enable(null);
 engine.sample({element:{},contentRows:[row]});
 assert.equal((await mail).kind,'cancel');
 engine.samplePpt('签到二维码',clock-1000);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(engine.state().phase,'cancelled');
 assert.equal(engine.state().records.length,1);
});

test('late OCR uses the subtitle context available when the frame was observed',async()=>{
 let clock=1000,received;
 const reviewed=new Promise(resolve=>{received=resolve;});
 const engine=create({delay:0,now:()=>clock,review:async batch=>{
  received(batch[0]);return new Map(batch.map(item=>[item.id,'mention']));
 },send:()=>assert.fail('mentions do not produce an email')});
 const element={},row=text=>({element:{classList:{contains:()=>false}},original:text});
 const earlier=row('请打开课堂页面'),later=row('我们继续讲下一页');
 engine.configure('','changes',true);
 engine.enable(null);
 engine.sample({element,contentRows:[earlier]});
 clock=4000;
 engine.sample({element,contentRows:[earlier,later]});
 engine.samplePpt('签到二维码',2000);
 assert.deepEqual((await reviewed).context,['请打开课堂页面']);
});

test('an already seen classroom frame cannot reopen a closed alert round',async()=>{
 let clock=1000;
 const mail=[],closed=[];
 const engine=create({delay:0,now:()=>clock,review:async batch=>new Map(batch.map(item=>[item.id,
  item.text.includes('结束')?{kind:'end',reason:'界面标记已结束'}:{kind:'start',reason:'界面正在展示签到'}
 ])),send:async item=>{mail.push(item);return 'sent';},close:async item=>{closed.push(item);}});
 const idle=async()=>{for(let attempt=0;attempt<30&&engine.state().busy;attempt++)await new Promise(resolve=>setTimeout(resolve,5));};
 engine.configure('','start',true);
 engine.enable(null);
 engine.samplePpt('签到二维码',clock,'','image-1');
 await idle();
 engine.samplePpt('签到二维码\n签到已结束',++clock,'','image-end');
 await idle();
 assert.equal(engine.state().phase,'ended');
 assert.equal(closed.length,1,'start-only mode still stops the server reminder');
 clock+=61000;
 engine.samplePpt('签到二维码',clock,'','image-1');
 await idle();
 assert.equal(mail.length,1);
 engine.samplePpt('新的签到二维码',++clock,'','image-2');
 await idle();
 assert.equal(mail.length,2);
 assert.equal(mail[1].reason,'界面正在展示签到');
});

test('replay seek drops an in-flight verdict and does not resend a processed cue',async()=>{
 let release,reviewing,seen;
 const started=new Promise(resolve=>{reviewing=resolve;}),hold=new Promise(resolve=>{release=resolve;});
 const delivered=new Promise(resolve=>{seen=resolve;});
 const sent=[];
 const engine=create({delay:0,review:async (batch,signal)=>{
  if(batch[0].position===32){reviewing(signal);await hold;}
  return new Map(batch.map(item=>[item.id,{kind:'start',reason:'匹配当前播放位置的签到字幕'}]));
 },send:async row=>{sent.push(row.position);seen(row);return 'sent';}});
 engine.configure('','changes',true,true);
 engine.enable(null);
 engine.sampleReplay({original:'请大家现在签到'},32);
 const signal=await started;
 engine.seek();
 assert.equal(signal.aborted,true);
 engine.sampleReplay({original:'请大家现在打卡'},104);
 release();
 const result=await delivered;
 assert.equal(result.position,104);
 assert.deepEqual(engine.state().records.map(row=>row.position),[104]);
 await new Promise(resolve=>setImmediate(resolve));
 engine.seek();
 engine.sampleReplay({original:'请大家现在打卡'},104);
 assert.equal(engine.state().busy,false);
 assert.deepEqual(sent,[104]);
});

test('seeking into a completed replay round skips a different capture of that round',async()=>{
 let clock=1000;
 const sent=[];
 const engine=create({delay:0,now:()=>clock,review:async batch=>new Map(batch.map(item=>[item.id,item.text.includes('结束')?'end':'start'])),
  send:async item=>{sent.push([item.kind,item.position]);return 'sent';}});
 const idle=async()=>{for(let attempt=0;attempt<30&&engine.state().busy;attempt++)await new Promise(resolve=>setTimeout(resolve,5));};
 engine.configure('','changes',true,true);
 engine.enable(null);
 engine.samplePpt('签到二维码\n已参与 3 人',clock,'','first-frame',10);
 await idle();
 engine.sampleReplay({start:20,original:'本轮签到结束'},20);
 await idle();
 engine.seek();
 engine.samplePpt('签到二维码\n已参与 32 人',++clock,'','different-frame',15);
 assert.equal(engine.state().busy,false);
 engine.samplePpt('签到二维码',++clock,'','next-frame',30);
 await idle();
 assert.deepEqual(sent,[['start',10],['end',20],['start',30]]);
});

test('turning off PPT evidence discards an in-flight result without stopping subtitle reminders',async()=>{
 let release,begin,sent;
 const held=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{begin=resolve;});
 const mail=new Promise(resolve=>{sent=resolve;});
 const engine=create({delay:0,review:async batch=>{
  if(batch.some(item=>item.source==='ppt')){begin();await held;}
  return new Map(batch.map(item=>[item.id,item.source==='ppt'?'start':'cancel']));
 },send:async item=>{sent(item);return 'sent';}});
 engine.configure('','changes',true);engine.enable(null);
 engine.samplePpt('手势签到',Date.now());await started;
 engine.configure('','changes',false);release();
 const row={element:{classList:{contains:()=>false}},original:'今天不用签到'};
 engine.sample({element:{},contentRows:[row]});
 assert.equal((await mail).kind,'cancel');
 assert.deepEqual(engine.state().records.map(item=>item.kind),['cancel']);
});

test('bounded local phrases and a split caption match without a regular expression from the user',()=>{
 assert.deepEqual(customKeywords('打卡， 课堂出勤\n课堂出勤;[a-z]'),['打卡','课堂出勤','[a-z]']);
 assert.equal(matchingKeyword('到了','大家现在签',DEFAULT_KEYWORDS),'签到');
 assert.equal(matchingKeyword('我们换上一页','大家刚刚签到',DEFAULT_KEYWORDS),'');
 assert.equal(matchingKeyword('aaa','',customKeywords('[a-z]')),'');
 const words=Array.from({length:55},(_,i)=>'自定义词'+String(i).padStart(2,'0')+'甲乙丙丁戊己庚辛壬癸一二');
 assert.deepEqual(customKeywords(words.join('\n')),words.slice(0,50));
});

test('finite variants and three live fragments preserve the original evidence',()=>{
 const find=(text,...recent)=>detectCandidate(text,recent,DEFAULT_KEYWORDS);
 for(const text of ['签一个到','签、到','打了个卡','打一个卡'])assert.equal(find(text)?.indirect,false,text);
 assert.deepEqual(find('到','请大家签','一个'),{keyword:'签到',text:'请大家签\n一个\n到',indirect:false});
 assert.equal(find('到了','材料先签。'),null);
 assert.equal(find('我们继续下一页','刚刚已经签到'),null);
 assert.equal(find('需要签合同，直到下个月'),null);
});

test('indirect cues require multiple signals and filter explicit non-attendance codes',()=>{
 const find=(text,...recent)=>detectCandidate(text,recent,DEFAULT_KEYWORDS);
 assert.equal(find('给你们两分钟','打开课堂 App','扫屏幕上的码')?.indirect,true);
 assert.equal(find('扫一下，给大家两分钟','打开课堂 App','屏幕上有个二维码')?.indirect,true);
 assert.equal(find('请点一下出勤')?.indirect,true);
 assert.equal(find('扫码，给你们两分钟'),null);
 assert.equal(find('给你们两分钟','打开课堂 App','扫这个码去投票'),null);
 assert.equal(find('扫答题二维码，给你们两分钟','打开课堂 App'),null);
 assert.equal(find('接下来开始签到','刚才用的是答题码')?.indirect,false);
});

test('a classification must cover the exact candidate IDs with known states',()=>{
 const batch=[{id:1},{id:2}];
 assert.equal(parseReview({output_text:'[{"id":2,"kind":"cancel"},{"id":1,"kind":"start"}]'},batch).get(1),'start');
 for(const raw of ['[]','[{"id":1,"kind":"start"},{"id":1,"kind":"cancel"}]','[{"id":1,"kind":"mail"},{"id":2,"kind":"cancel"}]'])
  assert.throws(()=>parseReview({output_text:raw},batch));
});

test('only fresh finalized hits are reviewed, and an AI-confirmed reversal bypasses duplicate suppression',async()=>{
 const drafts=new WeakSet(),make=original=>{const element={classList:{contains:()=>drafts.has(element)}};return {original,element};};
 const pane={},previous=make('历史签到'),regular=make('现在这张图讲的是损失函数'),first=make('今天不用签到'),second=make('还是请大家打卡'),third=make('还没打卡的抓紧'),draft=make('结束签到');
 drafts.add(draft.element);
 const batches=[],mail=[];
 let flushed;
 const done=new Promise(resolve=>{flushed=resolve;});
 const engine=create({delay:0,review:async batch=>{
  batches.push(batch);
  return new Map(batch.map((row,i)=>[row.id,['cancel','start','start'][i]]));
 },send:async entry=>{mail.push(entry.kind);return 'sent';},onChange:state=>{if(state.records.length===3&&!state.busy)flushed();}});
 const snapshot=contentRows=>({element:pane,contentRows});
 engine.enable(snapshot([previous]));
 engine.sample(snapshot([previous,regular,first,second,third,draft]));
 await done;
 assert.equal(batches.length,1);
 assert.deepEqual(batches[0].map(item=>item.text),[first.original,second.original,third.original]);
 assert.ok(batches[0][0].context.includes(regular.original));
 assert.deepEqual(mail,['cancel','resume']);
 assert.equal(engine.state().phase,'open');
 engine.disable();
});

test('AI failure and an aborted old course cannot update attendance or send',async()=>{
 const row=original=>({original,element:{classList:{contains:()=>false}}}),pane={};
 const candidate={element:pane,contentRows:[row('大家现在签到')]};
 let calls=0,release,start,rejected;
 const running=new Promise(resolve=>{start=resolve;});
 const failed=new Promise(resolve=>{rejected=resolve;});
 const held=new Promise(resolve=>{release=resolve;});
 const engine=create({delay:0,review:async batch=>{
  if(++calls===1){start();await held;return new Map([[batch[0].id,'start']]);}
  throw Error('invalid model response');
 },send:()=>assert.fail('unconfirmed or old events cannot send'),onChange:state=>{if(state.error)rejected();}});
 engine.enable(null);
 engine.sample(candidate);
 await running;
 engine.reset();
 release();
 engine.enable(null);
 engine.sample(candidate);
 await failed;
 assert.equal(engine.state().phase,'unknown');
 assert.equal(engine.state().records[0].kind,'uncertain');
 engine.disable();
});

test('the short window excludes old and expired cues and prefers explicit candidates under load',async()=>{
 const row=original=>({original,element:{classList:{contains:()=>false}}}),pane={};
 const history=[row('打开课堂 App'),row('扫屏幕上的码')];
 const reviewed=[];
 let clock=10000,resolve;
 const done=new Promise(doneResolve=>{resolve=doneResolve;});
 const engine=create({now:()=>clock,delay:0,review:async batch=>{
  reviewed.push(...batch);
  return new Map(batch.map(item=>[item.id,'mention']));
 },send:()=>assert.fail('mentions cannot send'),onChange:state=>{if(state.records.length===10&&!state.busy)resolve();}});
 const snapshot=contentRows=>({element:pane,contentRows});
 engine.enable(snapshot(history));
 const notEnough=[...history,row('给你们两分钟'),row('打开课堂 App')];
 engine.sample(snapshot(notEnough));
 assert.equal(engine.state().busy,false,'historical rows cannot complete a cue');
 clock+=10001;
 engine.sample(snapshot(notEnough.concat(row('扫码，给你们两分钟'))));
 assert.equal(engine.state().busy,false,'expired cues cannot complete a new candidate');
 const fresh=[row('打开课堂 App'),row('扫屏幕上的码'),row('给你们两分钟')];
 engine.reset();
 engine.enable(null);
 const explicit=Array.from({length:9},(_,i)=>row('签到指令 '+i));
 engine.sample(snapshot([...fresh,...explicit]));
 await done;
 assert.deepEqual(reviewed.map(item=>item.text),explicit.map(item=>item.original));
 assert.equal(engine.state().records.find(item=>item.indirect)?.kind,'uncertain');
 engine.disable();
});
