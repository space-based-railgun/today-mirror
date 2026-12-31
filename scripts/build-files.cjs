const {execFileSync,spawn}=require('node:child_process')
const {mkdirSync,renameSync,rmSync,mkdtempSync,writeFileSync,appendFileSync}=require('node:fs')
const path=require('node:path')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..'),dir=path.join(root,'native','bin')
mkdirSync(dir,{recursive:true})
const temp=path.join(dir,'files-'+process.pid+'.exe')
async function build(){
  const test=mkdtempSync(path.join(dir,'test-files-'))
  let child
  try {
    execFileSync(process.env.CXX||'g++',['-std=c++17','-O2','-Wall','-Wextra','-static','-s','-municode',
      'native/files.cpp','-o',temp],{cwd:root,stdio:'inherit',windowsHide:true})
    const dirs=['Desktop','Documents','Downloads'].map(n=>path.join(test,n))
    for(const d of dirs)mkdirSync(d)
    const nested=path.join(dirs[0],'a','b','c','d','e')
    mkdirSync(nested,{recursive:true})
    writeFileSync(path.join(dirs[0],'existing.txt'),'sample')
    child=spawn(temp,[String(process.pid),...dirs],{stdio:['ignore','pipe','inherit'],windowsHide:true})
    const lines=createInterface({input:child.stdout})
    const next=async()=> (await once(lines,'line',{signal:AbortSignal.timeout(5000)}))[0]
    assert.equal(await next(),'READY')
    const file=path.join(dirs[2],'测试 1.txt')
    writeFileSync(path.join(nested,'too-deep.txt'),'ignored')
    writeFileSync(file,'a');appendFileSync(file,'b')
    assert.equal(await next(),'2\tA\t测试 1.txt')
    appendFileSync(file,'c')
    assert.equal(await next(),'2\tM\t测试 1.txt')
    const closed=once(child,'exit')
    child.kill();await closed;child=null
    renameSync(temp,path.join(dir,'files.exe'))
    console.log('PASS native files: initial silence, nesting, Unicode, creation, coalescing, modification')
  }finally{
    if(child&&child.exitCode===null){const closed=once(child,'exit');child.kill();await closed}
    rmSync(temp,{force:true})
    rmSync(test,{recursive:true,force:true})
  }
}
build().catch(e=>{console.error(e);process.exitCode=1})
