// 屏幕 OCR 传感器（默认关闭，高危类）：desktopCapturer 低频截屏 → 本地 WinRT OCR
// 原图即时删除，只保留脱敏短摘要；前台应用/标题命中排除名单时跳过。
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { desktopCapturer, screen } from 'electron'
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText } from '../sanitize'
import { isAppExcluded, isTitleExcluded } from './exclusions'
import { runPowerShell } from '../ps'
import { getConfig,isPaused,isCategoryAllowed } from '../config'
import { audit } from '../audit'

const OCR_SCRIPT_TEMPLATE = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { '{"ok":false,"error":"no-ocr-engine"}'; exit }
$imagePath = '__IMGPATH__'
try {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imagePath)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $text = ($result.Lines | Select-Object -First 12 | ForEach-Object { $_.Text }) -join "\`n"
  $obj = @{ ok = $true; text = $text }
  ($obj | ConvertTo-Json -Compress)
} catch {
  $obj = @{ ok = $false; error = $_.Exception.Message }
  ($obj | ConvertTo-Json -Compress)
}
`

export class ScreenOcrSensor {
  firstSample=true
  delegate?: (fg:{proc:string;title:string;ts:number;idleSec?:number})=>Promise<UnifiedEvent|undefined>
  private timer: NodeJS.Timeout | null = null
  private _running = false
  private tmpDir = ''

  constructor(
    private emit: (e: UnifiedEvent) => void,
    private getForeground: () => { proc: string; title: string; ts: number; idleSec?: number } | null
  ) {}

  get running(): boolean {
    return this._running
  }

  start(single=false): void {
    if (this._running) return
    this._running = true
    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'today-mirror-ocr-'))
    if(single)return
    const session = this.tmpDir
    const tick = () => { if (this.tmpDir === session) void this.runOnce() }
    this.timer = setInterval(tick, Math.max(5, getConfig().ocrIntervalMin) * 60_000)
    if(this.firstSample)setTimeout(tick, 5000)
  }

  stop(): void {
    this._running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      fs.rmSync(this.tmpDir, { recursive: true, force: true })
    } catch { /* 忽略 */ }
  }

  async single():Promise<void>{
    this.start(true)
    try{await this.runOnce()}finally{this.stop()}
  }

  private async runOnce(): Promise<void> {
    if (!this._running||isPaused()||!isCategoryAllowed('ocr')) return
    const session = this.tmpDir
    const fg = this.getForeground()
    if (fg) {
      if (isAppExcluded(fg.proc) || isTitleExcluded(fg.title)) return
      if ((fg.idleSec ?? 0) >= 300) return // 用户已离开，截静止画面没有意义
    }
    if(this.delegate){
      if(!fg||!fg.proc||Date.now()-fg.ts>15000)return
      const event=await this.delegate(fg).catch(()=>undefined)
      if(event&&this._running&&session===this.tmpDir&&!isPaused()&&isCategoryAllowed('ocr'))this.emit(event)
      return
    }
    // 原生分辨率采集：中文 OCR 对像素密度敏感，缩放会显著掉字
    const { width, height } = screen.getPrimaryDisplay().size
    await desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width, height } })
      .then(async (sources) => {
        if (!this._running || session !== this.tmpDir || sources.length === 0) return
        const png = sources[0].thumbnail.toPNG()
        const imgPath = path.join(this.tmpDir, `ocr-${Date.now()}.png`)
        try {
          fs.writeFileSync(imgPath, png)
          const script = OCR_SCRIPT_TEMPLATE.replace('__IMGPATH__', imgPath.replace(/'/g, "''"))
          const out = await runPowerShell(script, 40000)
          if (!this._running || session !== this.tmpDir) return
          let text = ''
          let ok = false
          try {
            const parsed = JSON.parse(out.trim()) as { ok: boolean; text?: string; error?: string }
            ok = parsed.ok
            text = (parsed.text ?? '').replace(/\r/g, '')
          } catch { /* 解析失败忽略 */ }
          if (!ok || text.trim().length < 20) return
          const s = sanitizeText(text, 240)
          this.emit({
            ts: Date.now(),
            source: 'screen',
            app: fg?.proc ?? '屏幕',
            object: 'screen-ocr',
            action: 'ocr',
            summary: s.text,
            sensitive: s.sensitive
          })
        } finally {
          // 原图即时丢弃，不落盘留存
          try { fs.rmSync(imgPath, { force: true }) } catch { /* 忽略 */ }
        }
      })
      .catch(() => { /* 截屏失败忽略 */ })
  }
}

export function ocrCapabilityNote(): string {
  return '依赖系统语言包（设置 → 时间和语言 → 语言 → 添加中文/英文，Windows.Media.Ocr 可用即生效）'
}

export function auditOcrEnabled(on: boolean): void {
  audit('sensor:ocr', { on })
}
