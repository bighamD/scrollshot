// Keep full vertical resolution for pixel-accurate offsets, but only sample
// a narrow set of columns. Avoid right-side floating buttons when tracking.
export const columns = 48
export interface Frame {
  pixels: Uint8Array
  time: number
}
export interface Anchor extends Frame {
  offset: number
}

function score(
  a: Uint8Array,
  b: Uint8Array,
  dy: number,
  step: number,
  left: number
) {
  const h = a.length / columns
  const start = Math.floor(h * 0.22)
  const end = Math.floor(h * 0.87) - dy
  let diff = 0,
    texture = 0,
    count = 0
  for (let y = start; y < end; y += step) {
    const at = y * columns
    const old = at + dy * columns
    for (let x = left; x < columns - 6; x += 3) {
      const u = a[old + x],
        v = b[at + x]
      diff += Math.abs(u - v)
      texture += Math.abs(v - b[at + x + 2]) + Math.abs(u - a[old + x + 2])
      count++
    }
  }
  // Blank regions are not evidence for a match.
  return texture < count * 2 ? Infinity : diff / texture
}

// Only follow forward motion. A temporarily occluded scene or a small
// bounce can be skipped because the reference remains the last good frame.
export function displacement(a: Uint8Array, b: Uint8Array) {
  // A thumbnail can change completely between adjacent frames. Accept a
  // narrower text-column match only with stronger independent evidence.
  return search(a, b, 2, 0.22) ?? search(a, b, 14, 0.105)
}

function search(a: Uint8Array, b: Uint8Array, left: number, threshold: number) {
  const h = a.length / columns
  let best = Infinity,
    rough = 0
  const limit = Math.floor(h * 0.44)
  for (let d = 0; d <= limit; d++) {
    const error = score(a, b, d, 23, left)
    if (error < best) {
      rough = d
      best = error
    }
  }
  let delta = 0
  best = Infinity
  for (let d = Math.max(0, rough - 3); d <= rough + 3; d++) {
    const error = score(a, b, d, 3, left)
    if (error < best) {
      best = error
      delta = d
    }
  }
  return best < threshold ? delta : null
}

// Bisect only gaps with no trustworthy overlap. Two levels give up to
// 20 samples/sec locally without decoding the entire video at that rate.
export async function refine(
  frames: Frame[],
  read: (time: number) => Promise<Frame>
) {
  const result: Frame[] = []
  let budget = 24
  async function bridge(a: Frame, b: Frame, depth: number): Promise<void> {
    if (
      depth > 0 &&
      budget > 0 &&
      search(a.pixels, b.pixels, 2, 0.22) === null
    ) {
      budget--
      const middle = await read((a.time + b.time) / 2)
      await bridge(a, middle, depth - 1)
      await bridge(middle, b, depth - 1)
    } else {
      result.push(b)
    }
  }
  if (frames.length) result.push(frames[0])
  for (let i = 1; i < frames.length; i++)
    await bridge(frames[i - 1], frames[i], 2)
  return result
}

export function track(frames: Frame[]) {
  const runs: Anchor[][] = []
  let active: Anchor[] = []
  let missed = 0
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    const previous = active.at(-1)
    if (previous) {
      const dy = displacement(previous.pixels, frame.pixels)
      if (dy !== null) {
        missed = 0
        const next = { ...frame, offset: previous.offset + dy }
        if (dy === 0) active[active.length - 1] = next
        else active.push(next)
        continue
      }
      if (++missed < 3) continue
      // Revisit the two skipped frames when looking for a new scene.
      i -= 2
    }
    active = [{ ...frames[i], offset: 0 }]
    runs.push(active)
    missed = 0
  }
  const distance = (run: Anchor[]) => run.at(-1)!.offset
  const valid = runs
    .filter((run) => distance(run) > (run[0].pixels.length / columns) * 0.025)
    .sort((a, b) => distance(b) - distance(a))
  if (!valid.length)
    throw new Error(
      '没找到连续滚动的内容。请放慢滑动速度，并让相邻画面有重叠。'
    )
  const run = valid[0]
  const lostTail = frames.at(-1)!.time - run.at(-1)!.time > 0.4
  return { run, split: valid.length > 1 || lostTail }
}

// Use an interior seam rather than the edge of either view. Prefer
// quiet rows that agree in both images, away from navigation and toolbars.
export function seam(a: Anchor, b: Anchor) {
  const h = a.pixels.length / columns
  const shift = b.offset - a.offset
  const lo = Math.floor(h * 0.23)
  const hi = Math.floor(h * 0.81) - shift
  const mid = Math.round((lo + hi) / 2)
  let best = Infinity,
    row = mid
  // Moving the seam down keeps more of the earlier frame. Penalize
  // extended differences in the thumbnail strip, where images often
  // fade in as the list scrolls. Ignore small compression differences.
  let stale = 0
  for (let y = lo; y <= hi; y++) {
    let cost = (Math.abs(y - mid) / h) * 300
    let changed = 0
    for (let x = 1; x < columns - 1; x++) {
      const p = y * columns + x
      const diff = Math.abs(a.pixels[p + shift * columns] - b.pixels[p])
      if (x < 13 && diff > 24) changed++
      cost += diff
      cost += Math.abs(b.pixels[p] - b.pixels[p - columns]) * 0.3
    }
    if (changed >= 5) stale += 2400 / h
    cost += stale
    if (cost < best) {
      best = cost
      row = y
    }
  }
  return b.offset + row
}

export function plan(run: Anchor[]) {
  const h = run[0].pixels.length / columns
  const keys = [run[0]]
  for (let i = 1; i < run.length - 1; i++) {
    if (run[i + 1].offset - keys.at(-1)!.offset > h * 0.31) keys.push(run[i])
  }
  keys.push(run.at(-1)!)
  const cuts = [0]
  for (let i = 1; i < keys.length; i++) {
    cuts.push(Math.max(cuts[i - 1], seam(keys[i - 1], keys[i])))
  }
  cuts.push(keys.at(-1)!.offset + h)
  return keys
    .map(({ time, offset }, i) => ({
      time,
      source: cuts[i] - offset,
      start: cuts[i],
      end: cuts[i + 1],
    }))
    .filter((slice) => slice.end > slice.start)
}
