const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const meta = require('../package.json')
const runtime = path.dirname(require('electron'))
const name = 'TodayMirror-' + meta.version + '-win-x64'
const dist = path.join(root, 'dist')
const zip = path.join(dist, name + '.zip')
assert.equal(process.platform, 'win32')
assert.equal(process.arch, 'x64')
assert.match(meta.version, /^\d+\.\d+\.\d+$/)
assert.ok(fs.readFileSync(path.join(root, 'shared/types.ts'), 'utf8')
  .includes("APP_VERSION = '" + meta.version + "'"), 'APP_VERSION must match package.json')
fs.mkdirSync(dist, { recursive: true })
const stage = fs.mkdtempSync(path.join(dist, '.stage-'))
const bundle = path.join(stage, name)
const app = path.join(bundle, 'resources', 'app')
function include(base, target, file, dest = file) {
  const src = path.join(base, file)
  assert.ok(fs.lstatSync(src).isFile(), 'Expected regular file ' + src)
  const to = path.join(target, dest)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(src, to, fs.constants.COPYFILE_EXCL)
}
try {
  // Whitelist runtime and application files. Never copy the project or a user profile.
  for (const f of fs.readdirSync(runtime)) {
    if (/^([\w.-]+\.(dll|pak|bin)|icudtl\.dat|vk_swiftshader_icd\.json|LICENSE|LICENSES\.chromium\.html|version)$/.test(f)) {
      include(runtime, bundle, f)
    }
  }
  include(runtime, bundle, 'electron.exe', '今日镜.exe')
  // Replace the application icon only on our distribution copy.
  const stamp=path.join(stage,'stamp-icon.exe')
  execFileSync(process.env.CXX || 'g++',['-std=c++17','-O2','-static','-s','-municode',
    path.join(root,'scripts/stamp-icon.cpp'),'-o',stamp],{windowsHide:true})
  execFileSync(stamp,[path.join(bundle,'今日镜.exe'),path.join(root,'build/icon.ico')],{windowsHide:true})
  fs.unlinkSync(stamp)
  for (const lang of ['en-US', 'zh-CN', 'zh-TW']) include(runtime, bundle, 'locales/' + lang + '.pak')
  for (const file of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html',
    'out/main/background.cjs', 'native/bin/mirror-service.exe',
    'native/bin/files.exe','native/bin/resident.exe', 'native/bin/hub.exe', 'native/bin/applications.exe', 'native/bin/foreground.exe', 'native/bin/energy.exe', 'build/icon.ico', 'build/icon-green.ico',
    'build/mirror.png','build/tray-on.png','build/tray-paused.png','build/tray-off.png']) {
    include(root, app, file)
  }
  const assets = 'out/renderer/assets/'
  for (const f of fs.readdirSync(path.join(root, assets))) {
    assert.match(f, /^[\w.-]+\.(js|css|svg|png|woff2)$/)
    include(root, app, assets + f)
  }
  const { name: id, productName, version, main, license } = meta
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: id, productName, version, main, license }, null, 2))
  for (const dep of ['react', 'react-dom', 'scheduler', 'chokidar', 'readdirp']) {
    include(root, bundle, 'node_modules/' + dep + '/LICENSE', 'licenses/' + dep + '.txt')
  }
  fs.writeFileSync(path.join(bundle, '使用说明.txt'), '\ufeff' + [
    '今日镜 ' + version + '  ·  Windows 64 位', '',
    '完整解压后运行「今日镜.exe」。请保留同目录的运行库和 resources 文件夹。',
    '升级前请从托盘退出旧版。程序沿用当前用户的今日镜数据目录，解压目录仅保存程序。',
    '在采集管理中选择需要的来源。天气需访问 Open-Meteo，通知摘要需获得本机授权。',
    '本机 AI 增强需另行安装 Ollama 和模型，普通任务与提醒可离线使用。',
    '关闭主窗口后程序驻留托盘。要完全退出，请使用托盘菜单。', '',
    '源码及更新  https://github.com/space-based-railgun/today-mirror'
  ].join('\r\n'))
  const temp = path.join(dist, path.basename(stage) + '.zip')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    '[IO.Compression.ZipFile]::CreateFromDirectory($env:TM_IN,$env:TM_OUT,[IO.Compression.CompressionLevel]::Optimal,$false,[Text.Encoding]::UTF8)'],
    { windowsHide: true, env: { ...process.env, TM_IN: stage, TM_OUT: temp } })
  fs.renameSync(temp, zip)
  const sum = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
  fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), sum + '  ' + path.basename(zip) + '\n')
  console.log(zip, sum)
} finally {
  if (path.dirname(stage) === dist && path.basename(stage).startsWith('.stage-')) {
    fs.rmSync(stage, { recursive: true, force: true })
  }
}
