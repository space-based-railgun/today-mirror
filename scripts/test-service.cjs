// Isolated Windows integration test. Do not launch while a production Rust host exists.
const fs=require('node:fs'),p=require('node:path'),cp=require('node:child_process'),os=require('node:os')
const assert=require('node:assert/strict')
const root=p.resolve(__dirname,'..')
const dir=fs.mkdtempSync(p.join(os.tmpdir(),'mirror-shell-'))
const app=p.join(dir,'resources','app'), data=p.join(dir,'isolated')
const audit=p.join(data,'audit.log')
function copy(from,to){
  fs.mkdirSync(p.dirname(to),{recursive:true})
  fs.copyFileSync(from,to)
}
const runtime=p.join(root,'node_modules/electron/dist')
const exe=p.join(dir,'今日镜.exe')
const service=p.join(app,'native/bin/mirror-service.exe')
fs.mkdirSync(data,{recursive:true})
for(const f of fs.readdirSync(runtime))if(/\.(dll|pak|bin|dat)$/.test(f))copy(p.join(runtime,f),p.join(dir,f))
copy(p.join(runtime,'electron.exe'),exe)
for(const f of ['en-US','zh-CN'])copy(p.join(runtime,'locales',f+'.pak'),p.join(dir,'locales',f+'.pak'))
for(const f of ['native/bin/mirror-service.exe','native/bin/resident.exe','build/icon.ico','build/icon-green.ico','out/main/index.js','out/main/background.cjs'])copy(p.join(root,f),p.join(app,f))
fs.writeFileSync(p.join(app,'package.json'),JSON.stringify({name:'mirror-isolated',main:'entry.cjs'}))
fs.writeFileSync(p.join(app,'entry.cjs'),"const {app,dialog}=require('electron');app.setPath('userData',"+JSON.stringify(data)+");dialog.showErrorBox=(_,t)=>require('fs').writeFileSync("+JSON.stringify(p.join(dir,'error.txt'))+",t);require('./out/main/index.js')")
const config={master:false,autoCheckUpdates:false,wizardDone:true,quickKey:false,orb:false,pet:{enabled:false},bridge:{enabled:false},ai:{enabled:false}}
fs.writeFileSync(p.join(data,'config.json'),JSON.stringify(config))
const today=new Date().toLocaleDateString('sv-SE')
fs.writeFileSync(p.join(data,'schedule-day.json'),JSON.stringify(Object.fromEntries(['report','cleanup','hotspot','plan','catchup','weekly','briefing','backup','tomorrow'].map(name=>[name+'Day',today]))))
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const actions=()=>fs.existsSync(audit)?fs.readFileSync(audit,'utf8').trim().split('\n').filter(Boolean).map(l=>JSON.parse(l).action):[]
async function check(){
  console.log(dir)
  const child=cp.spawn(exe,['--autostart'],{cwd:dir,windowsHide:true,stdio:'ignore'})
  for(let i=0;i<65&&!actions().includes('service:start')&&!actions().includes('service:fallback');i++)await sleep(250)
  console.log(actions().slice(-16),child.exitCode)
  if(!actions().includes('service:start')){
    if(fs.existsSync(p.join(dir,'error.txt')))console.log(fs.readFileSync(p.join(dir,'error.txt'),'utf8').slice(0,360))
    if(child.exitCode===null)child.kill()
    throw Error('handover failed')
  }
  await sleep(1000)
  assert.equal(child.exitCode,0)
  const scope=require('node:crypto').createHash('sha256').update(data.toLowerCase()).digest('hex').slice(0,24)
  cp.execFileSync(service,['--drain',scope],{windowsHide:true,timeout:8000})
  assert(actions().includes('service:stop'))
  assert(!actions().includes('sensor:start'))
  assert(fs.existsSync(p.join(data,'today-mirror.db')))
  console.log('PASS: packaged Electron → Rust → encrypted worker → clean shutdown, capture disabled')
}
check().catch(e=>{console.error(e);process.exitCode=1})
