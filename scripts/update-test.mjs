/** Node 24+. Only generated data in a unique temporary directory. */
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'mirror-update-'))
registerHooks({
  resolve(id, ctx, next) {
    if (id.startsWith('.') && ctx.parentURL?.endsWith('.ts')) {
      const url = new URL(id + '.ts', ctx.parentURL)
      if (existsSync(url)) return { shortCircuit: true, url: url.href }
    }
    return next(id, ctx)
  },
  load(url, ctx, next) {
    if (url.endsWith('.ts')) return { shortCircuit: true, format: 'module',
      source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) }
    return next(url, ctx)
  }
})


const service=name=>import(pathToFileURL(join(root,'src/main/services',name+'.ts')))
const {idleWindow}=await service('idleWindow')
{
  const original=globalThis.setTimeout
  let run,request,allowed=true,released=0
  const frame={}
  const page=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false,
    send:(channel,token)=>{request={channel,token}}})
  const window=Object.assign(new EventEmitter(),{webContents:page,isDestroyed:()=>false,isVisible:()=>false})
  try{
    globalThis.setTimeout=(fn,delay)=>{assert.equal(delay,15000);run=fn}
    idleWindow(window,()=>allowed,()=>released++)
    const reply=(req,senderFrame=frame)=>page.emit('ipc-message',{senderFrame},req.channel,req.token)
    window.emit('hide');run()
    const stale=request
    window.emit('show');reply(stale)
    window.emit('hide');run()
    reply(stale);reply(request,{})
    allowed=false;reply(request)
    assert.equal(released,0)
    allowed=true;reply(request);reply(request)
    assert.equal(released,1)
    window.emit('hide');run();window.emit('closed');reply(request)
    assert.equal(released,1)
  }finally{globalThis.setTimeout=original}
  console.log('PASS: idle window, stale replies, subframes and reopen')
}
const {parseRelease,download,newer,lookup}=await service('release')
const {executable,activeSlot,confirmSlot,writeJson}=await service('updateFiles')
const {Updater}=await service('updater')
const {guidance,share}=await import(pathToFileURL(join(root,'shared/guidance.ts')))
const {proposals,memoMatch,related,bucket}=await import(pathToFileURL(join(root,'shared/pilot.ts')))
const {indexDesktop,findDesktop}=await import(pathToFileURL(join(root,'shared/desktop.ts')))
const {miniLayout,dragPoint}=await import(pathToFileURL(join(root,'shared/mini.ts')))
const hub=await import(pathToFileURL(join(root,'shared/hub.ts')))
const care=await import(pathToFileURL(join(root,'shared/care.ts')))
const testPC={ram:16,available:8,cpu:30,ts:20000,drives:[{letter:'D',capacity:100,free:8}],battery:17,ac:0,
  net:{ether:true,wifi:false},audio:{name:'test',volume:40,mute:true}}
