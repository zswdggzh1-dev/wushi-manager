'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const http=require('node:http');
const BASE=process.env.BASE;
let count=0;
async function request(p,{method='GET',token,body,key}={}){
 const r=await fetch(BASE+p,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});
 return {status:r.status,...await r.json()};
}
async function test(name,fn){await fn();count++;console.log('PASS '+name);}
(async()=>{
 let r=await request('/api/auth/register',{method:'POST',body:{username:'reg_'+Date.now(),password:'pass1234'}});assert.equal(r.status,201);const token=r.data.token, username=r.data.user.username;
 const call=(p,method='GET',body,key)=>request(p,{method,token,body,key});
 const create=async name=>(await call('/api/items','POST',{name,quantity:1,location:'旧位置'})).data;
 await test('malformed static URL returns 400 and service stays healthy',async()=>{
  const status=await new Promise((resolve,reject)=>http.get(BASE+'/%',r=>{r.resume();resolve(r.statusCode);}).on('error',reject));assert.equal(status,400);assert.equal((await request('/api/health')).status,200);
 });
 await test('simultaneous identical creates produce exactly one record',async()=>{
  const key=crypto.randomUUID(),body={name:'并发去重'};
  const out=await Promise.all(Array.from({length:12},()=>call('/api/items','POST',body,key)));
  assert(out.every(r=>r.status===201));assert.equal(new Set(out.map(r=>r.data.id)).size,1);
  assert.equal((await call('/api/items?q=并发去重')).data.length,1);
  assert.equal((await call('/api/items','POST',{name:'不同内容'},key)).status,409);
 });
 await test('idempotency persistence failure rolls back the business write',async()=>{
  const {DatabaseSync}=require('node:sqlite');const path=require('node:path');
  const db=new DatabaseSync(path.join(process.env.DATA_DIR,'app.db'));
  const key=crypto.randomUUID();
  db.exec(`CREATE TRIGGER test_idem_failure BEFORE INSERT ON idempotency WHEN NEW.key='${key}' BEGIN SELECT RAISE(ABORT,'injected test failure'); END`);
  try {
   assert.equal((await call('/api/items','POST',{name:'事务回滚验证'},key)).status,500);
   assert.equal((await call('/api/items?q=事务回滚验证')).data.length,0);
  } finally {db.exec('DROP TRIGGER test_idem_failure');db.close();}
  assert.equal((await call('/api/items','POST',{name:'事务回滚验证'},key)).status,201);
  assert.equal((await call('/api/items?q=事务回滚验证')).data.length,1);
 });
 await test('missing version cannot bypass update or delete conflict protection',async()=>{
  const item=await create('严格版本');
  assert.equal((await call('/api/items/'+item.id,'PUT',{name:'改名'})).status,400);
  assert.equal((await call('/api/items/'+item.id,'DELETE',{})).status,400);
  assert.equal((await call('/api/items/'+item.id)).data.version,1);
 });
 await test('edit retry replays committed success before version check',async()=>{
  const item=await create('更新重试'),key=crypto.randomUUID(),body={name:'已更新',version:1};
  const a=await call('/api/items/'+item.id,'PUT',body,key),b=await call('/api/items/'+item.id,'PUT',body,key);assert.equal(a.status,200);assert.deepEqual(a,b);assert.equal(a.data.version,2);
 });
 await test('concurrent stale edits have one winner and one conflict',async()=>{
  const item=await create('竞争修改');const out=await Promise.all(['A','B'].map(name=>call('/api/items/'+item.id,'PUT',{name,version:1},crypto.randomUUID())));assert.deepEqual(out.map(x=>x.status).sort(),[200,409]);
 });
 await test('batch stale version changes nothing; confirmed batch succeeds and replays',async()=>{
  const a=await create('批量A'),b=await create('批量B');
  await call('/api/items/'+b.id,'PUT',{name:b.name,version:1,location:'另一个设备'});
  const body={action:'set_location',entries:[{id:a.id,version:1},{id:b.id,version:1}],value:'新位置'};
  assert.equal((await call('/api/items/batch','POST',body)).status,409);
  assert.equal((await call('/api/items/'+a.id)).data.location,'旧位置');
  body.entries[1].version=2;const key=crypto.randomUUID();const first=await call('/api/items/batch','POST',body,key);assert.equal(first.status,200);assert.equal(first.data.affected,2);assert.deepEqual(await call('/api/items/batch','POST',body,key),first);
  assert.equal((await call('/api/items/'+a.id)).data.location,'新位置');
  assert.equal((await call('/api/items/batch','POST',{action:'delete',entries:[{id:a.id,version:1},{id:b.id,version:3}]})).status,409);assert.equal((await call('/api/items/'+b.id)).status,200);
 });
 await test('delete requires latest version and identical retry succeeds',async()=>{
  const item=await create('删除冲突');await call('/api/items/'+item.id,'PUT',{name:'新值',version:1});
  assert.equal((await call('/api/items/'+item.id,'DELETE',{version:1})).status,409);
  const key=crypto.randomUUID();assert.equal((await call('/api/items/'+item.id,'DELETE',{version:2},key)).status,200);assert.equal((await call('/api/items/'+item.id,'DELETE',{version:2},key)).status,200);
 });
 await test('complete and restore respect versions and support retry',async()=>{
  const todo=(await call('/api/todos','POST',{title:'任务状态'})).data;
  assert.equal((await call('/api/todos/'+todo.id+'/complete','POST',{})).status,400);
  const key=crypto.randomUUID();assert.equal((await call('/api/todos/'+todo.id+'/complete','POST',{version:1},key)).data.version,2);assert.equal((await call('/api/todos/'+todo.id+'/complete','POST',{version:1},key)).data.version,2);
  assert.equal((await call('/api/todos/'+todo.id+'/restore','POST',{version:1})).status,409);
  assert.equal((await call('/api/todos/'+todo.id+'/restore','POST',{version:2})).data.completed,0);
 });
 await test('each login gets its own independently revocable session',async()=>{
  const a=await request('/api/auth/login',{method:'POST',body:{username,password:'pass1234'}}),b=await request('/api/auth/login',{method:'POST',body:{username,password:'pass1234'}});assert.notEqual(a.data.token,b.data.token);
  await request('/api/auth/logout',{method:'POST',token:a.data.token});assert.equal((await request('/api/auth/me',{token:a.data.token})).status,401);assert.equal((await request('/api/auth/me',{token:b.data.token})).status,200);
 });
 await test('invalid calendar date rejected without persisting a task',async()=>{
  assert.equal((await call('/api/todos','POST',{title:'不存在的日期',due_date:'2026-02-30'})).status,400);
  assert.equal((await call('/api/todos')).data.filter(x=>x.title==='不存在的日期').length,0);
 });
 await test('image association is restricted to the owner',async()=>{
  const upload=await call('/api/upload','POST',{data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='});
  const other=await request('/api/auth/register',{method:'POST',body:{username:'img_'+Date.now(),password:'pass1234'}});
  assert.equal((await request('/api/items',{method:'POST',token:other.data.token,body:{name:'越权关联',images:[upload.data.url]}})).status,403);
 });
 await test('Shanghai day boundary uses local calendar date',async()=>{
  const {todayYmd}=require('../server/util');assert.equal(todayYmd(new Date('2026-11-17T16:01:00Z')),'2026-11-18');assert.equal(todayYmd(new Date('2026-11-17T15:59:00Z')),'2026-11-17');
 });
 console.log(count+' regression tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
