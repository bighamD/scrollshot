import { columns, plan, refine, track, type Frame } from './match'

function ready(video: HTMLVideoElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    function finish(error?: Error) {
      clearTimeout(timer)
      video.removeEventListener(event, done)
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    const done = () => finish()
    const fail = () =>
      finish(
        new Error(
          '浏览器无法解码这段录屏。请尝试 Safari，或换用 H.264 格式的 MP4。'
        )
      )
    const abort = () => finish(signal.reason)
    const timer = setTimeout(fail, 12000)
    video.addEventListener(event, done)
    video.addEventListener('error', fail)
    signal.addEventListener('abort', abort)
  })
}

function surface(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', {
    willReadFrequently: read,
    alpha: false,
  })
  if (!ctx) throw new Error('设备可用内存不足，请尝试更短的录屏。')
  return ctx
}

export function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('导出失败，请尝试更短的录屏。'))
    }, 'image/png')
  )
}

export async function stitch(
  file: File,
  signal: AbortSignal,
  progress: (n: number) => void
) {
  const src = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const seek = async (t: number) => {
    signal.throwIfAborted()
    if (video.currentTime === t && video.readyState >= 2) return
    const pending = ready(video, 'seeked', signal)
    video.currentTime = t
    await pending
  }
  let small: CanvasRenderingContext2D | undefined
  let out: CanvasRenderingContext2D | undefined
  try {
    const loaded = ready(video, 'loadedmetadata', signal)
    video.src = src
    video.load()
    await loaded
    const { videoWidth: w, videoHeight: h, duration } = video
    if (
      w < 80 ||
      h < 120 ||
      !Number.isFinite(duration) ||
      duration < 0.4 ||
      duration > 60 ||
      h > 4320
    ) {
      throw new Error('请选择 0.4～60 秒、画面高度不超过 4320 像素的录屏。')
    }
    small = surface(columns, h, true)
    const sample = small
    const read = async (time: number): Promise<Frame> => {
      await seek(time)
      sample.drawImage(video, 0, 0, columns, h)
      const rgba = sample.getImageData(0, 0, columns, h).data
      const pixels = new Uint8Array(h * columns)
      for (let j = 0; j < pixels.length; j++) {
        pixels[j] = (rgba[j * 4] + 2 * rgba[j * 4 + 1] + rgba[j * 4 + 2]) >> 2
      }
      return { pixels, time }
    }
    const frames: Frame[] = []
    const count = Math.ceil(duration * 5)
    for (let i = 0; i <= count; i++) {
      const time = 0.01 + ((duration - 0.06) * i) / count
      frames.push(await read(time))
      progress(Math.round((65 * (i + 1)) / (count + 1)))
    }
    const { run, split } = track(await refine(frames, read))
    progress(71)
    const slices = plan(run)
    const total = slices.at(-1)!.end
    const scale = Math.min(
      1,
      Math.sqrt(14_000_000 / (total * w)),
      16000 / total
    )
    const width = Math.floor(w * scale),
      height = Math.floor(total * scale)
    out = surface(width, height)
    for (const [i, slice] of slices.entries()) {
      await seek(slice.time)
      const top = Math.round((slice.start * height) / total)
      const bottom = Math.round((slice.end * height) / total)
      out.drawImage(
        video,
        0,
        slice.source,
        w,
        slice.end - slice.start,
        0,
        top,
        width,
        bottom - top
      )
      progress(72 + Math.round((24 * (i + 1)) / slices.length))
    }
    const blob = await encode(out.canvas)
    return { blob, width, height, split, slices, duration }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(src)
    if (small) small.canvas.width = 0
    if (out) out.canvas.width = 0
  }
}

export type Result = Awaited<ReturnType<typeof stitch>>

export async function crop(
  url: string,
  top: number,
  bottom: number,
  side: number
) {
  const img = new Image()
  img.src = url
  await img.decode()
  const height = img.naturalHeight - top - bottom
  const ctx = surface(img.naturalWidth - side * 2, height)
  try {
    ctx.drawImage(img, -side, -top)
    return await encode(ctx.canvas)
  } finally {
    ctx.canvas.width = 0
  }
}
