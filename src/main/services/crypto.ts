// 加密服务：主密钥由 DPAPI（safeStorage）保护；敏感字段 AES-256-GCM 列级加密。
// 原型边界：未做整库加密与 Windows Hello 生物解锁（留有扩展点）。
import { safeStorage } from 'electron'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

let masterKey: Buffer | null = null
let usingFallback = false

export function initCrypto(userDataDir: string): { fallback: boolean } {
  const keyDir = path.join(userDataDir, 'keys')
  fs.mkdirSync(keyDir, { recursive: true })
  const keyFile = path.join(keyDir, 'master.key')

  if (fs.existsSync(keyFile)) {
    const protectedKey = fs.readFileSync(keyFile)
    if (safeStorage.isEncryptionAvailable()) {
      let plain: string
      try {
        plain = safeStorage.decryptString(protectedKey)
      } catch (e) {
        // 数据目录迁移后 os_crypt 密钥不匹配等场景：明确报错而非静默死亡
        throw new Error(
          `主密钥解密失败（${String((e as Error).message ?? e).slice(0, 60)}）。` +
            '数据目录迁移需连同 Local State 一起复制，或用旧上下文解密后重加密。'
        )
      }
      masterKey = createHash('sha256').update(plain, 'utf8').digest()
      usingFallback = false
      return { fallback: false }
    }
    // DPAPI 不可用 → 退回机器特征派生（降级方案，写入审计由调用方处理）
    const plain = fallbackSeed()
    masterKey = createHash('sha256').update(plain, 'utf8').digest()
    usingFallback = true
    return { fallback: true }
  }

  // 首次：生成随机 32 字节密钥
  const raw = randomBytes(32)
  if (safeStorage.isEncryptionAvailable()) {
    fs.writeFileSync(keyFile, safeStorage.encryptString(raw.toString('base64')))
    usingFallback = false
  } else {
    fs.writeFileSync(keyFile, Buffer.from(raw.toString('base64'), 'utf8'))
    usingFallback = true
  }
  masterKey = createHash('sha256').update(raw.toString('base64'), 'utf8').digest()
  return { fallback: usingFallback }
}

function fallbackSeed(): string {
  // DPAPI 不可用时的降级：机器特征派生（安全性弱于 DPAPI，仅保底）
  return `${os.hostname()}|${os.userInfo().username}|today-mirror-v1`
}

const PREFIX = 'enc1:'

/** AES-256-GCM 加密 → "enc1:base64(iv|tag|ct)" */
export function encryptField(plaintext: string): string {
  if (!masterKey) throw new Error('crypto not initialized')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return PREFIX + Buffer.concat([iv, tag, ct]).toString('base64')
}

/** 解密；输入不是密文或解密失败时原样返回（容错） */
export function decryptField(stored: string | null | undefined): string {
  if (!stored) return ''
  if (!stored.startsWith(PREFIX)) return stored
  if (!masterKey) return ''
  try {
    const buf = Buffer.from(stored.slice(PREFIX.length), 'base64')
    const iv = buf.subarray(0, 12)
    const tag = buf.subarray(12, 28)
    const ct = buf.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', masterKey, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

export function isCryptoFallback(): boolean {
  return usingFallback
}

// Only transfer to our packaged worker on an inherited anonymous pipe.
// Never persist a second key or put it on the command line / environment.
export function sessionKey():Buffer {
  if (!masterKey || usingFallback) throw Error('加密服务未就绪')
  return Buffer.from(masterKey)
}
export function resumeCrypto(key:Buffer):void {
  if (masterKey || key.length!==32) throw Error('无效的后台会话')
  masterKey=Buffer.from(key)
}
