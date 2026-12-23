// 修复 ReportPage 第 67 行被 shell 编码写花的中文标签
const fs = require('node:fs')
const p = require('node:path').join(__dirname, '..', 'src', 'renderer', 'src', 'pages', 'ReportPage.tsx')
const lines = fs.readFileSync(p, 'utf8').split('\n')
lines[66] = '          <div className="r-date">日报档案 · {day}{!isToday && "（历史）"}</div>'
fs.writeFileSync(p, lines.join('\n'), 'utf8')
console.log('line 67 =', lines[66].trim())
