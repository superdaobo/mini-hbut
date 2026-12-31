import { onBeforeUnmount, ref } from 'vue'
import { invokeNative, isTauriRuntime } from '../../platform/native'
import { isIOSLike, isMobileLike } from '../../platform/runtime'
import { classifyScan, type CameraResult, type Preview } from './scanResult'

export function useCampusScan() {
  const supported = isTauriRuntime()
  const mobile = isMobileLike()
  const live = supported && isIOSLike()
  const busy = ref(false)
  const hint = ref<string>()
  const preview = ref<Preview>()
  const modalOpen = ref(false)
  const scanVersion = { value: 0 }

  const reset = () => {
    scanVersion.value++
    busy.value = false
    hint.value = undefined
    preview.value = undefined
    modalOpen.value = false
  }
  onBeforeUnmount(reset)

  const showOptions = (message = '') => {
    hint.value = message
    modalOpen.value = true
  }

  async function submitText(raw: string, version: number) {
    const result = classifyScan(raw)
    if (result.kind === 'invalid') return showOptions('无法使用此二维码，请重新扫码或刷新登录网页。')
    if (result.kind !== 'login') {
      preview.value = result
      modalOpen.value = true
      return
    }
    const [{ openSchoolLogin }, { ensureSchoolLoginOverlayMounted }] = await Promise.all([
      import('./schoolLoginStore'), import('./overlayHost')
    ])
    if (version !== scanVersion.value) return
    modalOpen.value = false
    ensureSchoolLoginOverlayMounted()
    await openSchoolLogin(result.request)
  }

  async function runScan(source: () => Promise<CameraResult>) {
    if (busy.value) return
    const version = ++scanVersion.value
    busy.value = true
    hint.value = undefined
    preview.value = undefined
    try {
      const result = await source()
      if (version !== scanVersion.value || result.status === 'cancel') return
      if (result.status === 'ok') await submitText(result.text, version)
      else if (result.status === 'more') showOptions()
      else showOptions(result.status === 'notFound'
        ? '没有在图片里找到二维码'
        : result.status === 'denied'
          ? '相机权限未开启。可在系统设置中允许相机访问，或使用相册。'
          : '暂时无法使用相机，请选择图片或粘贴链接。')
    } catch {
      if (version === scanVersion.value) showOptions('识别未完成，请重试或使用其他方式。')
    } finally {
      if (version === scanVersion.value) busy.value = false
    }
  }

  function startLiveOrCallback(fallbackFn: () => void) {
    reset()
    if (live) void runScan(() => invokeNative<CameraResult>('scan_qr_code'))
    else fallbackFn()
  }

  function startAlbum() {
    if (busy.value) return
    if (live) {
      void runScan(() => invokeNative<CameraResult>('pick_qr_from_album'))
      return
    }
    return 'native-input' as const
  }

  async function scanImageFile(file: File | undefined) {
    if (!file || busy.value) return
    if (live) {
      void runScan(() => invokeNative<CameraResult>('pick_qr_from_album'))
      return
    }
    if (file.size > 10 * 1024 * 1024) return showOptions('图片太大（超过 10MB）')
    await runScan(async () => {
      const { decodeIdentityQrImage } = await import('../identity/qr/decodeIdentityQrImage')
      const result = await decodeIdentityQrImage(new Uint8Array(await file.arrayBuffer()), file.type || 'image/png')
      return { status: 'ok', text: result?.url || '' }
    })
  }

  function handlePaste(text: string) {
    const value = text.trim()
    if (value) void runScan(async () => ({ status: 'ok', text: value }))
  }

  async function usePreview(open: boolean) {
    const value = preview.value
    if (!value || busy.value) return
    const version = scanVersion.value
    busy.value = true
    try {
      const action = open && value.kind === 'url'
        ? (await import('../../utils/external_link')).openExternal
        : (await import('../../utils/copy_text')).copyTextWithFallback
      if (version !== scanVersion.value) return
      const ok = await action(value.text)
      if (version !== scanVersion.value) return
      if (open && ok) reset()
      else hint.value = ok ? '已复制' : '操作失败，请重试'
    } catch {
      if (version === scanVersion.value) hint.value = '操作失败，请重试'
    } finally {
      if (version === scanVersion.value) busy.value = false
    }
  }

  return {
    supported, mobile, live, busy, hint, preview, modalOpen,
    reset, startLiveOrCallback, startAlbum, scanImageFile, handlePaste, usePreview
  }
}
