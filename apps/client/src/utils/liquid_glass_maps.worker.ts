import { drawLensMaps, type LensSize } from './liquid_glass_maps'

async function encode(image: ImageData) {
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.putImageData(image, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

self.onmessage = async ({ data }: MessageEvent<LensSize>) => {
  try {
    self.postMessage(await Promise.all(drawLensMaps(data).map(encode)))
  } catch {
    // Let the WebView try its regular 2D canvas instead.
    self.postMessage(null)
  }
}
