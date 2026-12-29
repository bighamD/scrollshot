import { analyze, type Frame, type Slice } from './match'

export type WorkerRequest =
  | { type: 'start'; frames: Frame[] }
  | { type: 'frame'; id: number; frame: Frame }
  | { type: 'frame-error'; id: number; message: string }

export type WorkerResponse =
  | { type: 'read'; id: number; time: number }
  | { type: 'progress'; value: number }
  | { type: 'done'; slices: Slice[]; split: boolean }
  | { type: 'error'; message: string }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void
}

let nextRequestId = 1
const pendingReads = new Map<
  number,
  { resolve: (frame: Frame) => void; reject: (err: Error) => void }
>()

function requestFrame(time: number): Promise<Frame> {
  const id = nextRequestId++
  return new Promise((resolve, reject) => {
    pendingReads.set(id, { resolve, reject })
    scope.postMessage({ type: 'read', id, time })
  })
}

scope.onmessage = async (event) => {
  const msg = event.data
  if (msg.type === 'frame') {
    const pending = pendingReads.get(msg.id)
    if (pending) {
      pendingReads.delete(msg.id)
      pending.resolve(msg.frame)
    }
    return
  }
  if (msg.type === 'frame-error') {
    const pending = pendingReads.get(msg.id)
    if (pending) {
      pendingReads.delete(msg.id)
      pending.reject(new Error(msg.message))
    }
    return
  }
  if (msg.type === 'start') {
    try {
      const { slices, split } = await analyze(msg.frames, requestFrame, {
        onProgress: (fraction) => {
          scope.postMessage({
            type: 'progress',
            value: 65 + Math.round(fraction * 6),
          })
        },
      })
      scope.postMessage({ type: 'done', slices, split })
    } catch (err) {
      scope.postMessage({
        type: 'error',
        message:
          err instanceof Error ? err.message : '处理失败，请换一段录屏。',
      })
    }
  }
}
