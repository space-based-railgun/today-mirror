// 桌宠弹幕测试（node 发送，保证 UTF-8）
const text = process.argv[2] ?? '今日镜已接入鲸语！以后提醒我会直接在你身上冒泡哦～'
fetch('http://127.0.0.1:61945/api/studio/danmaku/message', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ text, author: '今日镜' })
})
  .then(async (r) => {
    console.log('HTTP', r.status, await r.text())
  })
  .catch((e) => console.log('ERR', String(e.cause?.code ?? e.message)))
