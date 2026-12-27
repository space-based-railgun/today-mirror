const fs=require('node:fs'),path=require('node:path')
const {app,BrowserWindow}=require('electron')
const dir=path.join(__dirname,'../build')
const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'today-icon-'))
app.setPath('userData',profile)
app.setPath('sessionData',profile)
app.commandLine.appendSwitch('disable-background-networking')
const svg=fs.readFileSync(path.join(dir,'mirror.svg'),'utf8')
function ico(images){
  const header=Buffer.alloc(6+16*images.length)
  header.writeUInt16LE(1,2)
  header.writeUInt16LE(images.length,4)
  let offset=header.length
  images.forEach(({size,png},i)=>{
    const n=6+16*i
    header[n]=header[n+1]=size%256
    header.writeUInt16LE(1,n+4)
    header.writeUInt16LE(32,n+6)
    header.writeUInt32LE(png.length,n+8)
    header.writeUInt32LE(offset,n+12)
    offset+=png.length
  })
  return Buffer.concat([header,...images.map(i=>i.png)])
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}})
  await win.loadURL('about:blank')
  async function render(size,color){
    const badge=color?'<circle cx="200" cy="200" r="47" stroke="#0d1b31" stroke-width="14" fill="'+color+'"/>':''
    const uri='data:image/svg+xml;base64,'+Buffer.from(svg.replace('</svg>',badge+'</svg>')).toString('base64')
    const code='(async()=>{const i=new Image();i.src='+JSON.stringify(uri)+';await i.decode();const c=document.createElement("canvas");c.width=c.height='+size+';const ctx=c.getContext("2d");ctx.imageSmoothingQuality="high";ctx.drawImage(i,0,0,c.width,c.height);return c.toDataURL()})()'
    const data=await win.webContents.executeJavaScript(code)
    return {size,png:Buffer.from(data.split(',')[1],'base64')}
  }
  const sizes=[16,20,24,32,40,48,64,96,128,256]
  const base=await Promise.all(sizes.map(n=>render(n)))
  fs.writeFileSync(path.join(dir,'icon.ico'),ico(base))
  fs.writeFileSync(path.join(dir,'mirror.png'),base.at(-1).png)
  for (const [state,color] of Object.entries({on:'#38efa9',paused:'#ffc552',off:'#ff6a73'})){
    const tray=await Promise.all([16,20,24,32,48].map(n=>render(n,color)))
    fs.writeFileSync(path.join(dir,'tray-'+state+'.png'),tray.at(-1).png)
    if(state==='on')fs.writeFileSync(path.join(dir,'icon-green.ico'),ico(tray))
  }
  win.destroy()
  app.quit()
}).catch(e=>{console.error(e);app.exit(1)})
