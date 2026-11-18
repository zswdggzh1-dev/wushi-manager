#!/usr/bin/env python3
"""Personal manager. Python 3.9+ standard library, SQLite durable storage."""
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get('DATA_DIR', ROOT / 'data')).resolve()
DB = DATA / 'manager.sqlite3'
IMAGE_SECRET = secrets.token_bytes(32)
ITEM_CATEGORIES = ['数码电子', '衣物鞋包', '家居用品', '图书文具', '运动户外', '证件资料', '其他物品']
TASK_CATEGORIES = ['个人事务', '工作学习', '家庭生活', '健康运动']
SCHEMA = '''
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS records_owner ON records(user_id,kind,updated_at);
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,mime TEXT NOT NULL,body BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS requests(user_id TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(user_id,key));
CREATE TABLE IF NOT EXISTS attempts(ip TEXT NOT NULL,at INTEGER NOT NULL);
'''

def connect():
    c = sqlite3.connect(str(DB), timeout=15)
    c.row_factory = sqlite3.Row
    return c

def init_db():
    DATA.mkdir(parents=True, exist_ok=True)
    with connect() as c:
        c.executescript(SCHEMA)

def password_hash(password, salt):
    return hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 210000).hex()

class APIError(Exception):
    def __init__(self, status, message, **extra):
        self.status, self.payload = status, dict(error=message, **extra)

def check(condition, message, status=400):
    if not condition:
        raise APIError(status, message)

def clean(kind, b):
    check(isinstance(b, dict), '记录格式错误')
    fields = {'name','category','quantity','location','status','notes','image'} if kind == 'items' else {'name','category','date','priority','notes','completed'}
    out = {k: b[k] for k in fields if k in b}
    check(isinstance(out.get('name'), str) and 0 < len(out['name'].strip()) <= 120, '名称必填，最多120字')
    out['name'] = out['name'].strip()
    out.setdefault('category', (ITEM_CATEGORIES if kind == 'items' else TASK_CATEGORIES)[0])
    check(out['category'] in (ITEM_CATEGORIES if kind == 'items' else TASK_CATEGORIES), '请选择有效分类')
    out.setdefault('notes','')
    check(isinstance(out['notes'],str) and len(out['notes']) <= 5000, '备注最多5000字')
    if kind == 'items':
        out.setdefault('quantity',1); out.setdefault('location',''); out.setdefault('status','在用'); out.setdefault('image','')
        check(type(out['quantity']) is int and 0 <= out['quantity'] <= 1000000, '数量需为0至1000000的整数')
        check(isinstance(out['location'],str) and len(out['location'])<=120,'位置最多120字')
        check(out['status'] in ['在用','闲置','借出','待处理'], '状态无效')
        check(isinstance(out['image'],str) and (out['image']=='' or re.fullmatch(r'/api/images/[a-f0-9]{32}',out['image'])), '图片地址无效')
    else:
        out.setdefault('date',''); out.setdefault('priority','普通'); out.setdefault('completed',False)
        check(out['priority'] in ['低','普通','高'], '优先级无效')
        check(type(out['completed']) is bool, '完成状态无效')
        try:
            if out['date']: dt.date.fromisoformat(out['date'])
        except (ValueError, TypeError): raise APIError(400,'日期无效')
        check(isinstance(out['date'],str), '日期无效')
    return out

def record(row):
    return dict(json.loads(row['body']), id=row['id'], version=row['version'], updated_at=row['updated_at'], deleted=bool(row['deleted']))