const samples=[95,97,96,88,90].map((cpu,i)=>({cpu,ts:i*2000+12000}))
assert.equal(care.assess('电脑卡顿',testPC,samples).attention,true)
assert.equal(care.assess('电脑卡顿',testPC,samples.slice(0,1)).attention,false)
assert.equal(care.assess('电脑卡顿',testPC,[...samples.slice(0,2),{cpu:null,ts:16000}]).attention,false)
assert.equal(care.assess('网络慢',testPC,[]).attention,false)
assert.equal(care.assess('没有声音',testPC,[]).attention,true)
assert.equal(care.assess('电池不耐用',testPC,[]).attention,true)
assert.match(care.assess('空间不足',testPC,[]).title,/D 盘.*8%/)
assert.match(care.assess('空间不足',{drives:[{letter:'C',free:92.2,capacity:400}]},[]).title,/C 盘.*23%/)
assert.match(care.assess('空间不足',{drives:[{letter:'C',free:1,capacity:400}]},[]).title,/不足 1%/)
assert.equal(care.readable(16*1024**2),'16.0 MB')
assert.deepEqual(care.durations,[30,60,120])
assert.deepEqual(hub.validPins(['task','task','bad','__proto__','clip']),['task','clip'])
assert.equal(hub.validPins(hub.tools.map(t=>t[0])).length,8)
assert.equal(hub.speed(1048576),'1.0 MB/s')
assert.equal(hub.speed(undefined),'—')
assert.deepEqual(hub.alerts({ac:0,battery:9,drives:[{letter:'C',free:1,capacity:100}],ram:32,available:2}).map(t=>t.action),['power','storage','task'])
assert.deepEqual(hub.alerts({ac:1,battery:9,drives:[],ram:32,available:8}),[])
for(const a of [{x:-1600,y:-200,width:1600,height:900},{x:0,y:0,width:1920,height:1040}]){
  for(const pt of [{x:a.x+1,y:a.y+2},{x:a.x+a.width-58,y:a.y+a.height-58},{x:a.x-450,y:a.y-100}]){
    const expanded=miniLayout(pt,a,'menu')
    const {x,y,width,height}=expanded.bounds
    assert.ok(x>=a.x&&y>=a.y&&x+width<=a.x+a.width&&y+height<=a.y+a.height)
    assert.deepEqual(miniLayout(expanded.pin,a,'closed').pin,expanded.pin)
  }
}
assert.equal(dragPoint({x:10,y:20},{x:1,y:2},{x:3,y:4}),null)
assert.deepEqual(dragPoint({x:10,y:20},{x:1,y:2},{x:-11,y:16}),{x:-2,y:34})
const desktop=indexDesktop([
  {name:'产品体验报告.pdf',aliases:'',location:'D:/资料',used:10},
  {name:'产品报告.pdf',aliases:'',location:'D:/旧资料',used:0},
  {name:'Visual Studio Code',aliases:'VS Code',location:'C:/Programs',used:20}
])
assert.equal(findDesktop(desktop,'产品 报告')[0].name,'产品体验报告.pdf')
assert.equal(findDesktop(desktop,'产品报告.pdf')[0].used,0)
assert.equal(findDesktop(desktop,'vsCODE')[0].used,20)
assert.equal(findDesktop(desktop,'旧资料 PDF').length,1)
assert.equal(findDesktop(desktop,'不存在').length,0)
assert.equal(findDesktop(desktop,'')[0].used,20)
const monday='2026-12-28'
const clock=new Date(monday+'T08:30:00')
const scheduled={id:1,day:monday,title:'评审',status:'open',source:'manual',remindAt:'09:00',estMinutes:60}
const flex={...scheduled,id:2,title:'整理方案',remindAt:undefined,estMinutes:25}
const urgent={...flex,id:3,title:'务必核对时间'}
const study={...flex,id:4,title:'学伴复习',source:'zhiyuan',dueAt:+new Date(monday+'T08:40:00')}
const suggestions=proposals([scheduled,flex,urgent,study],monday,14,clock)
assert.deepEqual(suggestions.map(d=>[d.id,d.hm]),[[3,'10:05'],[2,'14:00']])
assert.equal(proposals([flex],monday,null,new Date(monday+'T11:50:00'))[0].hm,'13:00')
assert.equal(proposals([flex],monday,null,new Date(monday+'T21:25:00')).length,0)
assert.equal(proposals([{...flex,day:'2026-12-27'}],monday,null,clock)[0].id,2)
const memo={id:'x',title:'知源学伴',body:'添加学习复盘',updatedAt:+new Date('2026-12-27T22:00:00')}
assert.ok(memoMatch(memo,'上周我想给知源学伴加什么功能',clock))
assert.ok(!memoMatch(memo,'本周 知源学伴',clock))
assert.equal(related(memo,[memo,{...memo,id:'y'}])[0].note.id,'y')
assert.equal(bucket('Code.exe'),'开发')
assert.equal(bucket('chrome'),'其他')
console.log('PASS: plans, priorities, buffers, overdue tasks, deadlines, memo search and app groups')
const {mkdirSync}=await import('node:fs')
const original=global.fetch
const digest='sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const asset={name:'TodayMirror-1.0.0-win-x64.zip',state:'uploaded',size:3,digest,
  browser_download_url:'https://github.com/space-based-railgun/today-mirror/releases/download/v1.0.0/TodayMirror-1.0.0-win-x64.zip'}
