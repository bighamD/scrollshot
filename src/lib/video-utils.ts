export interface SeekableLike {
  length: number
  start(i: number): number
  end(i: number): number
}

export function clampSeekTime(
  time: number,
  duration: number,
  seekable?: SeekableLike
) {
  let min = 0
  let max = Number.isFinite(duration) ? Math.max(0, duration - 0.01) : time
  if (seekable && seekable.length > 0) {
    min = seekable.start(0)
    const end = seekable.end(seekable.length - 1)
    if (Number.isFinite(end) && end > min) {
      max = Math.min(max, Math.max(min, end - 0.01))
    }
  }
  return Math.max(min, Math.min(max, time))
}

export function computeCropRect(
  naturalWidth: number,
  naturalHeight: number,
  top: number,
  bottom: number,
  side: number
) {
  const safeTop = Math.max(0, Math.round(top))
  const safeBottom = Math.max(0, Math.round(bottom))
  const safeSide = Math.max(0, Math.round(side))
  const width = naturalWidth - safeSide * 2
  const height = naturalHeight - safeTop - safeBottom
  if (width <= 0 || height <= 0) {
    throw new Error('裁剪尺寸无效，请调小裁剪范围后重试。')
  }
  return { top: safeTop, bottom: safeBottom, side: safeSide, width, height }
}
