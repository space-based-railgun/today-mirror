// Synthetic frames only. Exercise the built worker with all other sensors off.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {randomBytes}=require('node:crypto')
const {mkdtempSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {createInterface}=require('node:readline')
const {DatabaseSync}=require('node:sqlite')

const dir=mkdtempSync(join(tmpdir(),'mirror-frames-'))
const categories=Object.fromEntries(['appWindow','files','browser','syslog','clipboard','ocr','chat']
  .map(name=>[name,{enabled:name==='appWindow',auth:'permanent'}]))
const config={categories,wizardDone:true,master:true,orb:false,quickKey:false,autoCheckUpdates:false,
  bridge:{enabled:false},energy:{enabled:false},ai:{enabled:false},notifyWatch:false}
writeFileSync(join(dir,'config.json'),JSON.stringify(config))
const markers=['report','cleanup','hotspot','plan','catchup','weekly','briefing','backup','tomorrow']
writeFileSync(join(dir,'schedule-day.json'),JSON.stringify(Object.fromEntries(
  markers.map(k=>[k+'Day',new Date().toLocaleDateString('sv-SE')]))))
const p=spawn(process.execPath,[join(__dirname,'../out/main/background.cjs')],{stdio:['pipe','pipe','inherit'],timeout:15000,windowsHide:true})
const send=s=>p.stdin.write(s+'\n')
const frame=proc=>send('FRAME '+JSON.stringify({ts:Date.now(),title:'fixture title',proc,idle:0}))
const changes=[]
p.stdin.write(randomBytes(32))
send(JSON.stringify({dir,root:dir,orb:{x:1,y:2,size:58,hideUntil:0},auto:false}))
createInterface({input:p.stdout}).on('line',s=>{
  if(s==='LOADED')send('GO 0')
  if(s.startsWith('FG '))changes.push(s)
  if(s==='READY'){
    frame('editor')
    send('LOCK')
    frame('ignored1')
    send('SUSPEND')
    send('UNLOCK')
    frame('ignored2')
    send('RESUME 0')
    frame('reader')
    send('PAUSE 15')
    frame('ignored3')
    send('PAUSE 0')
    frame('explorer.exe')
    frame('writer')
    send('QUIT')
  }
})
p.once('close',code=>{
  assert.equal(code,0)
  assert.deepEqual(changes,['FG ON','FG OFF','FG ON','FG OFF','FG ON','FG OFF'])
  const db=new DatabaseSync(join(dir,'today-mirror.db'),{readOnly:true})
  const rows=db.prepare("SELECT app, title_enc FROM events_raw WHERE source='app' AND idle=0 ORDER BY id").all()
  db.close()
  assert.deepEqual(rows.map(r=>r.app),['editor','reader','writer'])
  assert(rows.every(r=>r.title_enc.startsWith('enc1:')&&!r.title_enc.includes('fixture title')))
  console.log('PASS: foreground routing, session overlap, pause, system exclusion, encrypted batch flush')
})
