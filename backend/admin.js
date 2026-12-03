'use strict';
const $=id=>document.getElementById(id),APP='zhiyun-subtitles',prefix=location.pathname.replace(/\/admin\/?$/,'');
const ADMIN_SESSION='gateway-admin-session';
function savedLogin(){try{return sessionStorage.getItem(ADMIN_SESSION)||'';}catch{return '';}}
function saveLogin(value){try{value?sessionStorage.setItem(ADMIN_SESSION,value):sessionStorage.removeItem(ADMIN_SESSION);}catch{}}
let token=savedLogin(),generation=0,admin=false,activeTab='analytics',busy=false;
const num=v=>Number(v||0).toLocaleString('zh-CN'),date=v=>v?new Date(v*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
const planNames={free:'基础免费',trial:'免费体验',pro:'PRO',ultra:'Ultra',legacy:'原有授权'};
const feature={translation:'逐句翻译',translation_context:'术语翻译',learning:'AI 讲解',alignment:'语音校准',storm_reading:'暴风吸入 · AI 整理'},states={complete:'已完成',unknown:'待核对',reserved:'处理中',released:'失败 · 已释放额度'};
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error);}
async function api(path,body,auth=token){
 const response=await fetch(prefix+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-App-Id':APP,'X-Client-Type':'admin-web',...(auth?{Authorization:'Bearer '+auth}:{})},...(body===undefined?{signal:AbortSignal.timeout(15000)}:{body:JSON.stringify(body)}),credentials:'omit',cache:'no-store',redirect:'error'});
 let data;
 try{data=await response.json();}catch{if(response.ok)throw Error('服务器返回了无法读取的响应');data={error:'服务器返回了无法读取的响应'};}
 if(!response.ok){
  const invalid=['admin_session_invalid','account_disabled'].includes(data?.error_code)||['请登录或重新登录','账号已停用，请联系管理员'].includes(data?.error);
  if(response.status===401&&auth&&auth===token&&invalid)reset();
  const error=Error(data?.error||'服务请求失败');error.status=response.status;throw error;
 }
 return data;
}
function reset(){generation++;renderPlanSettings(null);clearAnalytics();activeTab='analytics';admin=false;operationsData=null;operationsLoad++;creditPending=null;sessionStorage.removeItem('gateway-admin-credit-pending');token='';saveLogin('');$('dashboard').hidden=true;$('account').hidden=true;$('login-panel').hidden=false;$('login-password').value='';$('official-prompt-list').replaceChildren();$('official-prompt-form').reset();$('operations-content').hidden=true;$('operations-tab').hidden=true;$('manual-credit-form').reset();$('cost-rate-form').reset();$('access-settings-form').reset();$('credit-user').replaceChildren(el('option','选择账号'));$('credit-user').firstChild.value='';for(const id of ['credit-submit','rate-submit','access-submit','operations-refresh'])$(id).disabled=false;for(const id of ['credit-status','rate-status','access-status'])$(id).textContent='';for(const id of ['users-body','calls-body','sessions-body','actions-body','operations-users','operations-models','operations-credits','operations-rates','operations-alerts','operations-stats','operations-configured-cost','operations-coverage-total','operations-coverage-bar','operations-coverage-legend','operations-reconciliation-body','operations-reconciliation-summary'])$(id).replaceChildren();}
function el(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function td(row,primary,secondary,className){const cell=el('td',primary,className);if(secondary)cell.append(el('small',secondary));row.append(cell);return cell;}
function empty(body,columns,message='暂无记录'){
 if(body.children.length)return;
 const row=el('tr'),cell=el('td',message,'table-empty');
 cell.colSpan=columns;row.append(cell);body.append(row);
}
function renderExtensionVersions(data){
 const panel=$('extension-versions');
 if(!panel)return;
 panel.hidden=!data;
 if(!data)return;
 const body=$('extension-versions-body'),total=data.total_users,target=data.target_version;
 const share=count=>total?new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(count/total):'—';
 $('extension-versions-summary').textContent=target
  ?'目标版本 '+target+' · '+num(data.target_users)+' / '+num(total)+' 个账号'+(total?'（'+share(data.target_users)+'）':'')
  :'近 '+num(data.days)+' 天共 '+num(total)+' 个扩展账号 · 尚未配置目标版本';
 $('extension-versions-scope').textContent='只统计过去 '+num(data.days)+' 天有服务端活动记录的登录扩展账号。每个账号按最近一次扩展活动归类。';
 body.replaceChildren();
 for(const item of data.versions){
  const row=el('tr');
  td(row,item.version||'版本未知',item.version&&item.version===target?'目标版本':undefined);
  td(row,num(item.users));td(row,share(item.users));body.append(row);
 }
 empty(body,3,'这段时间暂无扩展活动记录');
}
function tab(name){if(['analytics','operations','users','actions','prompts'].includes(name)&&!admin)name='calls';activeTab=name;if(name==='analytics')void loadAnalytics();if(name==='prompts')void loadOfficialPrompts();if(name==='operations')void loadOperations();$('account-controls').hidden=!admin||name!=='users';$('stats').hidden=['analytics','operations'].includes(name);document.querySelector('.heading h1').textContent=name==='analytics'?'学习运营概览':'用量一眼看清';$('period').textContent=name==='analytics'?'让每一次学习都有数 · 管理员工作台':name==='operations'?$('operations-month').value+' · 运营月份按 UTC，记录按北京时间':$('period').dataset.general||'';for(const key of ['analytics','operations','users','calls','sessions','actions','prompts']){$(key+'-panel').hidden=key!==name;document.querySelector('[data-tab="'+key+'"]').setAttribute('aria-selected',String(key===name));}}
function render(data){
 renderPlanSettings(data.plan_templates,data.registration_plan);
 admin=true;$('who').textContent=data.account.username||data.account.email;$('role-label').textContent='管理员总览';
 for(const id of ['users-tab','operations-tab','analytics-tab','actions-tab','prompts-tab'])$(id).hidden=false;
 $('period').textContent=data.month+' · 月份按 UTC，记录按北京时间';$('period').dataset.general=$('period').textContent;
 const totals=data.totals;$('stats').replaceChildren();for(const [label,value,hint] of [['调用次数',totals.requests,'所有 APP 本月累计'],['Token',totals.total_tokens,'输入 '+num(totals.input_tokens)+' / 输出 '+num(totals.output_tokens)],['语音秒数',Math.round(totals.audio_seconds*100)/100,'本月提交的有效音频'],['截图数量',totals.images,'本月模型输入图片']]){const card=el('article',undefined,'stat');card.append(el('small',label),el('strong',num(value)),el('span',hint));$('stats').append(card);}
 const users=$('users-body');users.replaceChildren();if(admin)for(const u of data.users)for(const g of u.grants){const row=el('tr');td(row,u.username,u.email);td(row,(u.is_admin?'管理员':'用户')+' · '+(planNames[g.plan]||'原有授权')+(u.enabled===0?' · 已停用':''),['learning','translation','speech'].filter(k=>g[k]).map(k=>({learning:'AI',translation:'翻译',speech:'校准'}[k])).join(' / ')+(g.enabled===0?' · 应用已暂停':'')+(g.expires?' · 到期 '+date(g.expires):''));td(row,g.app);td(row,num(g.usage.requests)+' / '+num(g.usage.request_limit??g.request_limit));td(row,num(g.usage.total_tokens),g.usage.translation_chars==null?undefined:'专用翻译 '+num(g.usage.translation_chars)+' / '+num(g.usage.translation_limit)+' 字符');td(row,num(g.usage.audio_seconds)+' / '+num(g.usage.audio_limit??g.audio_limit));const cell=td(row,'');const edit=el('button','调整');edit.type='button';edit.addEventListener('click',()=>{editGrant(u,g);$('set-quota').scrollIntoView({block:'center',behavior:'smooth'});});cell.append(edit);users.append(row);}empty(users,7);filterUsers();const actions=$('actions-body');actions.replaceChildren();if(admin)for(const a of data.actions||[]){const row=el('tr');td(row,date(a.created),a.actor_name);td(row,a.target_name,a.app);td(row,({create_user:'创建账号',set_quota:'调整权限与额度',disable:'停用账号',enable:'恢复账号',reset_password:'重置密码',prompt_save:'保存官方提示词',prompt_delete:'删除官方提示词',credit:'追加本月额度',manual_credit:'人工记账与赠送',cost_rate:'配置模型费率',access_settings:'调整申请与充值渠道',registration_plan:'保存注册默认套餐',plan_template:'保存套餐配置'})[a.action]||a.action);let detail={};try{detail=JSON.parse(a.details||'{}');}catch{}td(row,Object.entries(detail).map(([k,v])=>({plan:'账号套餐',request_limit:'月调用次数',audio_limit:'月语音秒数',learning:'AI 问答',translation:'字幕翻译',speech:'语音校准',enabled:'应用启用',expires:'有效期'}[k]||k)+'：'+(k==='plan'?(planNames[v]||v):k==='expires'?(v?date(v):'长期'):typeof v==='boolean'?(v?'开':'关'):v)).join('；'));actions.append(row);}empty(actions,4);
 const calls=$('calls-body');calls.replaceChildren();
 for(const c of data.calls){
  const row=el('tr');
  td(row,date(c.created),c.username);
  td(row,c.app,feature[c.feature]||c.kind);
  td(row,c.model||c.kind,undefined,'model');
  td(row,num(c.input_tokens)+' / '+num(c.output_tokens),'总量 '+num(c.total_tokens));
  td(row,num(c.image_count)+' 张 / '+num(c.audio_seconds)+' 秒');
  const storm=c.feature==='storm_reading';
  const units=c.state==='released'?0:c.quota_units??1;
  const detail=storm?('共 '+num(c.storm_pages_requested||1)+' 页 · '+(c.state==='reserved'?'预留 ':'结算 ')+num(units)+' 次')
    :(c.finished?'耗时约 '+Math.max(0,c.finished-c.created)+' 秒':'尚未结算');
  td(row,states[c.state]||c.state,detail,'state');
  calls.append(row);
 }
 empty(calls,6);
 const sessions=$('sessions-body');sessions.replaceChildren();for(const s of data.sessions){const row=el('tr');td(row,s.username,s.email);td(row,s.app,[s.client,s.client_version||'版本未知',({"chrome-store":'Chrome 商店',"edge-store":'Edge 商店',unpacked:'本地测试',userscript:'油猴'})[s.client_channel]||'渠道未知'].join(' · '));td(row,date(s.started));td(row,date(s.last_seen));td(row,date(s.ended));const recent=!s.ended&&(s.expires==null||s.expires>Date.now()/1000)&&Date.now()/1000-s.last_seen<=90;td(row,s.ended?'已退出':s.expires!=null&&s.expires<Date.now()/1000?'会话已过期':recent?'最近 90 秒活跃':'暂未活动');sessions.append(row);}empty(sessions,6);
 renderExtensionVersions(data.extension_versions);
 $('login-panel').hidden=true;$('dashboard').hidden=false;$('account').hidden=false;tab(activeTab);
}
async function refresh(){
 const own=generation,data=await api('/v1/admin/overview');
 if(own!==generation)return;
 render(data);return data;
}
$('login-form').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;$('login-button').disabled=true;try{const data=await api('/v1/admin/login',{email:$('login-name').value.trim(),password:$('login-password').value},'');if(typeof data.token!=='string'||!data.token)throw Error('后台登录响应异常');token=data.token;generation++;saveLogin(token);$('login-password').value='';await refresh();notice('已登录。');}catch(error){notice(error.message,true);}finally{busy=false;$('login-button').disabled=false;}});
$('logout').addEventListener('click',async()=>{const old=token;reset();try{await api('/v1/admin/logout',{},old);notice('已退出。');}catch(e){notice('本机已退出；服务器会话撤销失败，请稍后检查。',true);}});

