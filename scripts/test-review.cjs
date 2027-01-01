// Run with electron scripts/test-review.cjs against an isolated profile.
const {app,dialog,Notification}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const scratch=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mirror-review-'))
const root=path.resolve(__dirname,'..')
for(const key of ['userData','sessionData','downloads','documents','desktop'])app.setPath(key,scratch)
app.setAppPath(root)
global.fetch=async()=>{throw Error('offline')}
Notification.isSupported=()=>false
fs.writeFileSync(path.join(scratch,'config.json'),JSON.stringify({
  wizardDone:true,master:false,energy:{enabled:false},quickKey:false,orb:false,autoCheckUpdates:false,
  ai:{enabled:true},theme:'dark',pet:{enabled:false},bridge:{enabled:false}
}))
function fail(e){fs.writeFileSync(path.join(scratch,'failure.txt'),String(e.stack||e));console.error(e);app.exit(1)}
dialog.showErrorBox=(_,detail)=>fail(detail)
setTimeout(()=>fail('timeout'),35000)
const wait=ms=>new Promise(r=>setTimeout(r,ms))
app.once('browser-window-created',(_e,win)=>{
  win.show=()=>{}
  const wc=win.webContents
  wc.setBackgroundThrottling(false)
  wc.once('did-finish-load',async()=>{
    try{
      const run=code=>wc.executeJavaScript(code)
      const click=async s=>{await run('document.querySelector('+JSON.stringify(s)+').click()');await wait(160)}
      const until=async code=>{for(let i=0;i<60;i++){if(await run(code))return;await wait(100)}throw Error(code)}
      await until("!!document.querySelector('.start-review')")
      assert.equal((await run('today.getState()')).dataDir,scratch)
      // First paint from home. Do not visit MemoPage before this check.
      await click('.start-review')
      await until("!!document.querySelector('.review-note textarea')")
      for(const [theme,w,h] of [['dark',1120,720],['light',1360,960]]){
        win.setContentSize(w,h)
        await run("document.body.classList.toggle('light',"+(theme==='light')+")")
        await wait(420)
        const info=await run(String.raw`(()=>{
          const d=document.querySelector('.review-note'),r=d.getBoundingClientRect()
          const t=d.querySelector('textarea'),b=d.querySelector('.save-review')
          return [getComputedStyle(d).display,Math.round(r.left+r.width/2-innerWidth/2),t.clientWidth/r.width,b.getBoundingClientRect().bottom<innerHeight,d.scrollWidth<=d.clientWidth+1,getComputedStyle(t).color,getComputedStyle(t).backgroundColor]
        })()`)
        console.log(scratch,theme,info)
        assert(info[0]==='flex'&&Math.abs(info[1])<=1&&info[2]>.86&&info[3]&&info[4]&&info[5]!==info[6])
        await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
        await wait(480)
        const image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
        fs.writeFileSync(path.join(scratch,theme+'.png'),image.resize({width:840}).toPNG())
      }
      await click('.review-note .daytabs button:nth-child(2)')
      assert(await run("document.querySelector('.review-note input').value.includes('七天回顾')"))
      await run("(()=>{const el=document.querySelector('.review-note textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'复盘测试内容');el.dispatchEvent(new Event('input',{bubbles:true}))})()")
      await click('.review-note header button')
      await until("document.querySelector('.review-note footer').innerText.includes('继续编辑')")
      await click('.review-note footer button')
      await click('.save-review')
      await until("document.querySelector('.memo-paper textarea')?.value==='复盘测试内容'")
      console.log('PASS: cold review, both themes, unsaved guard, save and reopen')
      app.quit()
    }catch(e){fail(e)}
  })
})
require(path.join(root,'out/main/index.js'))
