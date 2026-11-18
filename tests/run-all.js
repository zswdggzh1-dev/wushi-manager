'use strict';
// Fresh database and random loopback port; never touches server/data or existing services.
const {spawn, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const root = path.resolve(__dirname, '..');
(async () => {
  const port = await new Promise(resolve => {const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wushi-test-'));
  const env={...process.env,HOST:'127.0.0.1',PORT:String(port),DATA_DIR:dir,BASE:`http://127.0.0.1:${port}`,ALLOW_REGISTRATION:'1',APP_TIMEZONE:'Asia/Shanghai'};
  const server=spawn(process.execPath,['server/server.js'],{cwd:root,env,stdio:['ignore','pipe','pipe']});
  let logs='';server.stdout.on('data',c=>logs+=c);server.stderr.on('data',c=>logs+=c);
  let failed=false;
  try {
    let ready=false;
    for(let i=0;i<100;i++){try{const r=await fetch(env.BASE+'/api/health');if(r.ok){ready=true;break;}}catch(_){}await new Promise(r=>setTimeout(r,50));}
    if(!ready)throw new Error('Test server did not start: '+logs);
    for(const test of ['server/test-api.js','server/test-web-flow.js','server/test-sync.js','server/test-security.js','server/test-rate-limit.js','miniprogram/test-contract.js','miniprogram/validate.js','tests/test-regressions.js','tests/test-clients.js']){
      console.log('\n>>> '+test);
      const result=spawnSync(process.execPath,[test],{cwd:root,env,stdio:'inherit',timeout:60000});
      if(result.status!==0){failed=true;console.error(result.error||'Suite failed');}
    }
  } catch(e) {failed=true;console.error(e);} finally {
    if (server.exitCode === null) { server.kill('SIGTERM'); await new Promise(resolve=>server.once('exit',resolve)); }
    fs.rmSync(dir,{recursive:true,force:true});
  }
  process.exitCode=failed?1:0;
})();