let planTemplates = {}, quotaSnapshot = null, quotaUseTemplate = false;
const planFeatures = {learning: 'AI 问答', translation: '字幕翻译', speech: '语音智能校准'};

function describePlan(template) {
 if (!template) return '';
 const features = Object.keys(planFeatures).filter(key => template[key]).map(key => planFeatures[key]);
 return '每月 ' + num(template.request_limit) + ' 次调用 · ' + num(template.translation_limit) + ' 字符专用翻译 · ' + num(template.audio_limit) + ' 秒语音。'
  + (features.length ? ' 包含' + features.join('、') + '。' : ' 仅基础功能。');
}

function fillSelectedTemplate() {
 const template = planTemplates[$('template-plan').value];
 $('template-requests').value = template?.request_limit ?? '';
 $('template-audio').value = template?.audio_limit ?? '';
 $('template-translation-limit').value = template?.translation_limit ?? '';
 for (const key of Object.keys(planFeatures)) $('template-' + key).checked = !!template?.[key];
}

function previewRegistrationPlan() {
 $('registration-plan-note').textContent = describePlan(planTemplates[$('registration-plan').value]);
}

function previewNewPlan() {
 $('new-plan-note').textContent = describePlan(planTemplates[$('new-plan').value]);
}

function renderPlanSettings(templates, registration) {
 planTemplates = templates || {};
 $('plan-settings').hidden = !templates;
 if (!templates) {
  $('plan-template-form').reset();
  $('registration-plan-form').reset();
  $('set-quota').reset();
  $('quota-user').value = '';
  $('quota-name').value = '';
  quotaSnapshot = null;
  syncQuotaPlan(false);
 }
 $('registration-plan').value = registration?.plan || 'free';
 fillSelectedTemplate();
 previewRegistrationPlan();
 previewNewPlan();
 if (quotaUseTemplate) syncQuotaPlan(true);
 operationMessage('template-status', '');
 operationMessage('registration-plan-status', '');
}

$('template-plan').addEventListener('change', () => {
 fillSelectedTemplate();
 operationMessage('template-status', '');
});
$('registration-plan').addEventListener('change', previewRegistrationPlan);
$('new-plan').addEventListener('change', previewNewPlan);

async function savePlanSettings(event, endpoint, buttonId, statusId, body, confirmation) {
 event.preventDefault();
 if (!admin || busy || $('plan-settings').hidden) return;
 const own = generation, button = $(buttonId);
 busy = true;
 button.disabled = true;
 operationMessage(statusId, '正在保存…');
 try {
  const result = await api(endpoint, body);
  if (own !== generation) return;
  renderPlanSettings(result.plan_templates, result.registration_plan);
  operationMessage(statusId, confirmation);
 } catch (error) {
  if (own === generation) operationMessage(statusId, error.message, true);
 } finally {
  busy = false;
  button.disabled = false;
 }
}

$('plan-template-form').addEventListener('submit', event => savePlanSettings(
 event, '/v1/admin/plan-templates', 'template-submit', 'template-status', {
  plan: $('template-plan').value,
  request_limit: $('template-requests').valueAsNumber,
  audio_limit: $('template-audio').valueAsNumber,
  translation_limit: $('template-translation-limit').valueAsNumber,
  ...Object.fromEntries(Object.keys(planFeatures).map(key => [key, $('template-' + key).checked]))
 }, '套餐配置已保存。'));
$('registration-plan-form').addEventListener('submit', event => savePlanSettings(
 event, '/v1/admin/registration-plan', 'registration-plan-submit', 'registration-plan-status',
 {plan: $('registration-plan').value}, '已保存，之后完成注册的账号将使用此套餐。'));

for (const id of ['new-expires', 'quota-expires']) {
 const select = $(id);
 for (let months = 1; months <= 36; months++) {
  const option = el('option', months + ' 个月');
  option.value = String(months);
  select.append(option);
 }
}

function grantFields(prefix, useTemplate) {
 const duration = $(prefix + '-expires').value;
 return {
  plan: $(prefix + '-plan').value,
  enabled: $(prefix + '-enabled').checked,
  use_template: useTemplate,
  ...(duration === 'keep' ? {} : {duration_months: duration === 'long' ? null : Number(duration)})
 };
}

function syncQuotaPlan(applyTemplate) {
 const plan = $('quota-plan').value, template = planTemplates[plan];
 quotaUseTemplate = !!(applyTemplate && template && quotaSnapshot);
 const source = quotaUseTemplate ? template : quotaSnapshot;
 for (const [suffix, key] of [['requests', 'request_limit'], ['audio', 'audio_limit'], ['translation-limit', 'translation_limit']]) {
  const input = $('quota-' + suffix);
  input.value = source?.[key] ?? '';
  input.readOnly = quotaUseTemplate;
 }
 for (const key of Object.keys(planFeatures)) {
  const input = $('quota-' + key);
  input.checked = !!source?.[key];
  input.disabled = plan !== 'legacy';
 }
 $('quota-apply-template').disabled = !template || !quotaSnapshot || quotaUseTemplate;
 $('quota-plan-note').textContent = quotaUseTemplate ? describePlan(template)
  : quotaSnapshot ? '当前显示该账号的配置。' : '';
}

function editGrant(user, grant) {
 quotaSnapshot = grant;
 $('quota-user').value = user.id;
 $('quota-name').value = user.username;
 $('quota-app').value = grant.app;
 $('quota-plan').value = grant.plan || 'legacy';
 $('quota-enabled').checked = !!grant.enabled;
 $('quota-expires').value = 'keep';
 $('quota-expiry-note').textContent = (grant.expires ? '当前到期 ' + date(grant.expires) + '。' : '当前长期有效。')
  + ' 按月选择时，从保存时起算。';
 $('manage-user').value = user.id;
 $('manage-name').value = user.username;
 syncQuotaPlan(false);
}

