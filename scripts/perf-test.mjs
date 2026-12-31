/** Node 24+. Only generated data in a unique temporary directory. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mock } from 'node:test'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'mirror-test-'))
const fakeElectron = 'export const safeStorage={isEncryptionAvailable:()=>false}; export const powerMonitor={}, clipboard={}, desktopCapturer={}, screen={}, BrowserWindow={}, Notification={isSupported:()=>false}; export const app={getAppPath:()=>'+JSON.stringify(root)+'}'
registerHooks({
  resolve(id, ctx, next) {
    if (id === 'electron') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(fakeElectron) }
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

async function services(dir) {
  const load = name => import(pathToFileURL(join(dir, 'src/main/services', name + '.ts')))
  const store = await load('store')
  const { initCrypto } = await load('crypto')
  const { computeHighlights } = await load('highlights')
  return { store, initCrypto, computeHighlights, load }
}
const current = await services(root)
const baseline = process.argv[2] ? await services(resolve(process.argv[2])) : null
const { store, computeHighlights } = current
const day = '2026-01-15'
const start = new Date(day + 'T00:00:00').getTime()
const end = start + 86400000
let seed = 19
function random(n) { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed % n }
function fixture(n) {
  let ts = start
  return Array.from({ length: n }, (_, i) => {
    ts += random(6500)
    const source = ['app','app','app','app','app','browser','file','system','chat','clipboard'][i % 10]
    return { ts, source, app: 'App' + random(9), action: ({app:'focus', browser:'visit',system:'error'})[source] ?? 'modify',
      windowTitle: source === 'app' ? '测试窗口 ' + i : '', object: 'docs.example.org',
      idle: random(21) === 0, sensitive: i % 17 === 0, summary: '代码测试 ' + i }
  })
}
function power(i) {
  return { ts: start + 2000*i, source: 'python', cpuPct: 28, powerW: i % 19 ? 25.2 + (i % 8) : null,
    powerScope: 'system', apps: Array.from({length: 8}, (_, j) => ({ name: 'App' + j, powerW: 6.678 / (j+1) })) }
}
function time(fn, count = 7) {
  const times = []
  for (let i = 0; i <= count; i++) {
    const a = performance.now()
    fn()
    if (i) times.push(performance.now() - a)
  }
  return +times.sort((a,b) => a-b)[Math.floor(count/2)].toFixed(4)
}

async function checkSensor() {
  const children = []
  mock.method(childProcess, 'spawn', file => {
    const child = Object.assign(new EventEmitter(), { file, stdout: new PassThrough(), stderr: new PassThrough(), kill() { this.killed = true } })
    children.push(child)
    return child
  })
  syncBuiltinESMExports()
  try {
    const { ForegroundSensor } = await current.load('sensors/foregroundWindow')
    const { getConfig } = await current.load('config')
    getConfig().exclusions.titles = ['禁止测试']
    const events = []
    const sensor = new ForegroundSensor(e => events.push(e), () => {}, () => assert.fail('crash'))
    sensor.start()
    sensor.start()
    assert.equal(children.length, 1)
    const first = children[0]
    const frame = title => JSON.stringify({ts: start, proc: 'TestApp', pid: 2, title, idle: 300}) + '\n'
    first.stdout.write('invalid\n' + frame('禁止测试') + frame('窗口 13800138000'))
    assert.equal(events.length, 1)
    assert.ok(events[0].idle && events[0].sensitive && !JSON.stringify(events).includes('13800138000'))
    sensor.stop()
    assert.ok(first.killed)
    sensor.start()
    first.stdout.write(frame('过期'))
    first.emit('close', 0)
    assert.equal(children.length, 2)
    assert.equal(events.length, 1)
    if (existsSync(join(root, 'native/bin/foreground.exe'))) {
      assert.match(first.file, /foreground\.exe$/)
      children[1].emit('error', new Error('test'))
      children[1].emit('close', -1)
      assert.equal(children.length, 3)
    }
    const fallback = children.at(-1)
    assert.equal(fallback.file, 'powershell.exe')
    fallback.stdout.write(frame('备用'))
    assert.equal(events.length, 2)
    fallback.emit('close', 1)
    assert.ok(sensor.running)
    sensor.stop()
    assert.ok(!sensor.running)
    const { PowerSensor } = await current.load('sensors/power')
    let announceProbe
    const firstProbe = new Promise(resolve => { announceProbe = resolve })
    let probes = 0
    mock.method(childProcess, 'execFile', (file, args, opts, cb) => {
      if (args.includes('--intel-json')) {
        setImmediate(cb, null, '{"ok":true,"counts":{"warn":2}}')
      } else {
        probes++
        announceProbe(opts.signal)
        setImmediate(cb, null, process.execPath)
      }
    })
    syncBuiltinESMExports()
    const seen = []
    const energySensor = new PowerSensor(s => seen.push(s), () => ({
      scriptPath: fileURLToPath(import.meta.url), pythonPath: process.execPath
    }))
    const turns = async () => {
      for (let i = 0; i < 200; i++) {
        if (children.at(-1) !== fallback) return
        await new Promise(r => setTimeout(r, 5))
      }
      assert.fail('probe timeout')
    }
    const prior = children.length
    energySensor.start()
    const signal = await firstProbe
    energySensor.stop()
    assert.ok(signal.aborted)
    await new Promise(r => setTimeout(r, 20))
    assert.equal(children.length, prior)
    energySensor.start()
    await turns()
    const stopped = children.at(-1)
    energySensor.stop()
    energySensor.start()
    await new Promise(r => setImmediate(r))
    const active = children.at(-1)
    assert.notEqual(active, stopped)
    stopped.emit('close', 0)
    stopped.stdout.write('{"power":{"w":24}}\n')
    active.stdout.write('{"power":{"w":19}}\n')
    assert.deepEqual(seen.map(s => s.powerW), [19])
    active.emit('close', 1)
    assert.ok(energySensor.running)
    energySensor.stop()
    assert.ok(!energySensor.running)
    assert.equal(probes, 2)
    const { readIntelBrief } = await current.load('intel')
    const core = join(scratch, 'core.py')
    writeFileSync(core, '')
    writeFileSync(join(scratch, 'collectors.py'), '')
    getConfig().energy = {enabled:true, scriptPath:core, pythonPath:process.execPath}
    assert.equal((await readIntelBrief()).counts.warn, 2)
    getConfig().energy.enabled = false
    assert.equal(await readIntelBrief(), null)
    const {SensorManager} = await current.load('sensors/index')
    const cfg = getConfig()
    cfg.master = true
    for (const c of Object.values(cfg.categories)) c.enabled = false
    Object.assign(cfg.categories.appWindow,{enabled:true,auth:'permanent'})
    const batch = []
    const manager = new SensorManager(rows=>batch.push(...rows),()=>{})
    manager.sync()
    const fg = children.at(-1)
    const send = (proc,title='test') => fg.stdout.write(JSON.stringify({proc,ts:Date.now(),title,idle:0})+'\n')
    send('Code')
    send('ShellHost.exe','private-1')
    send('ScreenSaverPlayer','private-2')
    send('Code')
    manager.setSessionState({locked:true})
    assert.equal(manager.states().appWindow,'blocked')
    assert.ok(fg.killed)
    assert.equal(manager.lastForeground,null)
    assert.deepEqual(batch.map(e=>e.app),['Code','系统界面','Code','系统界面'])
    assert.ok(batch[1].idle && batch[3].idle && !JSON.stringify(batch).includes('private-'))
    manager.setSessionState({sleeping:true})
    manager.setSessionState({sleeping:false})
    assert.equal(children.at(-1),fg)
    manager.setSessionState({locked:false})
    const resumed = children.at(-1)
    assert.notEqual(resumed,fg)
    manager.setSessionState({sleeping:true})
    manager.setSessionState({locked:false})
    assert.ok(resumed.killed)
    cfg.master=false
    manager.setSessionState({sleeping:false})
    assert.equal(manager.states().appWindow,'off')
    manager.stopAll()
    if (existsSync(join(root,'native/bin/energy.exe'))) {
      const builtin = new PowerSensor(s=>seen.push(s),()=>({intervalSec:5}))
      getConfig().exclusions.apps=['SkipThis']
      builtin.start()
      const worker=children.at(-1)
      assert.match(worker.file,/energy\.exe$/)
      const push=(ts,pct)=>worker.stdout.write(JSON.stringify({ts,meta:{sample_ms:2},
        power:{w:15,scope:'estimate',package_w:5},apps:[
          {pid:1,name:'Code.exe',instances:3,cpu_pct:pct,power_w:5,title:'not-retained'},
          {pid:2,name:'SkipThis.exe',cpu_pct:60}]} )+'\n')
      push(1000,40)
      push(31000,40)
      assert.equal(builtin.latest.warnings.length,0)
      push(61000,40)
      assert.equal(builtin.latest.warnings.length,1)
      assert.equal(builtin.latest.apps.length,1)
      assert.equal(builtin.latest.apps[0].title,undefined)
      assert.equal(builtin.latest.packageW,5)
      assert.equal(builtin.latest.source,'win32')
      push(66000,10)
      assert.equal(builtin.latest.warnings.length,0)
      builtin.stop()
      assert.ok(worker.killed && !builtin.latest)
    }
  } finally {
    mock.restoreAll()
    syncBuiltinESMExports()
  }
}

try {
  await checkSensor()
  current.initCrypto(scratch)
  store.openStore(scratch)
  const memo = {id:'4283c6cf-caab-4771-9f10-821734567890',title:'会议纪要',body:'备忘内容',pinned:false,archived:false}
  const writes = Array.from({length:60},(_,i)=>store.saveMemo({...memo,body:'第'+i+'次修改'}))
  const second = {...memo,id:'8283c6cf-caab-4771-9f10-821734567891',pinned:true,body:'第一行\n😀中文'}
  writes.push(store.saveMemo(second))
  assert.throws(()=>store.saveMemo({...memo,body:'x'.repeat(100001)}))
  store.closeStore()
  await Promise.all(writes)
  store.openStore(scratch)
  assert.deepEqual(store.listMemos().map(m=>m.body),[second.body,'第59次修改'])
  assert.equal(store.deleteMemo(memo.id),false)
  const verify = new DatabaseSync(store.getDbPath(),{readOnly:true})
  for(const {content_enc} of verify.prepare('SELECT content_enc FROM memos').all()){
    assert.match(content_enc,/^enc1:/)
    assert.ok(!content_enc.includes(memo.title))
  }
  verify.close()
  await store.saveMemo({...second,archived:true},true)
  assert.ok(store.listMemos().find(m=>m.id===second.id).archived)
  await store.saveMemo(second,true)
  assert.equal(store.deleteMemo(second.id),false)
  const archiveWrite=store.saveMemo({...second,archived:true})
  assert.equal(store.deleteMemo(second.id),true)
  await archiveWrite
  const events = fixture(12000)
  assert.throws(() => store.insertRawEvents([events[0], { ...events[1], app: null }]))
  assert.equal(store.countRawEvents(day), 0)
  store.insertRawEvents(events)
  const rows = store.getRawEventsRange(day, start, end)
  assert.equal(rows.length, events.length)
  const expected = computeHighlights(rows)
  assert.deepEqual(store.getDayHighlights(day), expected)
  assert.equal(store.getDayHighlights('2026-01-16').eventCount, 0)
  assert.deepEqual(store.getDayHighlights(day), expected)
  store.insertRawEvent({ ...events[0], ts: start + 1 })
  assert.equal(store.getDayHighlights(day).eventCount, events.length + 1)
  const db = new DatabaseSync(store.getDbPath())
  const seedPower = (a, b) => {
    const stmt = db.prepare('INSERT INTO energy_samples(day,ts,source,power_w,apps) VALUES(?,?,?,?,?)')
    db.exec('BEGIN')
    for (let i = a; i < b; i++) {
      const p = power(i)
      stmt.run(day, p.ts, p.source, p.powerW, JSON.stringify(p.apps))
    }
    db.exec('COMMIT')
  }
  seedPower(0, 12000)
  const totals = () => store.aggregateEnergy(day, 80, Infinity)
  assert.equal(totals().samples, 12000)
  store.insertEnergySample(power(12000))
  const incremental = totals()
  assert.equal(incremental.samples, 12001)
  assert.equal(store.aggregateEnergy(day, null, 0).pctOfBattery, null)
  store.closeStore()
  store.openStore(scratch)
  assert.deepEqual(totals(), incremental)
  store.insertEnergySample(power(32))
  store.insertEnergySample(power(14000))
  const reordered = totals()
  assert.equal(reordered.samples, 12003)
  store.closeStore()
  store.openStore(scratch)
  assert.deepEqual(totals(), reordered)

  if (baseline) {
    // The timing rules intentionally changed. Check unrelated fields against the old build.
    const stable = ({topApps,focusSegments,activeHistogram,switchCount,...rest})=>rest
    for (let i = 0; i < 200; i++) {
      const set = fixture(random(500))
      for (let j = 1; j < set.length; j++) {
        if (j % 8 === 0) set[j].ts = set[j-1].ts
        if (j % 11 === 0) set[j].app = set[j-1].app
      }
      assert.deepEqual(stable(computeHighlights(set)),stable(baseline.computeHighlights(set)))
    }
    assert.deepEqual(stable(baseline.computeHighlights(rows)),stable(expected))
    // Same module key and same encrypted rows for both algorithms.
    const allRows = () => store.getRawEventsRange(day, start, end)
    const before = () => baseline.computeHighlights(allRows())
    const after = () => store.getDayHighlights(day)
    assert.deepEqual(stable(after()), stable(before()))
    baseline.store.openStore(scratch)
    const priorEnergy = () => baseline.store.aggregateEnergy(day, 80, Infinity)
    assert.deepEqual(priorEnergy(), reordered)
    console.log('median ms, 7 runs after warmup', {
      algorithmBefore: time(() => baseline.computeHighlights(rows)),
      algorithmAfter: time(() => computeHighlights(rows)),
      highlightsBefore: time(before),
      highlightsAfterUncached: time(() => { store.getDayHighlights('2026-01-16'); after() }),
      highlightsAfterCached: time(after),
      energyBefore: time(priorEnergy),
      energyAfter: time(totals)
    })
    baseline.store.closeStore()
  }
  seedPower(14001, 24001)
  db.close()
  store.closeStore()
  store.openStore(scratch)
  assert.equal(totals().samples, 22003)
  // Repeated cutoffs, out-of-order inserts, gaps and archive replay must agree with a fresh scan.
  const activity = await current.load('activity')
  const reference = baseline ? await baseline.load('activity') : activity
  const checkUsage = t => {
    const samples = [...store.getUsageSamples(day,t)]
    assert.deepEqual(store.readUsage(day,t),samples.length ? reference.measureUsage(samples,t) : null)
  }
  for(const offset of [1,100,60000,3600000,3700000,300000,3600000,43200000])checkUsage(start+offset)
  store.insertRawEvent({...events[0],ts:start+12345,app:'LockApp.exe',idle:false})
  checkUsage(start+43200001)
  const at=start+43260000
  store.insertRawEvent({...events[0],ts:at,app:'Editor',idle:false})
  checkUsage(at);checkUsage(at+1);checkUsage(at+90001)
  store.insertRawEvent({...events[0],ts:at,app:'Other',idle:true})
  checkUsage(end)
  store.deleteDayData(day)
  assert.equal(store.readUsage(day,end),null)
  assert.equal(store.getDayHighlights(day).eventCount, 0)
  assert.equal(totals().samples, 0)
  const study = await current.load('studySegments')
  const session = Array.from({length: 55}, (_, i) => ({
    ts: start + i * 30000, source: 'app', action: 'focus', app: 'Code', summary: '习题', idle: i === 54
  }))
  store.insertRawEvents([...session,
    { ts: start + 4000, source: 'file', action: 'modify', app: 'Code', object: '笔记.md', summary: '线性代数' },
    { ts: start + 3600000, source: 'file', action: 'modify', app: 'Code', object: 'later.md', summary: '化学' }
  ])
  const segment = study.buildSegments(day, 1).segments[0]
  assert.equal(segment.minutes, 27)
  assert.equal(segment.subjectHint, 'linear_algebra')
  assert.ok(!segment.tags.includes('化学'))
  assert.equal(study.buildDaily(day).focusMinutes, 27)
  assert.equal(store.getDayHighlights(day).focusSegments[0].minutes, 27)
  assert.equal(store.summarizeDay(day),session.length+2)
  assert.equal(store.summarizeDay(day),0)
  store.insertRawEvents([session[0],{...session[0],summary:'补录'},{...session[0],ts:start+1,app:'LockApp'}])
  assert.equal(store.summarizeDay(day),2)
  assert.equal(store.summarizeDay(day),0)
  checkUsage(end)
  store.clearAllSummaries()
  assert.equal(store.getDayHighlights(day).eventCount, 0)
  store.insertRawEvent(events[0])
  store.insertEnergySample(power(0))
  assert.equal(totals().samples, 1)
  assert.equal(store.getDayHighlights(day).eventCount, 1)
  store.runDailyCleanup('2026-01-16')
  assert.deepEqual(store.listMemos().map(m=>m.body),['第59次修改'])
  console.log('PASS: encrypted memos, buffered writes, reopen, archive, restore, deletion guard and retention')
  const {scanMemos}=await current.load('memoAI')
  const {getConfig,todayStr}=await current.load('config')
  const config=getConfig()
  const oldConfig=structuredClone(config)
  const http=globalThis.fetch
  try{
    config.master=true
    config.ai={enabled:true,model:'test-local'}
    config.memoAutoBrowser=true
    config.categories.browser={enabled:true,auth:'permanent'}
    config.categories.clipboard={enabled:true,auth:'permanent'}
    config.exclusions.domains=['blocked.example']
    config.exclusions.clipboardKeywords=['跳过我']
    const ts=Date.now()
    const page={ts,source:'browser',app:'Edge',action:'visit',object:'example.org',
      summary:'可视化设计指南',meta:{url:'https://example.org/never-share'}}
    store.insertRawEvents([page,page,{...page,summary:'登录页面和验证码'},
      {...page,summary:'隐私资料样例',sensitive:true},{...page,summary:'不应发送的排除标题',object:'blocked.example'},
      {...page,summary:'不要发送的空闲标题',idle:true},
      {...page,source:'clipboard',action:'copy',summary:'跳过我这条记录'},
      {...page,source:'clipboard',action:'copy',summary:'周五提交小组报告'}])
    const prompts=[]
    globalThis.fetch=async(url,options)=>{
      assert.equal(url,'http://127.0.0.1:11434/api/chat')
      const input=JSON.parse(JSON.parse(options.body).messages[1].content)
      prompts.push(input)
      const items=[{id:1,title:'设计指南',category:'资料'},{id:1,title:'重复'}, {id:77,title:'虚构来源'}]
      return {ok:true,json:async()=>({message:{content:JSON.stringify({items})}})}
    }
    const count=store.listMemos().length
    assert.equal((await scanMemos('browser','')).items.length,1)
    assert.equal(store.listMemos().length,count)
    assert.deepEqual(prompts[0],[{id:1,text:page.summary}])
    assert.equal((await scanMemos('clipboard','')).items[0].body,'周五提交小组报告')
    assert.deepEqual(prompts[1],[{id:1,text:'周五提交小组报告'}])
    assert.equal((await scanMemos('clipboard','',true)).items.length,0)
    assert.equal((await scanMemos('text','验证码 123456\n\n手机号 13800000000')).items.length,0)
    config.pauseUntil=Date.now()+60000
    assert.equal((await scanMemos('browser','',true)).items.length,0)
    config.pauseUntil=0
    config.categories.clipboard.auth='none'
    assert.equal((await scanMemos('clipboard','')).items.length,0)
    assert.equal(prompts.length,2)
    const auto=await scanMemos('browser','',true)
    assert.equal(auto.items.length,1)
    const added=store.listMemos().find(m=>m.id===auto.items[0].id)
    assert.equal(added.capture.source,'browser')
    await store.saveMemo({...added,body:'记录已更新',archived:true},true)
    assert.equal((await scanMemos('browser','')).items.length,0)
    store.insertRawEvent({...page,summary:'第二份可视化参考资料'})
    globalThis.fetch=async()=>{throw Error('offline')}
    assert.equal((await scanMemos('browser','',true)).items.length,0)
    assert.equal((await scanMemos('browser','')).items[0].capture.ai,false)
    assert.equal(store.listMemos().length,count+1)
    store.deleteMemo(added.id)
    store.deleteDayData(todayStr())
    const capture=await current.load('capture')
    const memory=await current.load('memory')
    const f=memory.remember({type:'项目',title:'评审安排',body:'移动端交互验收安排在周三。'})
    assert.throws(()=>memory.remember({...f,body:'验证码 123456'}))
    const fromMemory=await memory.recall({query:'交互验收',period:7,kind:'fact',direct:true})
    assert.equal(fromMemory.hits[0].id,f.id)
    store.removeRecord('fact',f.id)
    assert.equal((await memory.recall({query:'交互验收',kind:'all',period:0,direct:true,
      previous:[{q:'交互验收',ids:['fact:'+f.id]}]})).hits.length,0)
    const before=new Set(store.listMemos().map(m=>m.id))
    config.memoAutoTasks=true
    config.ai.enabled=false
    config.fileShowNames=true
    for(const v of Object.values(config.categories))Object.assign(v,{enabled:true,auth:'permanent'})
    const data=[
      ['browser','visit','明天提交旅行申请'],['app','focus','Editor · 请确认交付范围'],
      ['file','create','新建 明天提交周报.docx'],['clipboard','copy','请核对部门预算'],
      ['system','error','需要修复磁盘异常'],['screen','ocr','记得准备设计评审']
    ].map(([source,action,summary])=>({...page,source,action,summary}))
    store.insertRawEvents([...data,...data,{...page,summary:'请准备合同正文',object:'blocked.example'},
      {...page,summary:'请提交个人信息',sensitive:true},{...page,summary:'请提交空闲正文',idle:true},
      {...page,summary:'请确认跳过我文字'},{...page,summary:'请准备已取消的会议'}])
    const saved=()=>store.listMemos().filter(m=>!before.has(m.id))
    capture.blockSession({locked:true});await capture.scanActivity()
    capture.blockSession({locked:false});config.pauseUntil=Date.now()+60000;await capture.scanActivity()
    assert.equal(saved().length,0)
    config.pauseUntil=0
    config.categories.clipboard.auth='none'
    await capture.scanActivity()
    assert.deepEqual(saved().map(m=>m.capture.source).sort(),['app','browser','file','screen','system'])
    config.categories.clipboard.auth='permanent'
    await capture.scanActivity()
    const lines=[{ts,text:'请回复供应商报价。这里是无关闲聊'},{ts:0,text:'明天提交旧资料'}]
    await capture.importChatTasks(lines);await capture.importChatTasks(lines)
    capture.invalidateCapture();await capture.scanActivity()
    assert.equal(saved().length,7)
    assert.equal(saved().find(m=>m.capture.source==='chat').body,'请回复供应商报价')
    assert.ok(saved().every(m=>m.capture.candidate&&!m.capture.ai))
    for(const m of saved()){await store.saveMemo({...m,archived:true},true);store.deleteMemo(m.id)}
    store.deleteDayData(todayStr())
    console.log('PASS: memory lookup and deletion, seven task sources, pause, lock, revocation, chat excerpts and deduplication')
    console.log('PASS: local memo AI, selected sources, masking, pause, deduplication, auto and offline fallback')
  }finally{
    globalThis.fetch=http
    Object.assign(config,oldConfig)
    config.memoAutoBrowser=oldConfig.memoAutoBrowser
  }
  assert.equal(totals().samples, 0)
  assert.equal(store.getDayHighlights(day).eventCount, 0)
  const { usageReport, measureUsage, comparisonLines } = await current.load('usage')
  const now = new Date('2027-01-01T10:30:00')
  const addSession = (date, at, length) => {
    const t = new Date(date+'T'+at+':00').getTime()
    store.insertRawEvents(Array.from({length:length+1}, (_, i) => ({
      ts:t+i*60000, source:'app', action:'focus', app:'Code', summary:'test', idle:i===length
    })))
  }
  addSession('2026-12-24','09:00',35)
  addSession('2026-12-25','10:00',15)
  addSession('2026-12-25','12:00',55)
  addSession('2026-12-28','08:00',70)
  addSession('2026-12-31','09:00',25)
  addSession('2026-12-31','11:00',45)
  addSession('2027-01-01','09:59',60)
  const w = usageReport('2027-01-01','week',now)
  assert.equal(w.start,'2026-12-28')
  assert.equal(w.end,'2027-01-03')
  assert.equal(w.until,'2027-01-01')
  assert.equal(w.total.active,171)
  assert.equal(w.recorded,3)
  assert.equal(w.paired.count,2)
  assert.equal(w.paired.current.active,101)
  assert.equal(w.paired.prior.active,50)
  assert.equal(w.slots[5].prior,null)
  const todayUsage = () => usageReport('2027-01-01','day',now)
  const d = todayUsage()
  assert.equal(d.slots[0].current.hours[9],1)
  assert.equal(d.slots[0].current.hours[10],30)
  assert.equal(d.total.focus,31)
  assert.equal(d.paired.prior.active,25)
  assert.throws(()=>usageReport('2027-02-30','week',now))
  assert.throws(()=>usageReport('2027-01-02','day',now))
  assert.throws(()=>usageReport('2026-02-30','week',now))
  const interrupted = measureUsage([0,1,2,3,4,60].map(m=>({ts:start+m*60000,app:m===2?'B':'A',idle:Number(m===3)})),start+61*60000)
  assert.equal(interrupted.switches,1)
  assert.equal(interrupted.focus,0)
  assert.equal(interrupted.active,5)
  assert.equal(usageReport('2026-12-01','week',now).paired,null)
  addSession('2026-12-29','09:00',0)
  addSession('2026-12-30','09:00',35)
  const zero = usageReport('2026-12-30','day',now)
  assert.ok(comparisonLines(zero).some(s=>s.includes('多 35 分钟') && !s.includes('%')))
  for (const date of store.pendingRawDays('2027-01-01')) store.summarizeDay(date)
  store.runDailyCleanup('2027-01-01',5000)
  assert.deepEqual(todayUsage(),d)
  assert.equal(usageReport('2026-12-31','day',now).total.active,70)
  store.clearAllSummaries()
  assert.equal(todayUsage().recorded,0)
  const {isSystemApp} = await current.load('activity')
  for (const name of ['C:\\Windows\\ShellHOST.EXE','explorer.exe','ScreenSaverPlayer','LogonUI','LockApp','abc.scr','系统界面','dwm','svchost'])
    assert.ok(isSystemApp(name))
  for (const name of ['powershell','Code','Chrome','ShellHostEditor']) assert.ok(!isSystemApp(name))
  const timeline = Array.from({length:40},(_,i)=>({ts:start+i*60000,app:i<15?'Code':i===15?'LockApp':i<25?'ScreenSaverPlayer':'Edge'}))
  const blocked = measureUsage(timeline,start+40*60000)
  assert.deepEqual([blocked.active,blocked.focus,blocked.switches],[30,0,0])
  assert.deepEqual(blocked.apps.map(a=>a.app),['Code','Edge'])
  const old = {day:'2026-11-18',createdAt:start,oneLiner:'',md:'original',sections:[
    {key:'usage',items:[{label:'高频应用：ShellHost',value:'3小时1分'},{label:'高频应用：Code',value:'1小时6分'},
      {label:'高频应用：Edge',value:'12分钟'},{label:'应用切换',value:'999 次'}]},
    {key:'top',items:[{label:'时长榜首：Code',value:'1小时6分'},{label:'深度专注：Code',value:'30 分钟'},
      {label:'深度专注：LockApp',value:'40 分钟'}]}]}
  store.saveReport(old)
  store.saveProfile({updatedAt:start,days:[{date:old.day,activeMinutes:300,taskDone:1,taskTotal:2,
    topApps:[{app:'ShellHost',minutes:200},{app:'Code',minutes:66}]}]})
  store.saveReport({...old,day:'2026-11-11'})
  const history = usageReport(old.day,'week',now)
  assert.equal(history.recorded,1)
  assert.equal(history.paired.count,1)
  assert.deepEqual([history.total.active,history.total.focus,history.total.legacy],[78,30,true])
  assert.deepEqual(history.tasks,{done:1,total:2})
  assert.ok(!comparisonLines(history).some(s=>s.includes('应用切换')))
  assert.deepEqual(store.getReport(old.day),old)
  assert.equal(usageReport('2026-11-19','day',new Date('2026-11-19T10:00:00')).slots[0].prior,null)
  store.saveReport({...old,day:'2026-11-19',usageSnapshot:{version:1,day:blocked,tasks:{done:2,total:3}}})
  const saved = usageReport('2026-11-19','day',now)
  assert.equal(saved.total.active,30)
  assert.equal(saved.tasks.done,2)
  assert.equal(saved.paired,null)
  assert.equal(saved.archiveDates[0],'2026-11-19')
  const chapter=(wh,peak)=>({key:'energy',items:[{label:'今日累计耗电',value:wh+' Wh'},
    {label:'平均 / 峰值功率',value:'8.0 / '+peak+' W'}]})
  store.saveReport({...old,day:'2026-11-20',sections:[chapter(10.4,20)]})
  store.saveReport({...old,day:'2026-11-21',sections:[chapter(0,0)]})
  assert.deepEqual(usageReport(old.day,'week',now).energy,{days:1,wh:10.4,peakW:20})
  const {EnergyAccumulator}=await current.load('energy')
  const missing=new EnergyAccumulator('2026-11-21')
  for(const [ts,w] of [[0,60],[30000,null],[60000,60],[160000,60]]) missing.add(ts,w,[])
  assert.equal(missing.snapshot(null,Infinity).whTotal,0)
  const agenda=await import(pathToFileURL(join(root,'shared/agenda.ts')))
  const baseTime=new Date('2026-12-31T23:45:00')
  const parse=s=>agenda.parseWhen(s,baseTime)
  const review=parse('明天下午三点开设计评审会，提前半小时提醒我')
  assert.deepEqual([review.title,review.day,review.hm,review.lead],['开设计评审会','2027-01-01','15:00',30])
  assert.equal(parse('下周一上午十点半提交材料').day,'2027-01-04')
  assert.equal(parse('下周一上午十点半提交材料').hm,'10:30')
  assert.equal(parse('半小时后叫我').hm,'00:15')
  assert.equal(parse('半小时后叫我').day,'2027-01-01')
  assert.ok(agenda.validate(parse('今天下午两点准备报告'),baseTime))
  const example={day:'2027-01-01',remindAt:'09:00',status:'open',source:'manual',estMinutes:30,title:'已有会议'}
  const draftPlan=agenda.arrangeDay([example,{...example,id:2,title:'准备资料',remindAt:null}],example.day,baseTime)
  assert.equal(draftPlan.drafts[0].hm,'09:35')
  assert.equal(draftPlan.drafts[0].id,2)
  const brief=await import(pathToFileURL(join(root,'shared/brief.ts')))
  const week=brief.repeating(review,'workday',3)
  assert.deepEqual(week.map(d=>d.day),['2027-01-01','2027-01-04','2027-01-05'])
  assert.equal(brief.repeating(review,'weekly',4).at(-1).day,'2027-01-22')
  assert.equal(brief.repeating(review,'daily',13).length,0)
  assert.equal(brief.repeating({...review,id:7},'daily',2).length,0)
  const pendingDraft=brief.candidateDraft({id:'sample',title:'中文',body:'明天下午三点交报告',capture:{ts:+baseTime}},new Date('2027-01-05T10:00:00'))
  assert.equal(pendingDraft.day,'2027-01-01')
  const loose={...review,hm:'',lead:0}
  assert.deepEqual(brief.fillGaps([loose,{...loose,minutes:150},review],[{...example,id:1}],baseTime).map(d=>d.hm),['09:35','','15:00'])
  assert.equal(brief.fillGaps([loose],[{...example,id:1,estMinutes:170}],baseTime)[0].hm,'13:00')
  const afterMidnight=new Date('2027-01-01T00:05:00')
  const crossing={...example,id:7,day:'2026-12-31',remindAt:'23:55'}
  const during=brief.dailyBoard([crossing,{...example,id:8,remindAt:'00:15'}],afterMidnight)
  assert.ok(during.active&&during.next.id===7&&during.conflicts.size===2&&!during.late.length)
  const sampleDay={date:'2027-01-01',current:{apps:[],active:70,focus:15}}
  const report=brief.summarize([{...crossing,status:'done',doneAt:+afterMidnight}],[{slots:[sampleDay,sampleDay]}],afterMidnight,7)
  assert.ok(report.body.includes('1 小时 10 分')&&report.body.includes('1/7 天')&&report.body.includes('01-01  已有会议'))
  console.log('PASS: recurrence, dated candidates, free slots, overnight conflicts, actual completion dates and weekly coverage')
  const slot={day:'2099-05-03',hm:'00:10',lead:30,minutes:30,title:'甲会'}
  assert.throws(()=>store.scheduleTasks([slot,slot]))
  assert.equal(store.listTasks(slot.day).length,0)
  const ids=store.scheduleTasks([slot,{...slot,title:'乙会'}])
  const pending=stamp=>store.pendingAlerts(new Date(stamp)).filter(t=>ids.includes(t.id))
  assert.equal(pending('2099-05-02T23:39:59').length,0)
  assert.equal(pending('2099-05-02T23:40:00').length,2)
  assert.equal(pending('2099-05-03T09:40:00').length,2)
  assert.equal(pending('2099-05-03T23:41:00').length,2)
  assert.equal(pending('2099-05-09T23:39:59').length,2)
  assert.equal(pending('2099-05-09T23:40:00').length,0)
  const alarms=await import(pathToFileURL(join(root,'shared/recurrence.ts')))
  const first=(rule,from,hm='09:00')=>alarms.firstOccurrence(rule,hm,new Date(from))
  assert.equal(first({kind:'weekly',days:[2],anchor:'2030-01-08'},'2029-12-31T12:00:00'),+new Date('2030-01-08T09:00:00'))
  assert.equal(first({kind:'weekdays',anchor:'2030-02-30'},'2029-12-31T12:00:00'),null)
  assert.equal(first({kind:'none',date:'2030-01-03'},'2030-01-03T08:59:59'),+new Date('2030-01-03T09:00:00'))
  assert.equal(first({kind:'none',date:'2030-01-03'},'2030-01-03T09:00:00'),null)
  assert.equal(first({kind:'daily',interval:3,anchor:'2030-01-03'},'2030-01-04T09:00:00'),+new Date('2030-01-06T09:00:00'))
  for(const [year,month,date,expected] of [[2028,2,29,29],[2027,2,29,28],[2030,3,31,31],[2030,6,30,30]]){
    assert.equal(first({kind:'yearly',month,day:date},year+'-01-01T00:00:00'),+new Date(year,month-1,expected,9))
  }
  assert.equal(agenda.parseWhen('一个月后下午三点复查',new Date('2028-01-31T08:00:00')).day,'2028-02-29')
  assert.equal(agenda.parseWhen('两周后准备考试',baseTime).day,'2027-01-14')
  const once={hm:'10:00',repeat:{kind:'none',date:'2099-11-10'},nextAt:+new Date('2099-11-10T10:00:00')}
  const am={...memo,id:'aaaa0000-0011-4400-bb00-001122334455',title:'明天提交报告',archived:false}
  await store.saveMemo(am,true)
  store.setMemoAlarm(am.id,once)
  assert.equal(store.dueMemoAlarms(once.nextAt-1).length,0)
  assert.equal(store.dueMemoAlarms(once.nextAt)[0].id,am.id)
  store.updateMemoReminder(am.id,null)
  await store.saveMemo({...am,reminder:once,body:'编辑更新'},true)
  assert.equal(store.dueMemoAlarms(once.nextAt).length,0)
  store.insertReminder({kind:'memo',id:'demo-alarm',ts:Date.now(),memoId:am.id,title:'提醒测试标题',body:'提醒测试正文'})
  assert.equal(store.listReminders().find(v=>v.id==='demo-alarm').title,'提醒测试标题')
  assert.ok(store.snoozeMemoAlarm('demo-alarm',15))
  assert.equal(store.snoozeMemoAlarm('demo-alarm',15),false)
  assert.equal(store.dueMemoAlarms(Date.now()+16*60000)[0].body,'编辑更新')
  store.setMemoAlarm(am.id,null)
  const notify=await current.load('notifications')
  assert.equal(notify.filteredNotice('测试','验证码','456123'),true)
  assert.equal(notify.filteredNotice('测试','登录码','Your verification code is 555555'),true)
  assert.equal(notify.filteredNotice('测试','项目评审','请准备下周材料'),false)
  const savedCfg=structuredClone(getConfig())
  getConfig().weather={enabled:true,city:'测试地点',lat:30,lon:120}
  const weather=await current.load('weather')
  const savedFetch=globalThis.fetch
  try{
    let hits=0
    globalThis.fetch=async()=>{hits++;return {ok:true,json:async()=>({current:{temperature_2m:18,apparent_temperature:16,relative_humidity_2m:50,weather_code:1,wind_speed_10m:8},daily:{time:['2026-12-26'],weather_code:[1],temperature_2m_max:[21],temperature_2m_min:[12],precipitation_probability_max:[30]}})}}
    const [w]=await Promise.all([weather.weatherNow(),weather.weatherNow()])
    assert.ok(w.ok&&w.current.temp===18)
    assert.equal(hits,1)
    globalThis.fetch=async()=>{throw Error('offline')}
    assert.ok((await weather.weatherNow(true)).stale)
    getConfig().weather.enabled=false
    assert.ok(!(await weather.weatherNow()).ok)
  }finally{globalThis.fetch=savedFetch;Object.assign(getConfig(),savedCfg)}
  console.log('PASS: calendar dates, one-shot alarms, snooze, editing after delivery, notification filters, forecast coalescing and offline cache')
  getConfig().pet={enabled:false}
  const {reminders}=await current.load('reminders')
  for(const t of pending('2099-05-02T23:40:00')){
    assert.equal(reminders.push({taskId:t.id,kind:'task',title:'任务到点',body:t.title}),true)
    store.markTaskNotified(t.id,t.day)
  }
  store.closeStore()
  store.openStore(scratch)
  assert.equal(pending('2099-05-03T00:10:00').length,0)
  assert.deepEqual(store.listReminders().filter(t=>ids.includes(t.taskId)).map(t=>t.body).sort(),['甲会','乙会'].sort())
  assert.ok(store.snoozeTask(ids[0]))
  assert.ok(!store.pendingAlerts().some(t=>t.id===ids[0]))
  assert.ok(store.pendingAlerts(new Date(Date.now()+16*60000)).some(t=>t.id===ids[0]))
  store.setTaskStatus(ids[0],'done')
  assert.ok(!store.pendingAlerts(new Date(Date.now()+16*60000)).some(t=>t.id===ids[0]))
  store.scheduleTasks([{...slot,id:ids[1],hm:'11:00',title:'乙会'}])
  assert.equal(store.listReminders().filter(t=>ids.includes(t.taskId)).length,0)
  assert.equal(pending('2099-05-03T10:30:00').length,1)
  console.log('PASS: assistant date parsing, planning, schedule rollback, early alerts, midnight, catch-up, independent reminders, reopen, snooze, completion, reschedule')
  console.log('PASS: native energy lifecycle, privacy exclusion, sustained load, missing readings and historical weekly energy')
  console.log('PASS: system windows, lock/suspend overlap, unlock respecting settings, archive recovery, duplicate sources and snapshot replay')
  console.log('PASS: sensor lifecycle, exclusion, masking, transaction rollback, highlights, energy, reopen, deletion, cleanup, calendar weeks, matched cutoffs, missing dates, zero baseline, idle, hourly bins and summary replay')
} finally {
  store.closeStore()
  baseline?.store.closeStore()
  rmSync(scratch, { recursive: true, force: true })
}