class Handler(BaseHTTPRequestHandler):
    server_version = 'PersonalManager/1'
    def setup(self):
        super().setup()
        self.connection.settimeout(30)
    def log_message(self, fmt, *args):
        # Do not log credentials, session tokens, image tickets or request bodies.
        print('%s %s' % (self.command, urlsplit(self.path).path), flush=True)
    def send(self, status, body, mime='application/json; charset=utf-8'):
        raw = json.dumps(body,ensure_ascii=False).encode() if isinstance(body,(dict,list)) else body
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers(); self.wfile.write(raw)
    def do_GET(self): self.dispatch()
    def do_POST(self): self.dispatch()
    def do_PATCH(self): self.dispatch()
    def do_DELETE(self): self.dispatch()
    def dispatch(self):
        try:
            path = urlsplit(self.path).path
            if not path.startswith('/api/'):
                check(self.command=='GET','不支持的方法',405)
                files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'}
                check(path in files,'页面不存在',404)
                f=ROOT/'web'/files[path]
                return self.send(200,f.read_bytes(),{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'}[f.suffix])
            if self.command=='GET' and path=='/api/health': return self.send(200,{'ok':True})
            n=int(self.headers.get('Content-Length','0'))
            check(0<=n<=4*1024*1024,'请求超过4MB',413)
            b={}
            if n:
                try: b=json.loads(self.rfile.read(n))
                except (ValueError, UnicodeError): raise APIError(400,'JSON格式错误')
                check(isinstance(b,dict),'请求需为JSON对象')
            with connect() as c:
                if path in ['/api/register','/api/login'] and self.command=='POST':
                    return self.auth(c,path,b)
                token=self.headers.get('Authorization','').removeprefix('Bearer ')
                # Scoped short-lived image ticket, usable only for this image and owner.
                image_match=re.fullmatch(r'/api/images/([a-f0-9]{32})',path)
                if image_match and self.command=='GET':
                    q=parse_qs(urlsplit(self.path).query)
                    ticket=q.get('ticket',[''])[0]
                    if ticket:
                        return self.image_ticket(c,image_match[1],ticket)
                s=c.execute('SELECT * FROM sessions WHERE token=? AND expires>?',(hashlib.sha256(token.encode()).hexdigest(),int(time.time()))).fetchone()
                check(s is not None,'请重新登录',401)
                uid=s['user_id']
                if path=='/api/me' and self.command=='GET':
                    u=c.execute('SELECT username FROM users WHERE id=?',(uid,)).fetchone()
                    return self.send(200,dict(username=u['username'],item_categories=ITEM_CATEGORIES,task_categories=TASK_CATEGORIES))
                if path=='/api/logout' and self.command=='POST':
                    c.execute('DELETE FROM sessions WHERE token=?',(s['token'],)); c.commit()
                    return self.send(200,{'ok':True})
                if image_match and self.command=='GET': return self.get_image(c,uid,image_match[1])
                if image_match and self.command=='POST':
                    row=c.execute('SELECT id FROM uploads WHERE id=? AND user_id=?',(image_match[1],uid)).fetchone()
                    check(row is not None,'图片不存在',404)
                    expires=int(time.time())+300
                    sig=hmac.new(IMAGE_SECRET,f'{image_match[1]}:{expires}:{s["token"]}'.encode(),'sha256').hexdigest()
                    return self.send(200,{'url':f'{path}?ticket={expires}.{sig}.{s["token"]}'})
                if path=='/api/images' and self.command=='POST': return self.upload(c,uid,b)
                if path=='/api/sync' and self.command=='GET':
                    rows=c.execute('SELECT * FROM records WHERE user_id=? ORDER BY updated_at,id',(uid,)).fetchall()
                    return self.send(200,{'items':[record(r) for r in rows if r['kind']=='items'],'tasks':[record(r) for r in rows if r['kind']=='tasks']})
                m=re.fullmatch(r'/api/(items|tasks)(?:/([a-f0-9]{32}|batch))?',path)
                check(m is not None,'接口不存在',404)
                kind,rid=m.groups()
                if self.command=='GET':
                    if rid:
                        r=c.execute('SELECT * FROM records WHERE id=? AND user_id=? AND kind=? AND deleted=0',(rid,uid,kind)).fetchone()
                        check(r is not None,'记录不存在',404)
                        return self.send(200,record(r))
                    rows=c.execute('SELECT * FROM records WHERE user_id=? AND kind=? AND deleted=0 ORDER BY updated_at DESC,id',(uid,kind)).fetchall()
                    return self.send(200,[record(r) for r in rows])
                check(self.command in ['POST','PATCH','DELETE'],'不支持的方法',405)
                key=self.headers.get('Idempotency-Key','')
                check(bool(re.fullmatch(r'[a-zA-Z0-9_-]{8,100}',key)),'缺少有效的幂等请求标识')
                fingerprint=hashlib.sha256((self.command+path+json.dumps(b,sort_keys=True)).encode()).hexdigest()
                c.execute('BEGIN IMMEDIATE')
                old=c.execute('SELECT * FROM requests WHERE user_id=? AND key=?',(uid,key)).fetchone()
                if old:
                    check(old['fingerprint']==fingerprint,'同一请求标识被用于不同操作',409)
                    return self.send(200,json.loads(old['response']))
                if rid=='batch':
                    check(kind=='items' and self.command=='POST','批量操作无效')
                    entries=b.get('entries'); check(isinstance(entries,list) and 0<len(entries)<=200,'每批1至200条')
                    check(all(isinstance(e,dict) and isinstance(e.get('id'),str) for e in entries),'批量记录格式错误')
                    check(len(set(e['id'] for e in entries))==len(entries),'批量记录重复')
                    check(b.get('action') in ['delete','update'],'批量操作无效')
                    changes=b.get('changes',{})
                    check(isinstance(changes,dict) and set(changes)<= {'category','location','status'},'批量仅可修改分类、位置、状态')
                    result=[self.modify(c,uid,kind,e['id'],e, 'DELETE' if b['action']=='delete' else 'PATCH', changes) for e in entries]
                elif not rid and self.command=='POST':
                    body=clean(kind,b); self.check_image(c,uid,body)
                    rid=secrets.token_hex(16)
                    c.execute('INSERT INTO records VALUES(?,?,?,?,?,?,0)',(rid,uid,kind,json.dumps(body),1,time.time_ns()//1000000))
                    result=record(c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone())
                elif rid and self.command in ['PATCH','DELETE']:
                    result=self.modify(c,uid,kind,rid,b,self.command)
                else: raise APIError(405,'不支持的方法')
                c.execute('INSERT INTO requests VALUES(?,?,?,?)',(uid,key,fingerprint,json.dumps(result)))
                c.commit()
                return self.send(200,result)
        except APIError as e: self.send(e.status,e.payload)
        except (ValueError,TypeError,OverflowError): self.send(400,{'error':'请求参数错误'})
        except Exception:
            import traceback; traceback.print_exc()
            self.send(500,{'error':'服务器错误，请稍后重试'})
    def check_image(self,c,uid,body):
        if body.get('image'):
            check(c.execute('SELECT id FROM uploads WHERE id=? AND user_id=?',(body['image'].split('/')[-1],uid)).fetchone() is not None,'图片不存在或无权使用',403)
    def modify(self,c,uid,kind,rid,b,method,changes=None):
        row=c.execute('SELECT * FROM records WHERE id=? AND user_id=? AND kind=?',(rid,uid,kind)).fetchone()
        check(row is not None,'记录不存在',404)
        if row['deleted'] or type(b.get('version')) is not int or row['version']!=b['version']:
            raise APIError(409,'数据已被其他设备修改，请刷新后重新确认',current=record(row))
        body=json.loads(row['body'])
        if method=='PATCH':
            body.update(changes if changes is not None else b)
            body=clean(kind,body); self.check_image(c,uid,body)
        c.execute('UPDATE records SET body=?,version=version+1,updated_at=?,deleted=? WHERE id=?',(json.dumps(body),time.time_ns()//1000000,int(method=='DELETE'),rid))
        return record(c.execute('SELECT * FROM records WHERE id=?',(rid,)).fetchone())
    def auth(self,c,path,b):
        username=b.get('username',''); password=b.get('password','')
        check(isinstance(username,str) and re.fullmatch(r'[A-Za-z0-9_]{3,32}',username),'账号为3至32位字母、数字或下划线')
        username=username.lower()
        check(isinstance(password,str) and 10<=len(password)<=128,'密码需10至128位')
        now=int(time.time()); ip=self.client_address[0]
        c.execute('DELETE FROM attempts WHERE at<?',(now-600,))
        count=c.execute('SELECT COUNT(*) FROM attempts WHERE ip=?',(ip,)).fetchone()[0]
        check(count<30,'尝试过多，10分钟后重试',429)
        c.execute('INSERT INTO attempts VALUES(?,?)',(ip,now)); c.commit()
        if path=='/api/register':
            check(os.environ.get('ALLOW_REGISTRATION','1')=='1','注册已关闭',403)
            salt=secrets.token_hex(16); uid=secrets.token_hex(16)
            try:
                c.execute('INSERT INTO users VALUES(?,?,?,?)',(uid,username,salt,password_hash(password,salt))); c.commit()
            except sqlite3.IntegrityError: raise APIError(409,'账号已存在')
        else:
            u=c.execute('SELECT * FROM users WHERE username=?',(username,)).fetchone()
            candidate=password_hash(password,u['salt'] if u else '00'*16)
            check(u is not None and hmac.compare_digest(candidate,u['password']),'账号或密码错误',401)
            uid=u['id']
        token=secrets.token_urlsafe(32)
        c.execute('DELETE FROM sessions WHERE expires<?',(now,))
        c.execute('INSERT INTO sessions VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),uid,now+7*86400)); c.commit()
        return self.send(200,{'token':token,'username':username})
    def upload(self,c,uid,b):
        try: raw=base64.b64decode(b.get('data',''),validate=True)
        except Exception: raise APIError(400,'图片编码无效')
        check(0<len(raw)<=2*1024*1024,'图片最大2MB',413)
        mime='image/png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else 'image/jpeg' if raw.startswith(b'\xff\xd8\xff') else 'image/webp' if raw.startswith(b'RIFF') and raw[8:12]==b'WEBP' else ''
        check(bool(mime),'仅支持PNG、JPEG、WebP图片')
        # Account quota bounds accidental storage exhaustion, including unreferenced uploads.
        used=c.execute('SELECT COALESCE(SUM(length(body)),0) FROM uploads WHERE user_id=?',(uid,)).fetchone()[0]
        check(used+len(raw)<=100*1024*1024,'账号图片容量已达100MB',413)
        rid=secrets.token_hex(16)
        c.execute('INSERT INTO uploads VALUES(?,?,?,?)',(rid,uid,mime,raw)); c.commit()
        self.send(200,{'image':'/api/images/'+rid})
    def get_image(self,c,uid,rid):
        r=c.execute('SELECT * FROM uploads WHERE id=? AND user_id=?',(rid,uid)).fetchone()
        check(r is not None,'图片不存在',404)
        return self.send(200,r['body'],r['mime'])
    def image_ticket(self,c,rid,ticket):
        try: expires,sig,hashed_token=ticket.split('.')
        except ValueError: raise APIError(401,'图片凭证无效')
        s=c.execute('SELECT * FROM sessions WHERE token=? AND expires>?',(hashed_token,int(time.time()))).fetchone()
        check(s is not None,'图片凭证失效',401)
        expected=hmac.new(IMAGE_SECRET,f'{rid}:{expires}:{hashed_token}'.encode(),'sha256').hexdigest()
        check(expires.isdigit() and int(time.time())<int(expires)<=int(time.time())+300 and hmac.compare_digest(sig,expected),'图片凭证失效',401)
        return self.get_image(c,s['user_id'],rid)

def main():
    init_db()
    host=os.environ.get('HOST','127.0.0.1'); port=int(os.environ.get('PORT','8000'))
    print(f'Personal Manager: http://{host}:{port}',flush=True)
    ThreadingHTTPServer((host,port),Handler).serve_forever()
if __name__=='__main__': main()