$('quota-plan').addEventListener('change', () => syncQuotaPlan(true));
$('quota-apply-template').addEventListener('click', () => syncQuotaPlan(true));
$('refresh').addEventListener('click',async()=>{try{await refresh();notice('记录已刷新。');}catch(e){notice(e.message,true);}});
for(const button of document.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>tab(button.dataset.tab));

$('create-user').addEventListener('submit', async event => {
 event.preventDefault();
 if (!admin || busy) return;
 busy = true;
 const button = event.currentTarget.querySelector('button.primary');
 button.disabled = true;
 notice('正在创建账号…');
 try {
  await api('/v1/admin/users', {
   username: $('new-name').value.trim(),
   email: $('new-email').value.trim(),
   password: $('new-password').value,
   app: $('new-app').value.trim(),
   ...grantFields('new', true)
  });
  $('new-password').value = '';
  $('new-password').type = 'password';
  await refresh();
  notice('用户已创建，可以在浏览器扩展中登录。');
 } catch (error) {
  notice(error.message, true);
 } finally {
  busy = false;
  button.disabled = false;
 }
});

$('set-quota').addEventListener('submit', async event => {
 event.preventDefault();
 if (!admin || busy) return;
 if (!quotaSnapshot) {
  notice('请先点击用户的“调整”。', true);
  return;
 }
 busy = true;
 const button = event.currentTarget.querySelector('button.primary');
 const userId = Number($('quota-user').value), app = $('quota-app').value.trim();
 const body = {user_id: userId, app, ...grantFields('quota', quotaUseTemplate)};
 if (!quotaUseTemplate) {
  body.request_limit = $('quota-requests').valueAsNumber;
  body.audio_limit = $('quota-audio').valueAsNumber;
  body.translation_limit = $('quota-translation-limit').valueAsNumber;
  if (body.plan === 'legacy') {
   for (const key of Object.keys(planFeatures)) body[key] = $('quota-' + key).checked;
  }
 }
 button.disabled = true;
 notice('正在保存权限与额度…');
 try {
  await api('/v1/admin/grants', body);
  const data = await refresh();
  const user = data?.users?.find(item => item.id === userId);
  const grant = user?.grants.find(item => item.app === app);
  if (grant) editGrant(user, grant);
  notice('额度已更新，权限已保存。');
 } catch (error) {
  notice(error.message, true);
 } finally {
  busy = false;
  button.disabled = false;
 }
});
function filterUsers(){const value=$('user-search').value.trim().toLowerCase();for(const row of $('users-body').children)row.hidden=value&&!row.textContent.toLowerCase().includes(value);}
$('user-search').addEventListener('input',filterUsers);
$('generate-password').addEventListener('click',()=>{const bytes=crypto.getRandomValues(new Uint8Array(18));$('new-password').value=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');$('new-password').type='text';notice('已生成密码，创建前请复制保存并单独发给测试用户。');});
$('manage-action').addEventListener('change',()=>{const reset=$('manage-action').value==='reset_password';$('reset-password-label').hidden=!reset;$('reset-password').required=reset;});
$('manage-account').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;if(!$('manage-user').value){notice('先在用户表格点“调整”选择账号。',true);return;}busy=true;notice('正在执行账号操作…');const button=e.currentTarget.querySelector('button.primary');button.disabled=true;try{await api('/v1/admin/accounts',{user_id:Number($('manage-user').value),action:$('manage-action').value,...($('manage-action').value==='reset_password'?{password:$('reset-password').value}:{})});$('reset-password').value='';await refresh();notice('账号操作已完成。');}catch(error){notice(error.message,true);}finally{busy=false;button.disabled=false;}});


function newOfficialPrompt(){ $('official-prompt-form').reset();$('official-prompt-id').value='';$('official-prompt-revision').value='0'; }
async function loadOfficialPrompts(){
 const own=generation;if(!admin||!token)return;
 try{const data=await api('/v1/admin/prompts');if(own!==generation)return;
  $('official-prompt-list').replaceChildren();for(const item of data.prompts){const row=el('article',undefined,'card');row.append(el('strong',item.label+(item.enabled?' · 已启用':' · 已停用')),el('p',item.prompt));
   const edit=el('button','编辑');edit.type='button';edit.onclick=()=>{$('official-prompt-id').value=item.id;$('official-prompt-revision').value=item.revision;$('official-prompt-label').value=item.label;$('official-prompt-text').value=item.prompt;$('official-prompt-enabled').checked=!!item.enabled;$('official-prompt-form').scrollIntoView({block:'center'});};row.append(edit);
   const remove=el('button','删除');remove.type='button';remove.onclick=async()=>{if(!confirm('删除官方提示词“'+item.label+'”？'))return;remove.disabled=true;try{await api('/v1/admin/prompts/delete',{id:item.id,revision:item.revision});if(own===generation)await loadOfficialPrompts();}catch(e){if(own===generation)$('official-prompt-status').textContent=e.message;}finally{remove.disabled=false;}};row.append(remove);$('official-prompt-list').append(row);}
  $('official-prompt-status').textContent='官方提示词已刷新。修改后，用户重新登录、回到页面或点击刷新即可获取，页面可见时每五分钟自动刷新。';
 }catch(e){if(own===generation)$('official-prompt-status').textContent=e.message;}
}
$('official-prompt-refresh').onclick=()=>{void loadOfficialPrompts();};$('official-prompt-new').onclick=newOfficialPrompt;
$('official-prompt-form').onsubmit=async e=>{e.preventDefault();const button=e.currentTarget.querySelector('[type=submit]');if(button.disabled)return;button.disabled=true;const own=generation;
 try{await api('/v1/admin/prompts/save',{...($('official-prompt-id').value?{id:$('official-prompt-id').value}:{}),revision:Number($('official-prompt-revision').value),label:$('official-prompt-label').value,prompt:$('official-prompt-text').value,enabled:$('official-prompt-enabled').checked});if(own!==generation)return;newOfficialPrompt();await loadOfficialPrompts();}
 catch(e){if(own===generation)$('official-prompt-status').textContent=e.message;}finally{button.disabled=false;}
};


