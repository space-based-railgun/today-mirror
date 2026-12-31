const { spawnSync, execFileSync } = require('node:child_process')
const { mkdirSync, renameSync, rmSync } = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
const dir = path.join(root, 'native', 'bin')
const target = path.join(dir, 'foreground.exe')
const temp = path.join(dir, 'foreground-' + process.pid + '.exe')
mkdirSync(dir, { recursive: true })
try {
  const result = spawnSync(process.env.CXX || 'g++', [
    '-std=c++17', '-O2', '-Wall', '-Wextra', '-static', '-s',
    'native/foreground.cpp', '-o', temp, '-luser32'
  ], { cwd: root, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'C++ compilation failed')
  const frame = JSON.parse(execFileSync(temp, ['--self-test'], {
    windowsHide: true, encoding: 'utf8', timeout: 5000
  }))
  assert.equal(frame.title, '今日镜 "\\\r\n\t😀')
  assert.equal(frame.proc, path.parse(temp).name)
  assert.equal(frame.idle, 300)
  assert.equal(frame.full, false)
  assert.ok(frame.pid > 0 && Math.abs(frame.ts - Date.now()) < 10000)
  renameSync(temp, target)
  console.log('Win32 foreground helper built and tested:', target)
} finally {
  rmSync(temp, { force: true })
}

const apps = path.join(dir, 'applications-' + process.pid + '.exe')
try {
  execFileSync(process.env.CXX || 'g++', [
    '-std=c++17', '-O2', '-Wall', '-Wextra', '-static', '-s',
    'native/applications.cpp', '-o', apps, '-lshell32', '-lole32', '-luuid'
  ], { cwd: root, stdio: 'inherit', windowsHide: true })
  renameSync(apps, path.join(dir, 'applications.exe'))
} finally {
  rmSync(apps, {force:true})
}
require('./build-resident.cjs')
require('./build-files.cjs')
