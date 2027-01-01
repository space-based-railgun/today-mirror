const {execFileSync}=require('node:child_process')
const {copyFileSync,mkdirSync}=require('node:fs')
const root=require('node:path').resolve(__dirname,'..')
const options={cwd:root,windowsHide:true,stdio:'inherit'}
const manifest=['--locked','--manifest-path','native/service/Cargo.toml']
execFileSync('cargo',['test',...manifest],options)
execFileSync('cargo',['build','--release',...manifest],options)
mkdirSync(root+'/native/bin',{recursive:true})
copyFileSync(root+'/native/service/target/release/mirror-service.exe',root+'/native/bin/mirror-service.exe')