// Private operations data never loads for ordinary accounts.
let operationsData=null,operationsLoad=0,creditPending=readPendingCredit();
function readPendingCredit(){try{const value=JSON.parse(sessionStorage.getItem('gateway-admin-credit-pending')||'null');return value&&typeof value.fingerprint==='string'&&typeof value.key==='string'?value:null;}catch{return null;}}
$('operations-month').value=new Date().toISOString().slice(0,7);
function operationMessage(id,message,error=false){$(id).textContent=message;$(id).classList.toggle('error',error);}
function money(value,precision=6){if(value===null||value===undefined||value==='')return '未填写';const n=Number(value);if(!Number.isFinite(n))return '未知';if(n>0&&n<Math.pow(10,-precision))return '< '+Math.pow(10,-precision).toFixed(precision);return n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:precision});}
function configuredCostText(item){const complete=item.pricing_complete===true&&analyticsKnown(item.estimated_cost_cny);return '历史配置费率：'+(complete?money(item.estimated_cost_cny)+' 元':Number(item.priced_calls)>0?'已计价部分 '+money(item.known_cost_cny)+' 元；其余未知':'未配置或待核对');}
const pricingReasons={unsettled:'Token 用量未确认',missing_usage:'缺少 Token 用量',invalid_usage:'Token 用量无效',unknown_model:'模型费率缺失',invalid_cache_usage:'缓存用量无效',unknown_cache_price:'缓存费率缺失',missing_audio_duration:'音频时长待确认',concurrent_subscription:'并发包月需查账单',unknown_asr_resource:'语音资源费率缺失'};
function pricingReasonText(estimate){return Object.entries(estimate?.unknown_reasons||{}).map(([reason,count])=>num(count)+' 次 '+(pricingReasons[reason]||'费用待核对')).join(' · ');}
function referenceAmount(estimate){return estimate.complete||estimate.priced_calls?money(estimate.known_amount_cny):'待核对';}
function asrEstimateText(asr){return asr?.priced_calls||asr?.unpriced_calls?'ASR '+referenceAmount(asr)+(asr.priced_calls?' 元':''):'';}
function asrCoverage(asr){
 if(!asr)return '';
 return [
  asr.estimated_seconds?num(asr.estimated_seconds)+' 秒按时长估算':'',
  asr.legacy_resource_calls?num(asr.legacy_resource_calls)+' 次旧记录按默认小时版估算':'',
  asr.unsettled_duration_calls?num(asr.unsettled_duration_calls)+' 次未确认完成，按记录时长暂估':'',
  asr.no_audio_calls?num(asr.no_audio_calls)+' 次未送音频':''
 ].filter(Boolean).join(' · ');
}
function costCell(row,item){
 if(item.official_estimate){
  const e=item.official_estimate,asr=item.token_estimate?.excluded_non_token_calls===item.requests?'':asrEstimateText(item.asr_estimate);
  const hint=[e.complete?'官方参考估算':e.priced_calls?'可估算部分':'费用待核对',asr].filter(Boolean).join(' · ');
  const cell=td(row,referenceAmount(e),hint,e.complete?'cost-complete':'cost-unknown');
  if(item.priced_calls)cell.append(el('small',configuredCostText(item),'configured-cost'));
  return cell;
 }
 if(item.token_estimate){const e=item.token_estimate,cell=td(row,e.complete?money(e.amount_cny):'待核对',e.complete?'按当前官方 Token 费率参考估算':Number(e.priced_calls)>0?'已知部分 '+money(e.known_amount_cny)+' 元；其余未计价':'模型未知或 usage 待核对',e.complete?'cost-complete':'cost-unknown');cell.append(el('small',configuredCostText(item),'configured-cost'));return cell;}
 const complete=item.pricing_complete===true&&item.estimated_cost_cny!==null&&item.estimated_cost_cny!==undefined;
 return td(row,complete?money(item.estimated_cost_cny):'未知',complete?'按已配置费率估算':Number(item.priced_calls)>0?'已计价部分 '+money(item.known_cost_cny)+' 元；其余未计价':'未配置适用费率或待核对',complete?'cost-complete':'cost-unknown');
}
function addCoverageCell(row,item,showDetails=false){
 if(item.official_estimate){
  const e=item.official_estimate;
  const detail=showDetails?[asrCoverage(item.asr_estimate),pricingReasonText(e)].filter(Boolean).join(' · '):'';
  return td(row,num(e.priced_calls)+' / '+num(item.requests)+' 次可估算',detail);
 }
 if(item.token_estimate){const e=item.token_estimate;return td(row,num(e.priced_calls)+' / '+num(Number(e.priced_calls||0)+Number(e.unpriced_calls||0))+' 次 Token 调用匹配官方费率'+(e.unpriced_calls?' · '+num(e.unpriced_calls)+' 次待核对':'')+(e.excluded_non_token_calls?' · 另有 '+num(e.excluded_non_token_calls)+' 次非 Token 调用':''));}
 return td(row,num(item.priced_calls)+' / '+num(item.requests)+' 次已计价'+(item.unpriced_calls?' · '+num(item.unpriced_calls)+' 次未知':''));
}
function renderOperationsCoverage(data, estimate){
 const summary=data.summary||{};
 const asr=summary.official_estimate?summary.asr_estimate:null;
 const priced=Number(estimate.priced_calls||0);
 const provisional=Number(asr?.unsettled_duration_calls||0);
 const silent=Number(asr?.no_audio_calls||0);
 const unpriced=Number(estimate.unpriced_calls??summary.unpriced_calls??0);
 const groups=[
  ['priced','已估算',priced-provisional-silent],
  ['provisional','语音按时长暂估',provisional],
  ['silent','无音频用量',silent],
  ['unpriced','待对账',unpriced]
 ].filter(([, ,count])=>count>0);
 const count=priced+unpriced;
 const bar=$('operations-coverage-bar'),legend=$('operations-coverage-legend');
 const details=$('operations-reconciliation'),body=$('operations-reconciliation-body');
 const uncertain=Number(summary.uncertain||0);
 const users=(data.users||[]).filter(item=>item.uncertain>0)
  .sort((a,b)=>b.uncertain-a.uncertain);
 $('operations-coverage').hidden=!count&&!uncertain;
 $('operations-coverage-title').textContent=!summary.official_estimate&&summary.token_estimate?'Token 费用覆盖':'费用覆盖';
 $('operations-coverage-total').textContent=count?num(count)+' 次调用':'';
 bar.hidden=!count;
 bar.replaceChildren();
 legend.replaceChildren();
 for(const [key,label,value] of groups){
  const segment=el('span',undefined,key);
  segment.style.flexGrow=String(value);
  bar.append(segment);
  const item=el('li',label+' '+num(value)+' 次',key);
  legend.append(item);
 }
 if(details.dataset.month!==data.month){
  details.open=false;
  details.dataset.month=data.month;
 }
 details.hidden=!uncertain&&!unpriced;
 body.replaceChildren();
 $('operations-reconciliation-summary').textContent='查看核对明细'+(uncertain?' · '+num(uncertain)+' 次上游结果或用量待确认':'');
 if(provisional&&analyticsKnown(asr.unsettled_amount_cny)){
  body.append(el('p','语音暂估小计 '+money(asr.unsettled_amount_cny,4)+' 元，已计入上方参考费用。'));
 }
 const reasons=pricingReasonText(estimate);
 if(reasons)body.append(el('p','未计入的费用 · '+reasons));
 if(uncertain){
  body.append(el('p','流式语音取消、连接中断或超时，以及模型未回传完整用量，都可能留下待确认记录。网关保留已占额度，实际扣费以火山引擎账单为准。'));
 }
 if(users.length){
  const accounts=el('ul',undefined,'operations-reconciliation-accounts');
  for(const item of users){
   const row=el('li');
   row.append(el('span',(item.username||String(item.user_id))+' · '+item.app),el('strong',num(item.uncertain)+' 次'));
   accounts.append(row);
  }
  body.append(el('h4','涉及 '+num(new Set(users.map(item=>item.user_id)).size)+' 个账号'),accounts);
 }
}
function renderOperations(){const data=operationsData;if(!data||!admin)return;renderOfficialPricing(data);const summary=data.summary||{},stats=$('operations-stats');stats.replaceChildren();
 const official=summary.official_estimate;
 const estimate=official||summary.token_estimate||{
  complete:summary.pricing_complete,amount_cny:summary.estimated_cost_cny,
  priced_calls:summary.priced_calls,known_amount_cny:summary.known_cost_cny
 };
 const amount=estimate.complete?estimate.amount_cny:estimate.priced_calls>0?estimate.known_amount_cny:null;
 const cards=[
  ['本月调用',num(summary.requests),'Token '+num(summary.total_tokens)],
  ['估算费用（元）',analyticsKnown(amount)?money(amount,4):'—'],
  ['人工实收（元）',money(summary.received_amount_cny??(data.credits||[]).filter(c=>c.kind==='manual_payment'&&c.amount_cny!==null&&c.amount_cny!==undefined).reduce((sum,c)=>sum+Number(c.amount_cny),0),2),Number(summary.received_unknown_count)>0?'另有 '+num(summary.received_unknown_count)+' 笔实收金额未填写':'仅本月已填写金额的人工记账']
 ];
 for(const [label,value,hint] of cards){const card=el('article',undefined,'stat');card.append(el('small',label),el('strong',value));if(hint)card.append(el('span',hint));stats.append(card);}
 $('operations-configured-cost').textContent=configuredCostText(summary)+'。与官方参考费用分别展示，不相加。';$('operations-cost-note').textContent=(data.pricing_catalog?'默认按当前官方常规在线 Token 费率参考估算，不代表实际账单；未知模型与 usage 待核对部分不按 0 计费。手动费率保留于高级设置。 ': '')+(data.cost_note||'费用依据已配置费率估算，不能代替供应商实际账单；未配置、部分计价或待核对时显示未知。')+(data.quota_note?' '+data.quota_note:'');$('credit-month-note').textContent='本次追加计入 '+new Date().toISOString().slice(0,7)+'（UTC），仅该月有效，UTC 月末清零；基础套餐和下月额度不变。开启高级功能、修改套餐或有效期，请到“用户与额度”。';
 if(official){
  $('operations-configured-cost').textContent=summary.priced_calls?configuredCostText(summary):'';
  $('operations-cost-note').textContent='合计包含 Token 与 ASR 的当前官方参考费用。实际扣费及联网等费用见火山引擎账单。'+(data.quota_note?' '+data.quota_note:'');
 }
 renderOperationsCoverage(data,estimate);
 const alerts=$('operations-alerts'),accountAlerts=new Map();
 for(const alert of data.alerts||[]){
  if(alert.type==='uncertain')continue;
  const key=JSON.stringify([alert.user_id,alert.username,alert.app]);
  if(!accountAlerts.has(key))accountAlerts.set(key,{name:alert.username||'账号提醒',messages:new Set()});
  accountAlerts.get(key).messages.add(alert.message||({
   request_near_limit:'调用额度即将用完',audio_near_limit:'语音额度即将用完',
   expires_soon:'账号即将到期',expired:'账号已到期',disabled:'账号已停用'
  }[alert.type]||alert.type));
 }
 $('operations-account-alerts').hidden=!accountAlerts.size;
 alerts.replaceChildren();
 for(const {name,messages} of accountAlerts.values()){
  const card=el('article',undefined,'operations-alert');
  card.append(el('strong',name),el('p',[...messages].join(' · ')));
  alerts.append(card);
 }
 renderOperationsUsers();const models=$('operations-models');models.replaceChildren();for(const item of data.models||[]){const row=el('tr');td(row,item.model||'未记录模型',undefined,'model');const state=item.uncertain?num(item.uncertain)+(asrEstimateText(item.asr_estimate)?' 次识别未确认完成':' 次待核对'):'';td(row,num(item.requests)+' 次',[state,item.translation_chars?num(item.translation_chars)+' 原文字符':''].filter(Boolean).join(' · '));td(row,num(item.input_tokens)+' / '+num(item.output_tokens));td(row,num(item.audio_seconds)+' 秒 / '+num(item.web_search)+' 次');costCell(row,item);addCoverageCell(row,item,true);models.append(row);}empty(models,6);
 const rates=$('operations-rates');rates.replaceChildren();for(const rate of data.cost_rates||[]){const row=el('tr');td(row,rate.model,date(rate.effective_from),'model');td(row,(rate.input_per_million===null?'未配置':money(rate.input_per_million))+' / '+(rate.output_per_million===null?'未配置':money(rate.output_per_million)));td(row,(rate.audio_per_minute===null?'语音未配置':money(rate.audio_per_minute)+' 元 / 分钟')+' · '+(rate.web_search_per_call===null?'联网未配置':money(rate.web_search_per_call)+' 元 / 次'));rates.append(row);}empty(rates,3);
 const credits=$('operations-credits');credits.replaceChildren();for(const item of data.credits||[]){const row=el('tr');td(row,date(item.created||item.created_at),item.username||String(item.user_id));td(row,item.kind==='manual_payment'?'人工充值':'赠送额度',item.app);td(row,'调用 +'+num(item.request_credit),'语音 +'+num(item.audio_credit_seconds)+' 秒');td(row,money(item.amount_cny,2),item.amount_cny===null?'金额未填写':'人工记录，非支付回执');td(row,item.note||'—',undefined,'operations-credits-note');credits.append(row);}empty(credits,5);
 const users=$('credit-user'),previous=users.value;users.replaceChildren(el('option','选择账号'));users.firstChild.value='';for(const item of data.users||[]){const option=el('option',(item.username||String(item.user_id))+' · '+(planNames[item.plan]||item.plan||'原有授权')+' · '+item.app);option.value=String(item.user_id)+'|'+item.app;users.append(option);}if([...users.options].some(o=>o.value===previous))users.value=previous;
 for(const name of ['registration','recharge']){const item=data.access_settings?.[name]||{};$(name+'-enabled').checked=item.enabled===true;$(name+'-qr').value=item.qr_url||'';$(name+'-contact').value=item.contact||'';$(name+'-instructions').value=item.instructions||'';updateChannelState(name);}
 $('operations-content').hidden=false;
}
function operationCostForSorting(item){
 const official=item.official_estimate;
 if(official)return official.priced_calls||official.complete?Number(official.known_amount_cny):-Infinity;
 return item.token_estimate?.complete?Number(item.token_estimate.amount_cny):-Infinity;
}
function renderOperationsUsers(){if(!operationsData||!admin)return;const key=$('operations-sort').value,body=$('operations-users');body.replaceChildren();const items=[...(operationsData.users||[])].sort((a,b)=>{if(key==='official_estimate')return operationCostForSorting(b)-operationCostForSorting(a)||Number(b.requests)-Number(a.requests);if(key==='estimated_cost_cny'){const av=a.pricing_complete?Number(a.estimated_cost_cny):-Infinity,bv=b.pricing_complete?Number(b.estimated_cost_cny):-Infinity;return bv-av||Number(b.requests)-Number(a.requests);}return Number(b[key]||0)-Number(a[key]||0);});
 for(const item of items){
  const row=el('tr');
  td(row,item.username||String(item.user_id),item.email+' · '+item.app);
  const state=item.enabled===0||item.enabled===false?'已停用':item.grant_enabled===0||item.grant_enabled===false?'应用已暂停':item.status==='expired'?'已到期':item.status==='active'?'正常':item.status||'正常';
  td(row,(planNames[item.plan]||item.plan||'原有授权')+' · '+state,item.expires?'到期 '+date(item.expires):'长期有效');
  td(row,num(item.quota_requests??item.requests)+' / '+num(item.request_limit),item.request_limit>0?'已用 '+Math.round(Number(item.request_ratio||0)*100)+'%':'未配置调用额度');
  td(row,analyticsNum(item.total_tokens));
  td(row,analyticsNum(item.audio_seconds)+' / '+analyticsNum(item.audio_limit));
  td(row,item.translation_chars==null&&item.translation_limit==null?'—':analyticsNum(item.translation_chars)+' / '+analyticsNum(item.translation_limit));
  costCell(row,item);
  addCoverageCell(row,item);
  const cell=td(row,''),button=el('button','追加额度');
  button.type='button';
  button.onclick=()=>{
   $('credit-user').value=String(item.user_id)+'|'+item.app;
   $('credit-app').value=item.app;
   $('manual-credit-card').scrollIntoView({behavior:'smooth',block:'start'});
  };
  cell.append(button);
  body.append(row);
 }
 empty(body,9);
}
async function loadOperations(){if(!admin||!token)return;const own=generation,load=++operationsLoad;const month=$('operations-month').value;if(!/^\d{4}-\d{2}$/.test(month)){operationMessage('operations-status','请选择有效月份。',true);return;}$('operations-status').dataset.state='loading';$('operations-status').textContent='正在获取 '+month+' 的运营数据…';$('operations-refresh').disabled=true;
 try{const data=await api('/v1/admin/operations?month='+encodeURIComponent(month));if(own!==generation||load!==operationsLoad||!admin)return;operationsData=data;renderOperations();if(activeTab==='operations')$('period').textContent=month+' · 运营月份按 UTC，记录按北京时间';$('operations-status').dataset.state='ready';$('operations-status').textContent=month+' · 月份按 UTC 统计，时间按北京时间显示。数据仅管理员可见。';}
 catch(error){if(own!==generation||load!==operationsLoad)return;operationsData=null;$('operations-content').hidden=true;$('operations-status').dataset.state='error';$('operations-status').textContent=[404,405,501].includes(error.status)?'运营功能尚未上线。当前服务器暂不支持此页面；原有用户、额度和调用管理仍可正常使用。':'暂时无法获取运营数据：'+error.message+'。可稍后重试，原有管理功能仍可使用。';}
 finally{if(own===generation&&load===operationsLoad)$('operations-refresh').disabled=false;}
}
$('operations-filter').onsubmit=e=>{e.preventDefault();void loadOperations();};$('operations-sort').onchange=renderOperationsUsers;
function pendingCreditKey(body){const fingerprint=JSON.stringify(body);if(!creditPending||creditPending.fingerprint!==fingerprint){creditPending={fingerprint,key:crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,'0')).join('')};sessionStorage.setItem('gateway-admin-credit-pending',JSON.stringify(creditPending));}return creditPending.key;}
$('manual-credit-form').onsubmit=async e=>{e.preventDefault();if(!admin||$('credit-submit').disabled)return;const value=$('credit-user').value;if(!value){operationMessage('credit-status','请先选择用户。',true);return;}const [userId,app]=value.split('|');const body={user_id:Number(userId),app,request_credit:Number($('credit-requests').value),audio_credit_seconds:Number($('credit-audio').value),amount_cny:$('credit-amount').value===''?null:$('credit-amount').value,kind:$('credit-kind').value,note:$('credit-note').value.trim()};if(body.request_credit<=0&&body.audio_credit_seconds<=0){operationMessage('credit-status','至少增加一项额度。',true);return;}const own=generation,button=$('credit-submit');button.disabled=true;operationMessage('credit-status','正在记录…');try{const result=await api('/v1/admin/credits',{...body,idempotency_key:pendingCreditKey(body)});if(own!==generation)return;creditPending=null;sessionStorage.removeItem('gateway-admin-credit-pending');operationMessage('credit-status',result.replayed?'这笔追加已处理，未重复增加额度。':'已记录并追加本月额度；未执行自动收款或修改套餐。');$('credit-requests').value='0';$('credit-audio').value='0';$('credit-amount').value='';$('credit-note').value='';await loadOperations();}catch(error){if(own===generation)operationMessage('credit-status',error.message+'。再次提交相同内容会沿用同一笔操作编号。',true);}finally{if(own===generation)button.disabled=false;}};
$('cost-rate-form').onsubmit=async e=>{e.preventDefault();if(!admin||$('rate-submit').disabled)return;const own=generation,button=$('rate-submit'),value=$('rate-effective').value;const body={model:$('rate-model').value.trim(),currency:'CNY',input_per_million:$('rate-input').value||null,output_per_million:$('rate-output').value||null,audio_per_minute:$('rate-audio').value||null,web_search_per_call:$('rate-search').value||null,...(value?{effective_from:Math.floor(new Date(value+'+08:00').getTime()/1000)}:{})};button.disabled=true;operationMessage('rate-status','正在保存费率…');try{await api('/v1/admin/cost-rates',body);if(own!==generation)return;operationMessage('rate-status','新费率已保存；历史调用保持未知或原有估算。');await loadOperations();}catch(error){if(own===generation)operationMessage('rate-status',error.message,true);}finally{if(own===generation)button.disabled=false;}};
function updateChannelState(name){const open=$(name+'-enabled').checked&&/^https:\/\/[^\s]+$/i.test($(name+'-qr').value.trim());const node=$(name+'-channel-status');node.dataset.open=String(open);node.textContent=open?'保存后可向用户展示此人工渠道。':'暂未开放 · 需启用开关并填写 HTTPS 二维码图片。';}
for(const name of ['registration','recharge'])for(const suffix of ['enabled','qr'])$(name+'-'+suffix).addEventListener('input',()=>updateChannelState(name));
$('access-settings-form').onsubmit=async e=>{e.preventDefault();if(!admin||$('access-submit').disabled)return;const own=generation,button=$('access-submit'),body={};for(const name of ['registration','recharge']){const qr=$(name+'-qr').value.trim();if(qr&&!/^https:\/\/[^\s]+$/i.test(qr)){operationMessage('access-status','二维码请填写 HTTPS 图片网址，或留空保持暂未开放。',true);return;}body[name]={enabled:$(name+'-enabled').checked,qr_url:qr,contact:$(name+'-contact').value.trim(),instructions:$(name+'-instructions').value.trim()};}button.disabled=true;operationMessage('access-status','正在保存开放设置…');try{await api('/v1/admin/access-settings',body);if(own!==generation)return;operationMessage('access-status','开放设置已保存；未配置渠道继续显示“暂未开放”。');await loadOperations();}catch(error){if(own===generation)operationMessage('access-status',error.message,true);}finally{if(own===generation)button.disabled=false;}};
// Analytics is an admin-only, on-demand snapshot. Keep auth and range races isolated.
let analyticsData=null,analyticsLoad=0,analyticsRange='7d';
const analyticsKnown=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
const analyticsNum=v=>analyticsKnown(v)?Number(v).toLocaleString('zh-CN',{maximumFractionDigits:0}):'—';
const analyticsPercent=v=>analyticsKnown(v)?(Number(v)*100).toLocaleString('zh-CN',{maximumFractionDigits:1})+'%':'—';
function analyticsDuration(v){if(!analyticsKnown(v))return '—';const n=Math.max(0,Number(v));if(n<60)return Math.round(n)+' 秒';if(n<3600)return (n/60).toLocaleString('zh-CN',{maximumFractionDigits:1})+' 分钟';return (n/3600).toLocaleString('zh-CN',{maximumFractionDigits:1})+' 小时';}
function beijingDay(offset=0){return new Date(Date.now()+8*3600000+offset*86400000).toISOString().slice(0,10);}
function clearAnalytics(){
 analyticsLoad++;analyticsData=null;
 for(const id of ['analytics-tab','analytics-panel','analytics-content'])$(id).hidden=true;
 $('analytics-refresh').disabled=false;$('analytics-status').textContent='';$('analytics-user-search').value='';
 for(const id of ['analytics-stats','analytics-collection-status',
  'analytics-coverage-title','analytics-coverage-note','analytics-token-detail','analytics-learning-summary',
  'analytics-cost-detail','analytics-registration-note',
  'analytics-updated','analytics-user-count','official-pricing'])$(id).replaceChildren();
 for(const node of document.querySelectorAll('.analytics-tables tbody,.analytics-tables caption,.analytics-chart-grid .analytics-chart'))node.replaceChildren();
}
function setAnalyticsRange(value,load=true){analyticsRange=value;for(const button of document.querySelectorAll('[data-range]'))button.setAttribute('aria-pressed',String(button.dataset.range===value));$('analytics-filter').hidden=value!=='custom';if(value!=='custom'){const end=beijingDay();$('analytics-end').value=end;$('analytics-start').value=value==='today'?end:value==='month'?end.slice(0,8)+'01':beijingDay(-6);if(load)void loadAnalytics();}}
function analyticsMessage(text,state='loading'){$('analytics-status').hidden=false;$('analytics-status').dataset.state=state;$('analytics-status').textContent=text;}
async function loadAnalytics(){if(!admin||!token)return;const start=$('analytics-start').value,end=$('analytics-end').value;if(!start||!end||start>end){analyticsMessage('请选择有效的开始与结束日期。','error');return;}if((Date.parse(end)-Date.parse(start))/86400000>92){analyticsMessage('单次最多查看 93 天，请缩小日期范围。','error');return;}const own=generation,load=++analyticsLoad;$('analytics-refresh').disabled=true;$('analytics-content').hidden=true;analyticsData=null;analyticsMessage('正在汇总这段时间的使用情况…');$('analytics-range-label').textContent=start+' — '+end+' · 北京时间';
 try{const data=await api('/v1/admin/analytics?'+new URLSearchParams({start,end}));if(own!==generation||load!==analyticsLoad||!admin)return;analyticsData=data;$('analytics-content').hidden=false;renderAnalytics();$('analytics-status').hidden=true;}
 catch(error){if(own!==generation||load!==analyticsLoad)return;analyticsMessage(error.status===404||error.status===405?'服务器尚未上线学习统计接口。额度与费用、调用日志仍可正常使用。':'暂时无法获取统计数据：'+error.message+'。请稍后刷新重试。','error');}
 finally{if(own===generation&&load===analyticsLoad)$('analytics-refresh').disabled=false;}
}
function addAnalyticsStat(label,value,hint,icon,family='usage'){
 const card=el('article',undefined,'analytics-stat'),top=el('div',undefined,'analytics-stat-top');
 const mark=el('span',icon,'analytics-stat-icon');
 card.dataset.family=family;mark.setAttribute('aria-hidden','true');top.append(el('small',label),mark);
 card.append(top,el('strong',value),el('span',hint));$('analytics-stats').append(card);
}
function tokenEstimateText(estimate){if(!estimate)return 'Token 参考费用：暂无费率数据';if(estimate.complete&&analyticsKnown(estimate.amount_cny))return 'Token 参考费用 ¥ '+money(estimate.amount_cny,4);if(analyticsKnown(estimate.known_amount_cny)&&Number(estimate.priced_calls)>0)return '已知部分 ¥ '+money(estimate.known_amount_cny,4)+' · '+analyticsNum(estimate.unpriced_calls)+' 次未计价';return 'Token 参考费用：待核对';}
function renderAnalytics(){
 if(!analyticsData||!admin)return;
 const data=analyticsData,s=data.summary||{},c=data.coverage||{};
 const collectionStatus=$('analytics-collection-status');
 collectionStatus.hidden=!c.partial&&!!c.started_at;
 collectionStatus.textContent=!c.started_at
  ? '尚未收到客户端学习事件。课节、截图、有效时长和回访在扩展上报后显示。'
  : '学习行为从 '+date(c.started_at)+' 开始记录。所选日期中，采集开始后的事件才有统计。';
 $('analytics-stats').replaceChildren();
 addAnalyticsStat('应用账号总数',analyticsNum(s.registered_users),'当前有应用授权记录的账号','人','accounts');
 addAnalyticsStat('Token 总消耗',analyticsNum(s.total_tokens),'所选日期内的已确认用量','T');
 addAnalyticsStat('模型调用',analyticsNum(s.requests),'待核对 '+analyticsNum(s.uncertain)+' 次','次');
 addAnalyticsStat('完成调用账号',analyticsKnown(s.completed_call_users)?analyticsNum(s.completed_call_users):'待更新','所选日期内有完成调用的去重账号','人','accounts');
 const learningSummary=$('analytics-learning-summary');
 learningSummary.replaceChildren();
 for(const [label,value] of [['活跃账号',learningValue(s.active_users,c)],
   ['观看课节',learningValue(s.learning_lessons,c)],['有效时长',learningValue(s.effective_seconds,c,analyticsDuration)]]){
  const metric=el('div');metric.append(el('dt',label),el('dd',value));learningSummary.append(metric);
 }
 if(analyticsKnown(s.unique_courses))learningSummary.children[1].append(el('small','覆盖 '+analyticsNum(s.unique_courses)+' 个课节'));
 $('analytics-token-detail').textContent='输入 '+analyticsNum(s.input_tokens)+' / 输出 '+analyticsNum(s.output_tokens)+' Token';
 $('analytics-cost-detail').textContent=tokenEstimateText(s.token_estimate);
 $('analytics-cost-detail').title=s.token_estimate?.note||'按当前官方参考费率估算 Token 成本，不代表实际账单，不含其他计费项。';
 if(s.token_estimate?.source_url?.startsWith('https://docs.volcengine.com/')){
  const link=el('a','价格依据');
  link.href=s.token_estimate.source_url;link.target='_blank';link.rel='noopener noreferrer';
  link.title='官方费率核对日期 '+(s.token_estimate.checked_at||'—');
  $('analytics-cost-detail').append(document.createTextNode(' · '),link);
 }
 $('analytics-updated').textContent='更新于 '+(data.generated_at?date(data.generated_at):'—')+' · 手动刷新';
 $('analytics-coverage-title').textContent=c.started_at?'学习行为采集始于 '+date(c.started_at):'尚未收到学习事件';
 $('analytics-coverage-note').textContent=(c.note||'学习行为覆盖已登录且支持采集的客户端。')+(c.started_at&&c.partial?' 所选时段包含采集前历史。':'')+(analyticsKnown(c.observed_users)?' 累计观测到 '+analyticsNum(c.observed_users)+' 个活跃账号。':'');
 $('analytics-registration-note').textContent=c.registrations_started_at?' 自助注册自 '+date(c.registrations_started_at)+' 起计数。':' 自助注册尚无可用统计。';
 renderAnalyticsDaily(data.trend||[],c);
 renderAnalyticsCourses(c);renderAnalyticsFeatures(c);renderAnalyticsRetention(c);renderAnalyticsUsers();
 renderAnalyticsCharts();
}
function learningValue(value,coverage,format=analyticsNum){
 return analyticsKnown(value)?format(value):coverage.started_at?'无历史数据':'待上报';
}
const feeFormat=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',maximumFractionDigits:6});
const feeNumber=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6});
function renderAnalyticsDaily(rows,coverage){
 const sorted=[...rows].reverse(),today=beijingDay();
 for(const table of document.querySelectorAll('.analytics-daily table')){
  const body=table.tBodies[0],caption=table.createCaption();
  body.replaceChildren();
  caption.hidden=true;caption.textContent='';
  const headers=[...table.querySelectorAll('th[data-field]')];
  const known=header=>sorted.some(item=>analyticsKnown(item[header.dataset.field]));
  const hasData=headers.some(known);
  for(const header of headers)header.hidden=hasData&&header.dataset.source==='learning'&&!known(header);
  if(!hasData){
   const clientOnly=headers.every(header=>header.dataset.source==='learning');
   const missing=clientOnly?learningValue(null,coverage):'所选日期暂无数据';
   empty(body,headers.length+1,missing);
   continue;
  }
  const columns=headers.filter(header=>!header.hidden).map(header=>header.dataset);
  const visibleRows=sorted.filter(item=>columns.some(({field})=>analyticsKnown(item[field])));
  const hiddenFields=headers.filter(header=>header.hidden).map(header=>header.textContent);
  const missingDates=sorted.length-visibleRows.length;
  const notes=[];
  if(hiddenFields.length)notes.push(hiddenFields.join('、')+' · '+learningValue(null,coverage));
  if(missingDates)notes.push('另有 '+missingDates+' 天暂无记录');
  caption.textContent=notes.join('。');caption.hidden=!notes.length;
  for(const item of visibleRows){
   const row=el('tr');
   td(row,item.date);
   for(const {field,source,format,missing} of columns){
    const value=item[field];
    if(!analyticsKnown(value)){
     const status=item.date>today?'日期未到':
      value===undefined?'待更新':
      source==='learning'?learningValue(null,coverage):
      field==='api_cost_cny'&&item.unpriced_token_calls>0?'待核对':missing||'无历史数据';
     td(row,status,undefined,status==='待核对'?'table-status table-pending':'table-status');
     continue;
    }
    const display=format==='duration'?analyticsDuration(value):format==='fee'?feeNumber.format(value):analyticsNum(value);
    const cell=td(row,display);
    if(field==='account_total'&&analyticsKnown(item.account_change)){
     const change=Number(item.account_change);
     cell.append(el('small','较前日 '+(change>0?'+':'')+analyticsNum(change)));
    }
    if((field==='api_cost_cny'||field==='unpriced_token_calls')&&item.unpriced_token_calls>0){
     cell.classList.add('table-pending');
     if(field==='api_cost_cny')cell.append(el('small','部分计价'));
    }
   }
   body.append(row);
  }
 }
}
function analyticsSvg(tag,attrs={},text){
 const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
 for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
 if(text!==undefined)node.textContent=text;
 return node;
}
const axisCount=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
function chartEmpty(container,text){
 container.replaceChildren(el('p',text,'analytics-chart-empty'));
}
function renderAnalyticsCharts(){
 for(const card of dailyChartCards)renderAnalyticsChart(card);
}
function renderAnalyticsChart(card){
 const container=card.querySelector('[data-chart]'),select=card.querySelector('[data-chart-metric]');
 const key=select?.value||card.dataset.chartDefault;
 const metric=card.querySelector('th[data-field="'+key+'"]');
 const label=metric.textContent,rows=analyticsData?.trend||[];
 const fees=metric.dataset.format==='fee',duration=metric.dataset.format==='duration';
 const format=fees?v=>feeFormat.format(v):duration?analyticsDuration:analyticsNum;
 const values=rows.map(row=>analyticsKnown(row[key])?Number(row[key]):null);
 const available=values.filter(value=>value!==null);
 container.replaceChildren();
 if(!available.length&&!(fees&&rows.some(row=>row.unpriced_token_calls>0))){
  const message=metric.dataset.source==='learning'?learningValue(null,analyticsData?.coverage||{}):'所选日期暂无数据';
  chartEmpty(container,message);
  return;
 }
 const width=Math.max(245,container.clientWidth),height=156,left=fees?63:duration?64:48,right=8,top=12,bottom=26;
 const base=height-bottom,peak=Math.max(0,...available);
 const feeAxis=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',
  maximumFractionDigits:peak>=.03?2:peak>=.003?3:6});
 const steps=fees||duration?3:Math.min(3,Math.max(peak,1));
 const max=fees||duration?(peak||1):Math.max(steps,Math.ceil(peak/steps)*steps);
 const dayWidth=(width-left-right)/rows.length,barWidth=Math.min(25,dayWidth*.72);
 const center=index=>left+dayWidth*(index+.5);
 const positionY=value=>base-value/max*(base-top);
 const title=card.querySelector('h3').textContent;
 const svg=analyticsSvg('svg',{viewBox:'0 0 '+width+' '+height,role:'group','aria-label':title+' · '+label+'每日柱状图'});
 for(let step=0;step<=steps;step++){
  const value=max*step/steps,y=positionY(value);
  const tick=fees?feeAxis.format(value):duration?analyticsDuration(value):axisCount.format(value);
  svg.append(analyticsSvg('line',{x1:left,y1:y,x2:width-right,y2:y,class:'chart-grid'}),
             analyticsSvg('text',{x:left-6,y:y+3,'text-anchor':'end',class:'chart-label'},tick));
 }
 const readout=el('p',undefined,'analytics-chart-value'),bars=[];
 const tickEvery=Math.max(1,Math.ceil(rows.length/Math.max(2,Math.floor((width-left-right)/46))));
 rows.forEach((row,index)=>{
  const first=index===0&&rows.length>1,last=index===rows.length-1&&rows.length>1;
  if(rows.length===1||first||last||index%tickEvery===0&&index<rows.length-tickEvery){
   const x=first?left:last?width-right:center(index);
   svg.append(analyticsSvg('text',{x,y:height-8,'text-anchor':first?'start':last?'end':'middle',class:'chart-label'},row.date.slice(5)));
  }
  const missingFees=fees?Number(row.unpriced_token_calls)||0:0,value=values[index];
  if(value===null&&!missingFees)return;
  const barHeight=value===null?4:Math.max(1,base-positionY(value));
  const barClass='chart-bar'+(missingFees?(value===null?' chart-unknown':' chart-partial'):'');
  const pointLabel=row.date+' · '+(value===null?'金额待定':label+' '+format(value))+
   (missingFees?' · '+analyticsNum(missingFees)+' 次待核对':'');
  const bar=analyticsSvg('rect',{x:center(index)-barWidth/2,y:base-barHeight,
   width:barWidth,height:barHeight,rx:Math.min(barWidth/4,3),class:barClass,tabindex:-1,
   role:'img','aria-label':pointLabel});
  bar.append(analyticsSvg('title',{},pointLabel));
  const show=()=>{readout.textContent=pointLabel;};
  for(const event of ['pointerenter','focus','click'])bar.addEventListener(event,show);
  svg.append(bar);bars.push(bar);show();
 });
 bars.at(-1)?.setAttribute('tabindex','0');
 svg.addEventListener('keydown',event=>{
  const index=bars.indexOf(event.target);
  const next={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:bars.length-1}[event.key];
  if(index<0||next===undefined)return;
  event.preventDefault();
  const target=bars[Math.max(0,Math.min(bars.length-1,next))];
  svg.querySelector('[tabindex="0"]')?.setAttribute('tabindex','-1');
  target.setAttribute('tabindex','0');target.focus();
 });
 container.append(svg,readout);
}
function renderAnalyticsRanking(container,entries,emptyText,format,limit){
 if(!entries.length){chartEmpty(container,emptyText);return;}
 const list=el('ul',undefined,'analytics-ranking-list');
 const max=limit??Math.max(1,...entries.map(entry=>entry.value));
 for(const {label,value} of entries){
  const item=el('li'),heading=el('div'),text=analyticsKnown(value)?format(value):'观察中';
  const name=el('span',label);name.title=label;
  heading.append(name,el('strong',text));item.append(heading);
  if(analyticsKnown(value)){
   const meter=el('meter');meter.min=0;meter.max=max;meter.value=value;
   meter.setAttribute('aria-label',label);meter.setAttribute('aria-valuetext',text);
   item.append(meter);
  }
  list.append(item);
 }
 container.replaceChildren(list);
}
function renderAnalyticsCourses(coverage){
 const body=$('analytics-courses');
 const items=(analyticsData.courses||[]).filter(item=>item.users>0).sort((a,b)=>b.users-a.users).slice(0,5);
 body.replaceChildren();
 for(const item of items){
  const row=el('tr');
  td(row,item.title||'未命名课节');td(row,analyticsNum(item.users));td(row,analyticsDuration(item.watch_seconds));
  body.append(row);
 }
 const missing=analyticsKnown(analyticsData.summary?.learning_lessons)?'暂无达到 60 秒的有效观看':learningValue(null,coverage);
 empty(body,3,missing);
 renderAnalyticsRanking($('analytics-course-chart'),items.map(item=>({
  label:item.title||'未命名课节',value:item.users
 })),missing,value=>analyticsNum(value)+' 人');
}
function renderAnalyticsFeatures(coverage){
 const body=$('analytics-features'),active=analyticsData.summary?.active_users,items=analyticsData.features||[];
 const entries=[];
 body.replaceChildren();
 if(items.some(item=>analyticsKnown(item.uses))){
  for(const [key,label] of [['subtitle','字幕'],['translation','翻译'],['screenshot','截图'],['ai','AI 问答']]){
   const item=items.find(entry=>entry.feature===key)||{},row=el('tr');
   const rate=Number(active)>0&&analyticsKnown(item.users)?Number(item.users)/Number(active):null;
   td(row,label);td(row,learningValue(item.users,coverage));td(row,learningValue(item.uses,coverage));
   td(row,rate===null?'无活跃样本':analyticsPercent(rate));
   body.append(row);
   if(analyticsKnown(item.uses))entries.push({label,value:Number(item.uses)});
  }
 }
 const missing=learningValue(null,coverage);
 empty(body,4,missing);
 renderAnalyticsRanking($('analytics-feature-chart'),entries,missing,value=>analyticsNum(value)+' 次');
}
function renderAnalyticsRetention(coverage){
 const data=analyticsData.retention||{},cohorts=data.cohorts||[],body=$('analytics-cohorts');
 const missing=analyticsKnown(analyticsData.summary?.active_users)?'暂无首次使用记录':learningValue(null,coverage);
 const entries=cohorts.length?[
  {label:'次日回访',value:data.d1_rate},
  {label:'7 日内回访',value:data.within7_rate},
  {label:'第 7 日回访',value:data.d7_rate}
 ]:[];
 renderAnalyticsRanking($('analytics-retention'),entries,missing,analyticsPercent,1);
 body.replaceChildren();
 for(const item of cohorts){
  const row=el('tr');
  td(row,item.date);td(row,analyticsNum(item.users));
  for(const key of ['d1','within7','d7']){
   const mature=item[(key==='within7'?'d7':key)+'_mature'],rate=item[key+'_rate'];
   td(row,analyticsKnown(rate)?analyticsPercent(rate):mature?'无活跃样本':'观察中');
  }
  body.append(row);
 }
 empty(body,5,missing);
}
function renderAnalyticsUsers(){
 if(!analyticsData)return;
 const body=$('analytics-users'),coverage=analyticsData.coverage||{};
 const search=$('analytics-user-search').value.trim().toLowerCase(),sort=$('analytics-user-sort').value;
 const items=(analyticsData.users||[]).filter(user=>!search||(user.username||'').toLowerCase().includes(search));
 items.sort((a,b)=>{
  const av=analyticsKnown(a[sort])?Number(a[sort]):-1,bv=analyticsKnown(b[sort])?Number(b[sort]):-1;
  return bv-av||String(a.username).localeCompare(String(b.username),'zh-CN');
 });
 body.replaceChildren();
 $('analytics-user-count').textContent=analyticsNum(items.length)+' 人';
 for(const user of items){
  const row=el('tr');
  td(row,user.username||'未命名账号');td(row,user.last_seen?date(user.last_seen):'暂无记录');
  td(row,learningValue(user.lessons,coverage));td(row,learningValue(user.effective_seconds,coverage,analyticsDuration));
  td(row,analyticsNum(user.total_tokens));
  td(row,analyticsKnown(user.completed_ai_calls)?analyticsNum(user.completed_ai_calls):'待更新',
   analyticsKnown(user.completed_storm_calls)?'暴风吸入 '+analyticsNum(user.completed_storm_calls)+' 页':undefined);
  td(row,learningValue(user.ai_uses,coverage));
  body.append(row);
 }
 empty(body,7,search?'未找到匹配的用户':'所选日期暂无记录');
}
function pricingSource(catalog,label){
 const reference=el('div','核对日期 '+(catalog.checked_at||'—')+' · ');
 if(typeof catalog.source_url==='string'&&catalog.source_url.startsWith('https://docs.volcengine.com/')){
  const link=el('a',label);link.href=catalog.source_url;link.target='_blank';link.rel='noopener noreferrer';reference.append(link);
 }
 return reference;
}
function renderOfficialPricing(data){
 const box=$('official-pricing');box.replaceChildren();
 const catalog=data.pricing_catalog;
 if(!catalog){box.append(el('strong','官方参考费率暂不可用'),el('span','服务器更新后自动加载。历史已配置费率仍可在下方查看。'));return;}
 box.append(el('strong','方舟 Token 费率'));
 for(const model of catalog.models||[])box.append(el('div',(model.title||model.model)+'：输入 ¥'+money(model.input_per_million,2)+' / 输出 ¥'+money(model.output_per_million,2)+'（每百万 Token）'));
 box.append(el('p',catalog.note||'按当前官方常规在线 Token 费率参考估算，不代表实际账单。'),pricingSource(catalog,'方舟官方定价'));
 if(data.summary?.token_estimate)box.append(el('div',tokenEstimateText(data.summary.token_estimate)));
 const asr=catalog.asr;
 if(asr){
  box.append(el('strong','豆包 ASR 费率'));
  for(const model of asr.models)box.append(el('div',model.title+' · ¥'+money(model.per_hour,2)+' / 小时'));
  box.append(el('p',asr.note),pricingSource(asr,'豆包语音官方定价'));
 }
}
const dailyChartCards=[...document.querySelectorAll('.analytics-chart-grid [data-chart-default]')];
for(const card of dailyChartCards){
 const select=card.querySelector('[data-chart-metric]');
 if(!select)continue;
 for(const metric of card.querySelectorAll('th[data-field]')){
  const option=el('option',metric.textContent);option.value=metric.dataset.field;select.append(option);
 }
 select.value=card.dataset.chartDefault;
 select.addEventListener('change',()=>renderAnalyticsChart(card));
}
let analyticsResize=0;
window.addEventListener('resize',()=>{
 cancelAnimationFrame(analyticsResize);
 analyticsResize=requestAnimationFrame(()=>{
  if(admin&&analyticsData&&activeTab==='analytics')renderAnalyticsCharts();
 });
});
for(const button of document.querySelectorAll('[data-range]'))button.addEventListener('click',()=>setAnalyticsRange(button.dataset.range));
$('analytics-filter').addEventListener('submit',event=>{event.preventDefault();void loadAnalytics();});
$('analytics-refresh').addEventListener('click',()=>void loadAnalytics());
$('analytics-user-search').addEventListener('input',renderAnalyticsUsers);
$('analytics-user-sort').addEventListener('change',renderAnalyticsUsers);
setAnalyticsRange('7d',false);
let restoreTimer,restoreDelay=1000,restoring=false;
async function restoreLogin(){
 if(!token||restoring||busy||!$('dashboard').hidden||document.visibilityState==='hidden')return;
 clearTimeout(restoreTimer);
 restoring=true;
 $('login-panel').hidden=true;
 notice('正在恢复登录…');
 try{await refresh();notice('');}
 catch(error){
  if(token&&(!error.status||[401,408,425,429].includes(error.status)||error.status>=500)){
   notice('账号服务暂时不可用，正在自动重连…');
   restoreTimer=setTimeout(restoreLogin,restoreDelay);
   restoreDelay=Math.min(restoreDelay*2,30000);
  }else{$('login-panel').hidden=false;notice(error.message,true);}
 }finally{restoring=false;}
}
window.addEventListener('online',restoreLogin);
window.addEventListener('focus',restoreLogin);
document.addEventListener('visibilitychange',restoreLogin);
if(token)void restoreLogin();
