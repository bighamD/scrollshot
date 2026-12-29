import { onUnmounted, shallowRef } from 'vue'
import { stitch, type Result } from '../lib/video'

export function useStitch() {
  const processing = shallowRef(false)
  const progress = shallowRef(0)
  const error = shallowRef('')
  const name = shallowRef('')
  const result = shallowRef<Result>()
  let controller: AbortController | undefined

  function reset() {
    controller?.abort()
    controller = undefined
    result.value = undefined
    error.value = ''
    progress.value = 0
    processing.value = false
  }

  async function start(file: File) {
    reset()
    name.value = file.name
    controller = new AbortController()
    const { signal } = controller
    processing.value = true
    try {
      const output = await stitch(file, signal, (value) => {
        if (!signal.aborted) progress.value = value
      })
      if (!signal.aborted) result.value = output
    } catch (err) {
      if (!signal.aborted)
        error.value =
          err instanceof Error ? err.message : '处理失败，请换一段录屏。'
    } finally {
      if (!signal.aborted) processing.value = false
    }
  }

  onUnmounted(reset)
  return { processing, progress, error, name, result, reset, start }
}
