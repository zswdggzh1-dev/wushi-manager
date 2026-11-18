import base64
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
import uuid
from http.server import ThreadingHTTPServer

class IntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory()
        os.environ['DATA_DIR']=cls.temp.name
        spec=importlib.util.spec_from_file_location('manager',Path(__file__).resolve().parents[1]/'backend/server.py')
        cls.mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(cls.mod)
        cls.mod.init_db(); cls.start()
        cls.a=cls.call('/register','POST',{'username':'alice','password':'alice-password-123'})[1]['token']
        cls.b=cls.call('/register','POST',{'username':'bob','password':'bob-password-123'})[1]['token']
        cls.a2=cls.call('/login','POST',{'username':'alice','password':'alice-password-123'})[1]['token']
    @classmethod
    def start(cls):
        cls.server=ThreadingHTTPServer(('127.0.0.1',0),cls.mod.Handler)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
        cls.base='http://127.0.0.1:'+str(cls.server.server_port)
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.server.server_close();cls.thread.join();cls.temp.cleanup()
    @classmethod
    def call(cls,path,method='GET',body=None,token='',key=None):
        headers={'Content-Type':'application/json','Authorization':'Bearer '+token}
        if method in ['POST','PATCH','DELETE']: headers['Idempotency-Key']=key or uuid.uuid4().hex
        req=urllib.request.Request(cls.base+'/api'+path,data=json.dumps(body).encode() if body is not None else None,method=method,headers=headers)
        try: r=urllib.request.urlopen(req,timeout=10)
        except urllib.error.HTTPError as e:r=e
        raw=r.read()
        return r.status,json.loads(raw) if 'application/json' in r.headers.get('Content-Type','') else raw
    def item(self,name='测试物品'):
        s,r=self.call('/items','POST',{'name':name,'quantity':2,'location':'书柜'},self.a);self.assertEqual(s,200);return r
    def test_01_auth_and_isolation(self):
        self.assertEqual(self.call('/items')[0],401)
        self.assertEqual(self.call('/login','POST',{'username':'alice','password':'wrong-password'})[0],401)
        self.assertEqual(self.call('/register','POST',{'username':'ALICE','password':'another-password'})[0],409)
        r=self.item()
        self.assertEqual(self.call('/items/'+r['id'],token=self.b)[0],404)
        self.assertEqual(self.call('/items/'+r['id'],'PATCH',{'version':1,'name':'偷改'},self.b)[0],404)
        self.assertEqual(self.call('/items/'+r['id'],'DELETE',{'version':1},self.b)[0],404)
        self.assertNotIn(r['id'],[x['id'] for x in self.call('/items',token=self.b)[1]])
    def test_02_item_crud_and_tombstone(self):
        r=self.item();rid=r['id']
        s,r=self.call('/items/'+rid,'PATCH',{'version':1,'name':'改名','quantity':3,'status':'闲置','notes':'备注'},self.a)
        self.assertEqual((s,r['version'],r['quantity']),(200,2,3))
        self.assertEqual(self.call('/items/'+rid,token=self.a2)[1]['name'],'改名')
        s,r=self.call('/items/'+rid,'DELETE',{'version':2},self.a)
        self.assertTrue(r['deleted']);self.assertEqual(self.call('/items/'+rid,token=self.a)[0],404)
        sync=self.call('/sync',token=self.a2)[1];self.assertTrue(next(x for x in sync['items'] if x['id']==rid)['deleted'])
    def test_03_task_complete_restore(self):
        s,r=self.call('/tasks','POST',{'name':'任务','date':'2026-11-16','priority':'高','category':'工作学习','notes':'测试'},self.a)
        self.assertEqual(s,200)
        for version,completed in [(1,True),(2,False)]:
            s,r=self.call('/tasks/'+r['id'],'PATCH',{'version':version,'completed':completed},self.a2)
            self.assertEqual(s,200);self.assertEqual(r['completed'],completed)
        self.assertEqual(self.call('/tasks/'+r['id'],'DELETE',{'version':3},self.a)[0],200)
    def test_04_idempotent_replay_and_mismatch(self):
        key=uuid.uuid4().hex;b={'name':'重复提交'}
        a=self.call('/items','POST',b,self.a,key);b2=self.call('/items','POST',b,self.a2,key)
        self.assertEqual(a,b2)
        self.assertEqual(self.call('/items','POST',{'name':'其他请求'},self.a,key)[0],409)
        self.assertEqual(self.call('/items','POST',b,self.b,key)[0],200)
    def test_05_concurrent_edit_conflict(self):
        r=self.item();path='/items/'+r['id']
        with ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda name:self.call(path,'PATCH',{'version':1,'name':name},self.a),['设备A','设备B']))
        self.assertEqual(sorted(x[0] for x in results),[200,409])
        current=next(x[1]['current'] for x in results if x[0]==409);self.assertEqual(current['version'],2)
    def test_06_concurrent_idempotent_create(self):
        key=uuid.uuid4().hex
        with ThreadPoolExecutor(4) as pool:
            results=list(pool.map(lambda _:self.call('/items','POST',{'name':'并发新增'},self.a,key),range(4)))
        self.assertTrue(all(s==200 for s,r in results));self.assertEqual(len(set(r['id'] for s,r in results)),1)
    def test_07_atomic_batch_conflict(self):
        a,b=self.item('A'),self.item('B')
        self.call('/items/'+b['id'],'PATCH',{'version':1,'name':'B更新'},self.a2)
        payload={'action':'update','entries':[{'id':a['id'],'version':1},{'id':b['id'],'version':1}],'changes':{'location':'新位置'}}
        self.assertEqual(self.call('/items/batch','POST',payload,self.a)[0],409)
        a_now=self.call('/items/'+a['id'],token=self.a)[1];self.assertEqual(a_now['version'],1);self.assertEqual(a_now['location'],'书柜')
        payload['entries'][1]['version']=2
        s,rows=self.call('/items/batch','POST',payload,self.a);self.assertEqual(s,200);self.assertTrue(all(r['location']=='新位置' for r in rows))
        payload={'action':'delete','entries':[{'id':r['id'],'version':r['version']} for r in rows]}
        s,rows=self.call('/items/batch','POST',payload,self.a);self.assertEqual(s,200);self.assertTrue(all(r['deleted'] for r in rows))
    def test_08_image_access_and_ticket(self):
        png=base64.b64encode(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')).decode()
        s,r=self.call('/images','POST',{'data':png},self.a);self.assertEqual(s,200);path=r['image'].replace('/api','')
        self.assertEqual(self.call(path,token=self.a)[0],200);self.assertEqual(self.call(path,token=self.b)[0],404);self.assertEqual(self.call(path)[0],401)
        self.assertEqual(self.call('/items','POST',{'name':'越权图片','image':r['image']},self.b)[0],403)
        ticket=self.call(path,'POST',{},self.a)[1]['url'].replace('/api','')
        self.assertEqual(self.call(ticket)[0],200)
        self.assertEqual(self.call(ticket+'x')[0],401)
        self.assertEqual(self.call('/images','POST',{'data':base64.b64encode(b'<svg/>').decode()},self.a)[0],400)
        self.assertEqual(self.call('/images','POST',{'data':'!!!'},self.a)[0],400)
    def test_09_validation(self):
        for body in [{'name':''},{'name':'x','quantity':-1},{'name':'x','quantity':1.5},{'name':'x','category':'错'},{'name':'x','image':'https://evil/a'}]:
            self.assertEqual(self.call('/items','POST',body,self.a)[0],400)
        for body in [{'name':'x','date':'2026-02-30'},{'name':'x','date':5},{'name':'x','completed':1},{'name':'x','priority':'urgent'}]:
            self.assertEqual(self.call('/tasks','POST',body,self.a)[0],400)
    def test_10_delete_conflict_and_cross_owner_batch(self):
        r=self.item();self.call('/items/'+r['id'],'DELETE',{'version':1},self.a2)
        self.assertEqual(self.call('/items/'+r['id'],'PATCH',{'version':1,'name':'失效修改'},self.a)[0],409)
        r=self.item();self.assertEqual(self.call('/items/batch','POST',{'action':'delete','entries':[{'id':r['id'],'version':1}]},self.b)[0],404)
    def test_11_logout_revokes_session_and_ticket(self):
        token=self.call('/login','POST',{'username':'alice','password':'alice-password-123'})[1]['token']
        png=base64.b64encode(b'\x89PNG\r\n\x1a\n').decode();path=self.call('/images','POST',{'data':png},token)[1]['image'].replace('/api','')
        ticket=self.call(path,'POST',{},token)[1]['url'].replace('/api','')
        self.assertEqual(self.call('/logout','POST',{},token)[0],200)
        self.assertEqual(self.call('/me',token=token)[0],401);self.assertEqual(self.call(ticket)[0],401)
    def test_12_persistence_reopen(self):
        r=self.item('持久化验证')
        self.mod.init_db()
        with self.mod.connect() as c:
            row=c.execute('SELECT body FROM records WHERE id=?',(r['id'],)).fetchone()
            self.assertEqual(json.loads(row['body'])['name'],'持久化验证')
            user=c.execute('SELECT password FROM users WHERE username=?',('alice',)).fetchone()
            self.assertNotEqual(user['password'],'alice-password-123')
    def test_13_static_and_no_traversal(self):
        for path in ['/','/style.css','/app.js']:
            with urllib.request.urlopen(self.base+path) as r:self.assertEqual(r.status,200);self.assertIn('frame-ancestors',r.headers['Content-Security-Policy'])
        try:urllib.request.urlopen(self.base+'/backend/server.py');self.fail('source exposed')
        except urllib.error.HTTPError as e:self.assertEqual(e.code,404)
    def test_14_registration_switch(self):
        os.environ['ALLOW_REGISTRATION']='0'
        try:self.assertEqual(self.call('/register','POST',{'username':'closed','password':'secure-password-123'})[0],403)
        finally:os.environ['ALLOW_REGISTRATION']='1'
    def test_15_missing_key_and_batch_duplicates(self):
        req=urllib.request.Request(self.base+'/api/items',data=b'{"name":"x"}',method='POST',headers={'Authorization':'Bearer '+self.a,'Content-Type':'application/json'})
        try:urllib.request.urlopen(req);self.fail('missing key accepted')
        except urllib.error.HTTPError as e:self.assertEqual(e.code,400)
        r=self.item();self.assertEqual(self.call('/items/batch','POST',{'action':'delete','entries':[{'id':r['id'],'version':1}]*2},self.a)[0],400)
    def test_16_restart_preserves_account_and_records(self):
        r=self.item('重启后仍存在')
        self.__class__.server.shutdown();self.__class__.server.server_close();self.__class__.thread.join()
        self.mod.init_db();self.__class__.start()
        self.assertEqual(self.call('/items/'+r['id'],token=self.a2)[1]['name'],'重启后仍存在')
        self.assertEqual(self.call('/login','POST',{'username':'alice','password':'alice-password-123'})[0],200)

if __name__=='__main__':unittest.main(verbosity=2)
