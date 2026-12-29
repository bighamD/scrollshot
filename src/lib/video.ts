import { analyze, columns, type Frame, type Slice } from './match'
import type { WorkerRequest, WorkerResponse } from './match.worker'
import { clampSeekTime, computeCropRect } from './video-utils'

export { clampSeekTime, computeCropRect }

const SEEK_TOLERANCE = 0.002

function ready(
  video: HTMLVideoElement,
  event: string,
  signal: AbortSignal,
  timeoutMs = 12000
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    function finish(error?: unknown) {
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
    const timeout = () =>
      finish(
        new Error(
          '读取视频画面超时，请重试或换用较短的 H.264 格式 MP4 录屏。'
        )
      )
    const abort = () =>
      finish(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    const timer = setTimeout(timeout, timeoutMs)
    video.addEventListener(event, done)
    video.addEventListener('error', fail)
    signal.addEventListener('abort', abort)
  })
}

function releaseCanvas(ctx?: CanvasRenderingContext2D) {
  if (!ctx) return
  ctx.canvas.width = 0
  ctx.canvas.height = 0
}

function surface(width: number, height: number, read = false) {
  if (width <= 0 || height <= 0) {
    throw new Error('输出尺寸无效，请调整裁剪范围后重试。')
  }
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

async function resolveDuration(video: HTMLVideoElement, signal: AbortSignal) {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return video.duration
  }
  // Chrome / MediaRecorder WebM files often omit total duration metadata until
  // seeking near the end forces the demuxer to scan timestamps.
  try {
    const endSeek = ready(video, 'seeked', signal, 6000)
    video.currentTime = 1e7
    await endSeek
    const resolved = video.duration
    if (Number.isFinite(resolved) && resolved > 0) {
      const resetSeek = ready(video, 'seeked', signal, 6000)
      video.currentTime = 0
      await resetSeek
      return resolved
    }
  } catch (err) {
    if (signal.aborted) throw err
  }
  return video.duration
}

async function runAnalysis(
  frames: Frame[],
  read: (time: number) => Promise<Frame>,
  signal: AbortSignal,
  progress: (n: number) => void
): Promise<{ slices: Slice[]; split: boolean }> {
  if (typeof Worker === 'undefined') {
    return analyze(frames, read, {
      signal,
      onProgress: (fraction) => progress(65 + Math.round(fraction * 6)),
    })
  }

  let worker: Worker
  try {
    worker = new Worker(new URL('./match.worker.ts', import.meta.url), {
      type: 'module',
    })
  } catch {
    return analyze(frames, read, {
      signal,
      onProgress: (fraction) => progress(65 + Math.round(fraction * 6)),
    })
  }

  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort)
      worker.terminate()
    }
    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    const onAbort = () =>
      fail(signal.reason ?? new DOMException('Aborted', 'AbortError'))

    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort)

    worker.onerror = (ev) => {
      fail(new Error(ev.message || '后台匹配任务失败，请重试。'))
    }

    worker.onmessage = async (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data
      if (msg.type === 'progress') {
        if (!signal.aborted) progress(msg.value)
        return
      }
      if (msg.type === 'done') {
        if (settled) return
        settled = true
        cleanup()
        resolve({ slices: msg.slices, split: msg.split })
        return
      }
      if (msg.type === 'error') {
        fail(new Error(msg.message))
        return
      }
      if (msg.type === 'read') {
        try {
          const frame = await read(msg.time)
          if (settled || signal.aborted) return
          const payload: WorkerRequest = { type: 'frame', id: msg.id, frame }
          worker.postMessage(payload, [frame.pixels.buffer])
        } catch (err) {
          if (settled || signal.aborted) return
          const payload: WorkerRequest = {
            type: 'frame-error',
            id: msg.id,
            message:
              err instanceof Error ? err.message : '读取视频画面失败。',
          }
          worker.postMessage(payload)
        }
      }
    }

    const buffers = frames.map((f) => f.pixels.buffer)
    const startMsg: WorkerRequest = { type: 'start', frames }
    worker.postMessage(startMsg, buffers)
  })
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

  let duration = 0
  const seek = async (t: number) => {
    signal.throwIfAborted()
    const target = clampSeekTime(t, duration, video.seekable)
    if (
      Math.abs(video.currentTime - target) < SEEK_TOLERANCE &&
      video.readyState >= 2
    ) {
      return
    }
    const pending = ready(video, 'seeked', signal)
    video.currentTime = target
    await pending
    if (video.readyState < 2) {
      await ready(video, 'canplay', signal, 6000)
    }
  }

  let small: CanvasRenderingContext2D | undefined
  let out: CanvasRenderingContext2D | undefined
  try {
    const loaded = ready(video, 'loadedmetadata', signal)
    video.src = src
    video.load()
    await loaded

    duration = await resolveDuration(video, signal)
    const { videoWidth: w, videoHeight: h } = video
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

    // Ensure at least the first video frame is decoded before drawImage to avoid
    // blank frames on Safari / iOS with detached <video> elements.
    if (video.readyState < 2) {
      await ready(video, 'loadeddata', signal, 8000).catch((err) => {
        if (signal.aborted) throw err
      })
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
    const endLimit = Math.max(0.02, duration - 0.05)
    const startLimit = Math.min(0.01, endLimit * 0.25)
    for (let i = 0; i <= count; i++) {
      const time = startLimit + ((endLimit - startLimit) * i) / count
      frames.push(await read(time))
      progress(Math.round((65 * (i + 1)) / (count + 1)))
    }

    const { slices, split } = await runAnalysis(frames, read, signal, progress)
    progress(71)

    const total = slices.at(-1)!.end
    const scale = Math.min(
      1,
      Math.sqrt(14_000_000 / (total * w)),
      16000 / total
    )
    const width = Math.max(1, Math.floor(w * scale))
    const height = Math.max(1, Math.floor(total * scale))
    out = surface(width, height)

    for (const [i, slice] of slices.entries()) {
      const top = Math.round((slice.start * height) / total)
      const bottom = Math.round((slice.end * height) / total)
      if (bottom <= top) continue
      await seek(slice.time)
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

    signal.throwIfAborted()
    progress(97)
    // Yield one animation frame so the UI can display the encoding state before
    // PNG compression starts.
    await new Promise((r) => setTimeout(r, 0))
    const blob = await encode(out.canvas)
    signal.throwIfAborted()
    progress(100)
    return { blob, width, height, split, slices, duration }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(src)
    releaseCanvas(small)
    releaseCanvas(out)
  }
}

export type Result = Awaited<ReturnType<typeof stitch>>

export async function crop(
  source: string | HTMLImageElement,
  top: number,
  bottom: number,
  side: number
) {
  let img: HTMLImageElement
  if (typeof source === 'string') {
    img = new Image()
    img.src = source
    await img.decode()
  } else {
    img = source
    if (!img.complete || !img.naturalWidth) {
      await img.decode()
    }
  }
  const rect = computeCropRect(
    img.naturalWidth,
    img.naturalHeight,
    top,
    bottom,
    side
  )
  const ctx = surface(rect.width, rect.height)
  try {
    ctx.drawImage(img, -rect.side, -rect.top)
    return await encode(ctx.canvas)
  } finally {
    releaseCanvas(ctx)
  }
}
