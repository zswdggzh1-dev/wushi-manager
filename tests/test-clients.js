'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const createReliable=require('../miniprogram/utils/reliability');
const root=path.resolve(__dirname,'..');let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS '+name);}
function loadDefinition(file,api,kind='Component',extra={}){
 let def;const timers=new Map();let timerId=0;
 const context={require:()=>api,[kind]:v=>def=v,getApp:()=>({globalData:{meta:{item_categories:['数码电器'],item_statuses:['在用'],todo_categories:['家庭生活'],priorities:['高','中','低']}}}),setInterval:fn=>{timers.set(++timerId,fn);return timerId;},clearInterval:id=>timers.delete(id),wx:{showToast(){},...extra.wx},...extra};
 vm.runInNewContext(fs.readFileSync(path.join(root,file),'utf8'),context);
 const instance={data:structuredClone(def.data),events:[],...def,...def.methods};
 instance.data=structuredClone(def.data);
 instance.setData=function(values){for(const [key,value]of Object.entries(values)){const keys=key.split('.');let out=this.data;for(const k of keys.slice(0,-1))out=out[k];out[keys.at(-1)]=value;}};
 instance.triggerEvent=function(event,detail){this.events.push({event,detail})};
 return {instance,def,timers};
}
(async()=>{
 await test('web and mini-program share identical retry logic',()=>assert.equal(fs.readFileSync(path.join(root,'web/reliability.js'),'utf8'),fs.readFileSync(path.join(root,'miniprogram/utils/reliability.js'),'utf8')));
 await test('dropped response retries with the same persisted key after reload',async()=>{
  let storage={},next=0;const store={load:()=>storage,save:v=>storage=structuredClone(v)};let key;
  let reliable=createReliable(store,()=>String(++next));await reliable.run('user:create',{name:'a'},async k=>{key=k;return {status:0}});
  reliable=createReliable(store,()=>String(++next));await reliable.run('user:create',{name:'a'},async k=>{assert.equal(k,key);return {status:201}});assert.equal(Object.keys(storage).length,0);
 });
 await test('double tap shares one in-flight write; deliberate later create has a new key',async()=>{
  let calls=0,finish,seq=0,keys=[];const reliable=createReliable({load:()=>({}),save(){}},()=>String(++seq));
  const send=key=>{calls++;keys.push(key);return new Promise(r=>finish=r)};
  const a=reliable.run('create',{name:'a'},send),b=reliable.run('create',{name:'a'},send);assert.equal(a,b);await Promise.resolve();assert.equal(calls,1);finish({status:201});await a;
  await reliable.run('create',{name:'a'},async key=>{keys.push(key);return {status:201}});assert.notEqual(keys[0],keys[1]);
 });
 await test('500 keeps uncertain identity; a deterministic conflict releases it',async()=>{
  let seq=0,keys=[];const reliable=createReliable({load:()=>({}),save(){}},()=>String(++seq));
  for(const status of [500,409,200])await reliable.run('update',{version:1},async k=>{keys.push(k);return {status}});
  assert.equal(keys[0],keys[1]);assert.notEqual(keys[1],keys[2]);
 });
 await test('item form observer works and resolves signed image previews',async()=>{
  const {instance,def}=loadDefinition('miniprogram/components/item-form/item-form.js',{imageSrc:async raw=>'signed:'+raw});
  def.observers['visible, item'].call(instance,true,null);await Promise.resolve();assert.equal(instance.data.form.category,'数码电器');
  await instance.refreshDisplayImages(['/uploads/a.png']);assert.deepEqual(Array.from(instance.data.displayImages),['signed:/uploads/a.png']);
 });
 await test('item save blocks double submission and emits success once',async()=>{
  let calls=0,finish;const {instance}=loadDefinition('miniprogram/components/item-form/item-form.js',{itemCreate:()=>{calls++;return new Promise(r=>finish=r)}});
  instance.data.form={name:'物品',images:[],quantity:1};const a=instance.onSave();await instance.onSave();assert.equal(calls,1);finish({ok:true});await a;assert.equal(instance.events.filter(x=>x.event==='saved').length,1);
 });
 await test('mini API preserves server version in a conflict response',async()=>{
  const server={id:1,version:2};const storage={wb_token:'t'};
  const module={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(root,'miniprogram/utils/api.js'),'utf8'),{module,require:name=>name==='../config'?{API_BASE:'http://localhost'}:createReliable,wx:{getStorageSync:k=>storage[k],setStorageSync:(k,v)=>storage[k]=v,request:o=>o.success({statusCode:409,data:{ok:false,error:{code:'VERSION_CONFLICT'},server}})}});
  assert.equal((await module.exports.itemUpdate(1,{version:1})).server.version,2);
 });
 for(const [entity,page]of [['item','items'],['todo','todos']]){
  await test(page+' conflict confirmation uses latest version and retains draft on another conflict',async()=>{
   let sent;const api={[(entity==='item'?'item':'todo')+'Update']:async(id,payload)=>{sent=payload;return {status:409,error:{message:'再次冲突'},server:{id,version:3}}}};
   const {instance}=loadDefinition('miniprogram/pages/'+page+'/'+page+'.js',api,'Page');
   instance.data.conflict={local:{name:'草稿',title:'草稿'},server:{version:2},[entity]:{id:1,version:1}};
   await instance.forceOverwrite();assert.equal(sent.version,2);assert.equal(instance.data.conflict.server.version,3);assert.equal(instance.data.conflict.local.name,'草稿');
   instance.data['editing'+(entity==='item'?'Item':'Todo')]={id:1,version:1};instance.closeConflict();assert.equal(instance.data.formVisible,true);assert.equal(instance.data['editing'+(entity==='item'?'Item':'Todo')].name,'草稿');
  });
 }
 await test('completed task numeric binding triggers restore with current version',async()=>{
  let sent;const {instance}=loadDefinition('miniprogram/pages/todos/todos.js',{todoRestore:async(id,version)=>{sent={id,version};return {ok:false,error:{message:'test'}}}},'Page');instance.data.todos=[{id:7,version:4}];await instance.toggleDone({currentTarget:{dataset:{id:7,done:1}}});assert.deepEqual(sent,{id:7,version:4});
 });
 await test('page polling updates foreground list but pauses for a draft and clears on hide',async()=>{
  let calls=0;const api={getToken:()=>'',me:async()=>({ok:true,data:{}}),items:async()=>{calls++;return {ok:true,data:[]}}};
  const {instance,timers}=loadDefinition('miniprogram/pages/items/items.js',api,'Page');instance.onShow();await Promise.resolve();instance.data.loading=false;api.getToken=()=> 'token';const tick=[...timers.values()][0];tick();await Promise.resolve();assert.equal(calls,1);instance.data.formVisible=true;tick();assert.equal(calls,1);instance.onHide();assert.equal(timers.size,0);
 });
 await test('task loop binds declared todo alias and filter labels reference real fields',()=>{
  assert.match(fs.readFileSync(path.join(root,'miniprogram/pages/todos/todos.wxml'),'utf8'),/wx:for="\{\{todos\}\}" wx:for-item="todo"/);
  const s=fs.readFileSync(path.join(root,'miniprogram/pages/items/items.wxml'),'utf8');assert(s.includes('categories[catIndex]'));assert(s.includes('statuses[statusIndex]'));
 });

 function webHarness() {
  const nodes=new Map(),requests=[],listeners={},storage={};
  function node(selector){if(!nodes.has(selector)){const classes=new Set(['hidden']);nodes.set(selector,{value:'',dataset:{},textContent:'',innerHTML:'',disabled:false,handlers:{},classList:{contains:x=>classes.has(x),add:x=>classes.add(x),remove:x=>classes.delete(x),toggle(x,on){if(on===undefined)on=!classes.has(x);on?classes.add(x):classes.delete(x)}},addEventListener(event,fn){this.handlers[event]=fn},querySelector(){return {disabled:false}},querySelectorAll(){return []},reset(){}})}return nodes.get(selector)}
  const document={hidden:false,querySelector:node,querySelectorAll:()=>[],addEventListener:(name,fn)=>listeners[name]=fn};
  const context={document,localStorage:{getItem:k=>storage[k]||null,setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]},setTimeout:()=>1,clearTimeout(){},setInterval:fn=>listeners.timer=fn,confirm:()=>true,prompt:()=>'',console,createReliableWrites:createReliable,fetch:async(p,options)=>{const body=options.body?JSON.parse(options.body):{};requests.push({path:p,body,options});const payload=p==='/api/meta'?{ok:true,data:{item_categories:[],item_statuses:[],todo_categories:[],priorities:[]}}:p.startsWith('/api/items/')&&options.method==='PUT'?{ok:false,error:{message:'冲突'},server:{id:1,version:2,name:'服务器版本'}}:{ok:true,data:[]};return {status:payload.ok?200:409,json:async()=>payload}}};
  vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(root,'web/app.js'),'utf8'),context);
  return {context,requests,node,listeners,run:code=>vm.runInContext(code,context)};
 }
 await test('web form keeps its original version after a background response and confirms latest conflict',async()=>{
  const h=webHarness();await Promise.resolve();h.run("S.token='test';S.currentItemId=1;S.currentItemVersion=1;S.items=[{id:1,version:2}]");
  const form=h.node('#itemForm');for(const [name,value]of Object.entries({name:'草稿',category:'数码电器',quantity:'1',location:'位置',status:'在用',note:''}))form[name]={value};
  await form.handlers.submit({preventDefault(){},target:form});assert.equal(h.requests.find(x=>x.options.method==='PUT').body.version,1);
  await h.node('#conflictForce').handlers.click();const writes=h.requests.filter(x=>x.options.method==='PUT');assert.equal(writes[1].body.version,2);assert(h.run('S.pendingConflict !== null'));
  h.node('#conflictCancel').handlers.click();assert.equal(h.node('#itemModal').classList.contains('hidden'),false);assert.equal(form.name.value,'草稿');
 });
 await test('web poll pauses for editing and resumes when the modal closes',async()=>{
  const h=webHarness();await Promise.resolve();h.run("S.token='test'");h.node('#items').classList.remove('hidden');h.node('#itemModal').classList.remove('hidden');
  let n=h.requests.length;await h.run('autoSync()');assert.equal(h.requests.length,n);
  h.node('#itemModal').classList.add('hidden');await h.run('autoSync()');assert(h.requests.slice(n).some(x=>x.path.startsWith('/api/items?')));
 });

 await test('web restore and delete controls send the rendered task version',async()=>{
  const h=webHarness();await Promise.resolve();h.run("S.token='test';S.todos=[{id:7,version:4,title:'完成任务',completed:1,priority:'中',category:'家庭生活'}]");
  const restore=h.node('restore-button');restore.dataset={restore:'7'};
  const remove=h.node('delete-button');remove.dataset={tdel:'7'};
  h.node('#todoList').querySelectorAll=selector=>selector==='[data-restore]'?[restore]:selector==='[data-tdel]'?[remove]:[];
  h.run('renderTodos()');await restore.handlers.click();assert.equal(h.requests.find(r=>r.path==='/api/todos/7/restore').body.version,4);
  h.run("S.todos=[{id:7,version:5,title:'任务',completed:0,priority:'中',category:'家庭生活'}]");
  await remove.handlers.click();assert.equal(h.requests.find(r=>r.path==='/api/todos/7'&&r.options.method==='DELETE').body.version,5);
 });
 console.log(passed+' client regression tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
