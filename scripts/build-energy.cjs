const {spawnSync,execFileSync}=require('node:child_process')
const {mkdirSync,renameSync,rmSync}=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
const dir=path.join(root,'native','bin')
const temp=path.join(dir,'energy-'+process.pid+'.exe')
mkdirSync(dir,{recursive:true})
try {
  const result=spawnSync(process.env.CXX || 'g++',['-std=c++17','-O2','-Wall','-Wextra','-static','-s','native/energy.cpp','-o',temp,
    '-luser32','-lntdll','-lsetupapi','-lpowrprof'],{cwd:root,stdio:'inherit',windowsHide:true})
  if(result.error) throw result.error
  assert.equal(result.status,0)
  const frame=JSON.parse(execFileSync(temp,['--once'],{encoding:'utf8',windowsHide:true,timeout:8000}))
  assert.ok(frame.cpu.pct>=0 && frame.cpu.pct<=100 && frame.mem.total_gb>0)
  assert.ok(frame.power.w>0 && frame.apps.every(r=>r.cpu_pct>=0 && r.mem_gb>=0 && !r.title))
  assert.ok(frame.apps.reduce((s,a)=>s+a.power_w,0)<=frame.power.w+0.05)
  console.log({groups:frame.apps.length,sampleMs:frame.meta.sample_ms,scope:frame.power.scope,packageMeter:frame.power.package_w!=null,battery:frame.battery.pct!=null})
  renameSync(temp,path.join(dir,'energy.exe'))
} finally {rmSync(temp,{force:true})}
require('./build-hub.cjs')