const record={tag_name:'v1.0.0',prerelease:false,draft:false,assets:[asset]}
const signal=new AbortController().signal
try{
  const release=parseRelease(record)
  assert.equal(newer('0.10.0','0.9.9'),true)
  for(const version of ['0.9.9','0.8.9','0.9.10-beta','../../file','0.99.09'])assert.ok(!newer(version,'0.9.9'))
  for(const invalid of [{prerelease:true},{draft:true},{assets:[]},{tag_name:'v1.1.0'},{assets:[asset,asset]},
    ...[{digest:null},{size:1e12},{browser_download_url:'https://example.org/fake.zip'}].map(p=>({assets:[{...asset,...p}]}))])
    assert.throws(()=>parseRelease({...record,...invalid}))
  global.fetch=async()=>new Response('abc')
  await download(release,join(scratch,'ok'),signal,()=>{})
  const part=join(scratch,'download.part')
  writeFileSync(part,'a')
  global.fetch=async(_url,opts)=>{
    assert.equal(opts.headers.Range,'bytes=1-')
    return new Response('bc',{status:206,headers:{'content-range':'bytes 1-2/3'}})
  }
  await download(release,part,signal,()=>{})
  assert.equal(readFileSync(part,'utf8'),'abc')
  writeFileSync(part,'x')
  await assert.rejects(download(release,part,signal,()=>{}),/SHA-256/)
  assert.ok(!existsSync(part))
  writeFileSync(part,'a')
  global.fetch=async()=>new Response('c',{status:206,headers:{'content-range':'bytes 2-2/3'}})
  await assert.rejects(download(release,part,signal,()=>{}),/下载区间/)
  assert.ok(!existsSync(part))
  writeFileSync(part,'ab')
  global.fetch=async()=>new Response('abc')
  await download(release,part,signal,()=>{})
  assert.equal(readFileSync(part,'utf8'),'abc')
  global.fetch=async()=>new Response('bad')
  await assert.rejects(download(release,join(scratch,'bad'),signal,()=>{}),/SHA-256/)
  global.fetch=async()=>Response.redirect('https://example.org/fake.zip')
  await assert.rejects(download(release,join(scratch,'redirect'),signal,()=>{}),/GitHub/)
  global.fetch=async()=>new Response('',{status:429})
  await assert.rejects(lookup(signal),/限制/)
  let calls=0
  global.fetch=async()=>{calls++;return Response.json(record)}
  const manager=new Updater(scratch,()=>false,()=>{},()=>assert.fail('unexpected restart'))
  manager.start()
  manager.action('check');manager.action('check')
  await new Promise(resolve=>setTimeout(resolve,30))
  assert.equal(calls,1)
  assert.equal(manager.state.phase,'available')
  manager.action('install');manager.action('cancel')
  await new Promise(resolve=>setTimeout(resolve,30))
  assert.equal(manager.state.phase,'available')
  manager.stop()
  assert.throws(()=>executable(scratch,{name:'../outside',version:'1.0.0'}))
  const slot={name:'install-xyzABC',version:'1.0.0'}
  const exe=executable(scratch,slot), base=resolve(exe,'../resources/app')
  mkdirSync(join(base,'out/main'),{recursive:true})
  writeJson(join(base,'package.json'),{name:'today-mirror',version:'1.0.0',main:'out/main/index.js'})
  for(const file of [exe,...['out/main/index.js','out/preload/index.js','out/renderer/index.html','native/bin/foreground.exe','native/bin/energy.exe'].map(s=>join(base,s))]){
    mkdirSync(resolve(file,'..'),{recursive:true});writeFileSync(file,'test')
  }
  writeJson(join(scratch,'pending.json'),slot)
  assert.equal(activeSlot(scratch,'0.3.0'),null)
  assert.equal(confirmSlot(scratch,'1.0.0','wrong.exe'),false)
  assert.equal(confirmSlot(scratch,'1.0.0',exe),true)
  assert.equal(activeSlot(scratch,'0.3.0').version,'1.0.0')
  assert.equal(activeSlot(scratch,'1.0.0'),null)
  const bad={name:'install-absent',version:'1.1.0'}
  writeJson(join(scratch,'active.json'),{active:bad,previous:slot})
  assert.equal(activeSlot(scratch,'0.3.0').version,'1.0.0')
  const t={active:120,focus:60,switches:36,apps:[],hours:Array(24).fill(null)}
  const r={mode:'day',tasks:{done:1,total:2},recorded:1,total:t,slots:[{current:t}],paired:null}
  assert.equal(share(t),50)
  assert.equal(share({...t,legacy:true}),null)
  assert.equal(share({...t,active:0}),null)
  assert.equal(guidance(r).rate,18)
  assert.equal(guidance(r).delta,null)
  assert.equal(guidance({...r,paired:{count:1,current:t,prior:{...t,focus:90}}}).delta,-25)
  assert.equal(guidance({...r,total:{...t,legacy:true}}).task,'')
  console.log('PASS: release origin, versions, digest, redirects, cancellation, activation, fallback, guidance and missing data')
}finally{
  global.fetch=original
  rmSync(scratch,{recursive:true,force:true})
}
