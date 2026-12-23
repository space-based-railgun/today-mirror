// 刷新测试状态文件（模拟桌宠在线）
const fs = require('node:fs')
const state = {
  renderer: 'web', pid: 999999, port: 61999, ready: true, running: true,
  transparent: true, bounds: { x: 1700, y: 700, width: 480, height: 700 }, updatedAt: Date.now()
}
fs.writeFileSync('E:/dsh/jingyu-live2d-agent/.local/web-pet/61999.json', JSON.stringify(state))
console.log('state refreshed')
