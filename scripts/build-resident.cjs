const {execFileSync}=require('node:child_process')
const {mkdirSync,renameSync,rmSync}=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..'),dir=path.join(root,'native','bin')
mkdirSync(dir,{recursive:true})
const temp=path.join(dir,'resident-'+process.pid+'.exe')
try {
  execFileSync(process.env.CXX||'g++',['-std=c++17','-O2','-Wall','-Wextra','-static','-s',
    'native/resident.cpp','-o',temp,'-lgdi32','-luser32'],{cwd:root,stdio:'inherit',windowsHide:true})
  assert.equal(execFileSync(temp,['--self-test'],{encoding:'utf8',windowsHide:true,timeout:6000}).trim(),'PASS')
  renameSync(temp,path.join(dir,'resident.exe'))
  console.log('PASS native resident: DPI, work area, hidden layered icon')
} finally {rmSync(temp,{force:true})}
