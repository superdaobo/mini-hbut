/**
 * 校园助手 16kHz 16-bit 单声道 PCM 语音流封装工具。
 * 将上游 type=11 十六进制音频分片零依赖封装为标准 WAV Blob URL，支持全端原生播放。
 */

const PCM_SAMPLE_RATE = 16000
const PCM_NUM_CHANNELS = 1
const PCM_BITS_PER_SAMPLE = 16
const MAX_AUDIO_PCM_BYTES = 16 * 1024 * 1024 // 上限 16MB（约 8.5 分钟语音），防止极端超长回答占满内存

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim()
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0)
  const len = clean.length / 2
  const out = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    if (Number.isNaN(byte)) return new Uint8Array(0)
    out[i] = byte
  }
  return out
}

export function buildWavFromPcmChunks(
  hexChunks: string[],
  sampleRate = PCM_SAMPLE_RATE
): { url: string; durationSec: number; byteLength: number } | null {
  if (!Array.isArray(hexChunks) || !hexChunks.length) return null
  const decodedParts: Uint8Array[] = []
  let pcmLength = 0
  for (const chunk of hexChunks) {
    const bytes = hexToBytes(chunk)
    if (!bytes.length) continue
    if (pcmLength + bytes.length > MAX_AUDIO_PCM_BYTES) break
    decodedParts.push(bytes)
    pcmLength += bytes.length
  }
  // 16-bit 单声道 PCM blockAlign=2，向下对齐偶数防止 iOS/Safari WKWebView 严格校验拒播
  pcmLength -= pcmLength % 2
  if (pcmLength < 320) return null

  const buffer = new ArrayBuffer(44 + pcmLength)
  const view = new DataView(buffer)
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  const byteRate = (sampleRate * PCM_NUM_CHANNELS * PCM_BITS_PER_SAMPLE) / 8
  const blockAlign = (PCM_NUM_CHANNELS * PCM_BITS_PER_SAMPLE) / 8

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + pcmLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // AudioFormat = 1 (PCM)
  view.setUint16(22, PCM_NUM_CHANNELS, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, PCM_BITS_PER_SAMPLE, true)
  writeAscii(36, 'data')
  view.setUint32(40, pcmLength, true)

  const target = new Uint8Array(buffer, 44)
  let offset = 0
  for (const part of decodedParts) {
    const remaining = pcmLength - offset
    if (remaining <= 0) break
    const slice = part.length > remaining ? part.subarray(0, remaining) : part
    target.set(slice, offset)
    offset += slice.length
  }

  const blob = new Blob([buffer], { type: 'audio/wav' })
  const url = URL.createObjectURL(blob)
  const durationSec = Math.max(1, Math.round(pcmLength / byteRate))
  return { url, durationSec, byteLength: pcmLength }
}

export function revokeAudioUrl(url?: string | null) {
  if (typeof url === 'string' && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url)
    } catch {
      // ignore revoke error
    }
  }
}

/** 全局单实例语音播放协调：新一条开始朗读时自动停止上一条，避免多条回答串音 */
let activeAudioStopper: (() => void) | null = null

export function claimActiveAudioPlayback(stopFn: () => void): void {
  if (activeAudioStopper && activeAudioStopper !== stopFn) {
    try {
      activeAudioStopper()
    } catch {
      // ignore previous stopper error
    }
  }
  activeAudioStopper = stopFn
}

export function releaseActiveAudioPlayback(stopFn: () => void): void {
  if (activeAudioStopper === stopFn) {
    activeAudioStopper = null
  }
}

export function stopAllAiAudio(): void {
  if (activeAudioStopper) {
    const fn = activeAudioStopper
    activeAudioStopper = null
    try {
      fn()
    } catch {
      // ignore
    }
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  } catch {
    // ignore
  }
}

/** 清理 Markdown 语法与大段代码噪音，提取适合 TTS 朗读的流畅纯文本 */
export function stripMarkdownForSpeech(markdown: string): string {
  const raw = String(markdown || '')
  if (!raw.trim()) return ''
  return raw
    .replace(/```[\s\S]*?```/g, '，代码示例已省略，')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\$\$[\s\S]*?\$\$/g, '，公式，')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+>]\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
