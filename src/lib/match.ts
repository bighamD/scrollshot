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
export interface Slice {
  time: number
  source: number
  start: number
  end: number
}
export interface MatchBounds {
  top: number
  bottom: number
  left: number
  right: number
}
export interface RefineOptions {
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
  budget?: number
  cache?: PairCache
  bounds?: MatchBounds
}
export interface TrackOptions {
  signal?: AbortSignal
  cache?: PairCache
  bounds?: MatchBounds
}

const DEFAULT_TOP_RATIO = 0.22
const DEFAULT_BOTTOM_RATIO = 0.87
const DEFAULT_LEFT = 2
const DEFAULT_RIGHT = columns - 6

function defaultBounds(h: number): MatchBounds {
  return {
    top: Math.max(1, Math.floor(h * DEFAULT_TOP_RATIO)),
    bottom: Math.floor(h * DEFAULT_BOTTOM_RATIO),
    left: DEFAULT_LEFT,
    right: DEFAULT_RIGHT,
  }
}

// Measure per-column vertical variation so letterboxed / pillarboxed recordings
// with wide blank sidebars do not dilute texture statistics.
function detectHorizontalRange(
  a: Uint8Array,
  b: Uint8Array,
  h: number,
  top: number,
  bottom: number,
  minLeft: number,
  maxRight: number
) {
  const vGap = Math.max(2, Math.min(4, Math.round(h / 160)))
  const rowEnd = Math.min(bottom, h - vGap)
  const step = Math.max(1, Math.floor((rowEnd - top) / 24))
  let first = -1
  let last = -1
  for (let x = minLeft; x < maxRight; x++) {
    let colGrad = 0
    let samples = 0
    for (let y = top; y < rowEnd; y += step) {
      const at = y * columns + x
      const atNext = (y + vGap) * columns + x
      colGrad += Math.abs(a[at] - a[atNext]) + Math.abs(b[at] - b[atNext])
      samples++
    }
    if (samples > 0 && colGrad >= samples * 1.5) {
      if (first === -1) first = x
      last = x + 1
    }
  }
  if (first === -1 || last - first < 6) {
    return { left: minLeft, right: maxRight }
  }
  return {
    left: Math.max(minLeft, first),
    right: Math.min(maxRight, last),
  }
}

// Detect static top and bottom bars between a pair of frames when fixed headers
// or toolbars extend beyond the default [22%, 87%] window.
function detectPairVerticalBounds(a: Uint8Array, b: Uint8Array, h: number) {
  const maxTop = Math.floor(h * 0.36)
  const minBottom = Math.floor(h * 0.66)
  const rowDiff = (y: number) => {
    const at = y * columns
    let sum = 0
    let count = 0
    for (let x = DEFAULT_LEFT; x < DEFAULT_RIGHT; x += 2) {
      sum += Math.abs(a[at + x] - b[at + x])
      count++
    }
    return count ? sum / count : 0
  }
  let top = Math.max(1, Math.floor(h * DEFAULT_TOP_RATIO))
  for (let y = 0; y < maxTop; y++) {
    if (rowDiff(y) <= 2.5) top = Math.max(top, y + 1)
    else if (y > Math.floor(h * 0.14)) break
  }
  let bottom = Math.floor(h * DEFAULT_BOTTOM_RATIO)
  for (let y = h - 1; y >= minBottom; y--) {
    if (rowDiff(y) <= 2.5) bottom = Math.min(bottom, y)
    else if (y < Math.floor(h * 0.92)) break
  }
  if (bottom - top < h * 0.38) return null
  return { top, bottom }
}

// Detect static top/bottom bars across the whole frame sequence.
export function detectSequenceBounds(frames: Frame[]): MatchBounds | undefined {
  if (frames.length < 3) return undefined
  const h = frames[0].pixels.length / columns
  const activePairs: [Uint8Array, Uint8Array][] = []
  const stride = Math.max(1, Math.floor(frames.length / 20))
  for (let i = stride; i < frames.length; i += stride) {
    const a = frames[i - stride].pixels
    const b = frames[i].pixels
    let diff = 0
    let count = 0
    const yStep = Math.max(1, Math.floor(h / 40))
    for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.75); y += yStep) {
      const at = y * columns
      for (let x = 4; x < columns - 6; x += 4) {
        diff += Math.abs(a[at + x] - b[at + x])
        count++
      }
    }
    if (count > 0 && diff / count > 3.5) activePairs.push([a, b])
  }
  if (activePairs.length < 2) return undefined

  const rowMotion = new Float32Array(h)
  for (let y = 0; y < h; y++) {
    const at = y * columns
    let sum = 0
    for (const [a, b] of activePairs) {
      for (let x = DEFAULT_LEFT; x < DEFAULT_RIGHT; x += 2) {
        sum += Math.abs(a[at + x] - b[at + x])
      }
    }
    rowMotion[y] = sum / (activePairs.length * Math.ceil((DEFAULT_RIGHT - DEFAULT_LEFT) / 2))
  }

  let top = Math.max(1, Math.floor(h * DEFAULT_TOP_RATIO))
  const maxTop = Math.floor(h * 0.36)
  for (let y = 0; y < maxTop; y++) {
    if (rowMotion[y] <= 2.5) top = Math.max(top, y + 1)
    else if (y > Math.floor(h * 0.14)) break
  }

  let bottom = Math.floor(h * DEFAULT_BOTTOM_RATIO)
  const minBottom = Math.floor(h * 0.66)
  for (let y = h - 1; y >= minBottom; y--) {
    if (rowMotion[y] <= 2.5) bottom = Math.min(bottom, y)
    else if (y < Math.floor(h * 0.92)) break
  }

  if (bottom - top < h * 0.38) return undefined
  return { top, bottom, left: DEFAULT_LEFT, right: DEFAULT_RIGHT }
}

// Compare overlap for candidate vertical shift dy.
// Vertical gradient (not just horizontal) is required so purely vertical
// borders or card margins cannot fabricate a false dy = 0 match.
function score(
  a: Uint8Array,
  b: Uint8Array,
  dy: number,
  step: number,
  left: number,
  right: number,
  top: number,
  bottom: number
) {
  const h = a.length / columns
  const vGap = Math.max(2, Math.min(4, Math.round(h / 160)))
  const start = Math.max(1, top)
  const end = Math.min(bottom - dy, h - dy - vGap)
  if (end <= start || right <= left) return Infinity

  const xStep = right - left <= 18 ? 1 : 3
  const vStride = vGap * columns
  const dyStride = dy * columns
  let diff = 0
  let vTexture = 0
  let count = 0

  for (let y = start; y < end; y += step) {
    const at = y * columns
    const old = at + dyStride
    const atNext = at + vStride
    const oldNext = old + vStride
    for (let x = left; x < right; x += xStep) {
      const u = a[old + x]
      const v = b[at + x]
      diff += Math.abs(u - v)
      vTexture += Math.abs(v - b[atNext + x]) + Math.abs(u - a[oldNext + x])
      count++
    }
  }
  // Blank or purely vertical-striped regions carry no vertical alignment evidence.
  if (!count || vTexture < count * 2) return Infinity
  return diff / vTexture
}

function searchWindow(
  a: Uint8Array,
  b: Uint8Array,
  left: number,
  right: number,
  top: number,
  bottom: number,
  threshold: number,
  minD = 0
) {
  const h = a.length / columns
  const span = bottom - top
  if (span < 16) return null
  const limit = Math.min(Math.floor(h * 0.44), Math.floor(span * 0.72))
  if (limit < minD) return null

  const minOverlap = Math.max(16, span - limit)
  const coarseStep = Math.max(2, Math.floor(minOverlap / 28))
  const fineStep = Math.max(1, Math.floor(minOverlap / 140))

  let best = Infinity
  let rough = minD
  for (let d = minD; d <= limit; d++) {
    const error = score(a, b, d, coarseStep, left, right, top, bottom)
    if (error < best) {
      rough = d
      best = error
    }
  }
  if (!Number.isFinite(best)) return null

  let delta = rough
  best = Infinity
  const lo = Math.max(minD, rough - 3)
  const hi = Math.min(limit, rough + 3)
  for (let d = lo; d <= hi; d++) {
    const error = score(a, b, d, fineStep, left, right, top, bottom)
    if (error < best) {
      best = error
      delta = d
    }
  }
  return best < threshold ? delta : null
}

function searchWithFallbacks(
  a: Uint8Array,
  b: Uint8Array,
  bounds: MatchBounds,
  minD = 0
) {
  const h = a.length / columns
  const full = detectHorizontalRange(
    a,
    b,
    h,
    bounds.top,
    bounds.bottom,
    bounds.left,
    bounds.right
  )
  const primary = searchWindow(
    a,
    b,
    full.left,
    full.right,
    bounds.top,
    bounds.bottom,
    0.22,
    minD
  )
  if (primary !== null) return primary

  // A thumbnail on the left can change between adjacent frames. Accept a
  // narrower text-column match only with stronger independent evidence.
  const narrowLeft = Math.max(14, full.left)
  if (full.right - narrowLeft >= 10) {
    const narrow = searchWindow(
      a,
      b,
      narrowLeft,
      full.right,
      bounds.top,
      bounds.bottom,
      0.105,
      minD
    )
    if (narrow !== null) return narrow
  }
  return null
}

// Only follow forward motion. A temporarily occluded scene or a small
// bounce can be skipped because the reference remains the last good frame.
export function displacement(
  a: Uint8Array,
  b: Uint8Array,
  bounds?: MatchBounds
) {
  const h = a.length / columns
  const base = bounds ?? defaultBounds(h)
  const direct = searchWithFallbacks(a, b, base)
  if (direct !== null) return direct

  // If tall static headers/footers protrude into the default window, shrink
  // vertically to the moving region between this pair and retry non-zero shifts.
  if (!bounds) {
    const pairV = detectPairVerticalBounds(a, b, h)
    if (pairV && (pairV.top > base.top + 4 || pairV.bottom < base.bottom - 4)) {
      return searchWithFallbacks(a, b, {
        ...base,
        top: pairV.top,
        bottom: pairV.bottom,
      }, 1)
    }
  }
  return null
}

// Measure whether a supposedly stationary frame (dy === 0) suffered a sudden
// overlay/popup change (e.g., screen-recording stop HUD near the end).
function hasSuddenOverlayChange(a: Uint8Array, b: Uint8Array) {
  const h = a.length / columns
  let changed = 0
  let total = 0
  const step = Math.max(1, Math.floor(h / 80))
  for (let y = 0; y < h; y += step) {
    const at = y * columns
    for (let x = 2; x < columns - 2; x += 2) {
      if (Math.abs(a[at + x] - b[at + x]) > 28) changed++
      total++
    }
  }
  return total > 0 && changed / total > 0.08
}

// Cache pairwise displacements on identical Frame objects so refine() and track()
// do not recompute the same adjacent pairs twice.
type PairCache = WeakMap<Uint8Array, WeakMap<Uint8Array, number | null>>

function cachedDisplacement(
  a: Uint8Array,
  b: Uint8Array,
  bounds: MatchBounds | undefined,
  cache?: PairCache
) {
  if (cache) {
    const hit = cache.get(a)?.get(b)
    if (hit !== undefined) return hit
  }
  const dy = displacement(a, b, bounds)
  if (cache) {
    let inner = cache.get(a)
    if (!inner) {
      inner = new WeakMap()
      cache.set(a, inner)
    }
    inner.set(b, dy)
  }
  return dy
}

// Bisect only genuine fast-scroll gaps. Skip transient 1-frame obstructions or
// bounces that can be bridged directly, and prioritize depth-1 probes across
// gaps so an intro animation cannot starve fast scrolling later in the video.
export async function refine(
  frames: Frame[],
  read: (time: number) => Promise<Frame>,
  options: RefineOptions = {}
) {
  const { signal, onProgress, budget: maxBudget = 24 } = options
  if (frames.length < 2) return [...frames]

  const bounds = options.bounds ?? detectSequenceBounds(frames)
  const cache: PairCache = options.cache ?? new WeakMap()
  const match = (a: Frame, b: Frame) =>
    cachedDisplacement(a.pixels, b.pixels, bounds, cache)

  interface Segment {
    a: Frame
    b: Frame
    depth: number
    matched: boolean
    skip: boolean
  }

  const n = frames.length - 1
  const matchedArr = new Array<boolean>(n)
  for (let i = 0; i < n; i++) {
    signal?.throwIfAborted()
    matchedArr[i] = match(frames[i], frames[i + 1]) !== null
  }

  // Mark intervals surrounding a transient single-frame obstruction or bounce
  // that can already be bridged directly by jumping over frames[i].
  const skipArr = new Array<boolean>(n).fill(false)
  for (let i = 1; i < frames.length - 1; i++) {
    if (!matchedArr[i - 1] && !matchedArr[i]) {
      signal?.throwIfAborted()
      if (match(frames[i - 1], frames[i + 1]) !== null) {
        skipArr[i - 1] = true
        skipArr[i] = true
      }
    }
  }

  let segments: Segment[] = []
  for (let i = 0; i < n; i++) {
    segments.push({
      a: frames[i],
      b: frames[i + 1],
      depth: 2,
      matched: matchedArr[i],
      skip: skipArr[i],
    })
  }

  let budget = maxBudget
  let spent = 0
  const report = () => onProgress?.(Math.min(1, spent / Math.max(1, maxBudget)))

  // Choose the next unmatched segment to refine:
  // 1) Highest remaining depth first (breadth-first: depth 2 before depth 1),
  // 2) Segments adjacent to an already-matched segment first (grow real scroll runs),
  // 3) If no segment has matched yet, spread probes evenly across the timeline
  //    instead of burning the entire budget linearly on an intro animation.
  const pickNext = (): number => {
    const candidates: number[] = []
    let maxDepth = 0
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i]
      if (!s.matched && !s.skip && s.depth > 0) {
        candidates.push(i)
        if (s.depth > maxDepth) maxDepth = s.depth
      }
    }
    if (!candidates.length) return -1

    const topDepth = candidates.filter((i) => segments[i].depth === maxDepth)
    const adjacent = topDepth.filter(
      (i) =>
        (i > 0 && segments[i - 1].matched) ||
        (i + 1 < segments.length && segments[i + 1].matched)
    )
    if (adjacent.length) return adjacent[0]

    // When refining depth 1 (second pass) with matched runs elsewhere, prefer
    // segments nearest to any matched run; otherwise pick the middle of the
    // largest unprobed cluster so probes distribute evenly across the video.
    let bestIdx = topDepth[Math.floor(topDepth.length / 2)]
    let bestDist = Infinity
    let hasMatched = false
    for (const i of topDepth) {
      let nearest = Infinity
      for (let j = 0; j < segments.length; j++) {
        if (segments[j].matched) {
          hasMatched = true
          const d = Math.abs(i - j)
          if (d < nearest) nearest = d
        }
      }
      if (hasMatched && nearest < bestDist) {
        bestDist = nearest
        bestIdx = i
      }
    }
    if (hasMatched) return bestIdx

    // No matched segments anywhere yet: pick the center of the longest contiguous
    // run of unprobed top-depth segments (binary-search style timeline coverage).
    let runStart = topDepth[0]
    let runLen = 1
    let longestStart = runStart
    let longestLen = 1
    for (let k = 1; k < topDepth.length; k++) {
      if (topDepth[k] === topDepth[k - 1] + 1) {
        runLen++
      } else {
        if (runLen > longestLen) {
          longestLen = runLen
          longestStart = runStart
        }
        runStart = topDepth[k]
        runLen = 1
      }
    }
    if (runLen > longestLen) {
      longestLen = runLen
      longestStart = runStart
    }
    return longestStart + Math.floor(longestLen / 2)
  }

  while (budget > 0) {
    signal?.throwIfAborted()
    const idx = pickNext()
    if (idx === -1) break
    const seg = segments[idx]
    budget--
    spent++
    const middle = await read((seg.a.time + seg.b.time) / 2)
    signal?.throwIfAborted()
    const leftOk = match(seg.a, middle) !== null
    const rightOk = match(middle, seg.b) !== null
    const nextDepth = seg.depth - 1
    segments.splice(
      idx,
      1,
      { a: seg.a, b: middle, depth: nextDepth, matched: leftOk, skip: false },
      { a: middle, b: seg.b, depth: nextDepth, matched: rightOk, skip: false }
    )
    report()
  }

  const result: Frame[] = [segments[0].a]
  for (const seg of segments) result.push(seg.b)
  return result
}

function estimateBaseInterval(frames: Frame[]) {
  if (frames.length < 3) return { monotonic: false, baseDt: 0, hasDense: false }
  const dts: number[] = []
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].time - frames[i - 1].time
    if (dt <= 0) return { monotonic: false, baseDt: 0, hasDense: false }
    dts.push(dt)
  }
  dts.sort((a, b) => a - b)
  const baseDt = dts[Math.floor((dts.length - 1) * 0.75)]
  const hasDense = dts[0] < baseDt * 0.75
  return { monotonic: true, baseDt, hasDense }
}

export function track(frames: Frame[], options: TrackOptions = {}) {
  const { signal, cache } = options
  const bounds = options.bounds ?? detectSequenceBounds(frames)
  const { monotonic, baseDt, hasDense } = estimateBaseInterval(frames)
  const runs: Anchor[][] = []
  let active: Anchor[] = []
  let missStart = -1
  let lastValidTime = -Infinity

  for (let i = 0; i < frames.length; i++) {
    signal?.throwIfAborted()
    const frame = frames[i]
    const previous = active.at(-1)
    if (previous) {
      const dy = cachedDisplacement(previous.pixels, frame.pixels, bounds, cache)
      if (dy !== null) {
        missStart = -1
        lastValidTime = frame.time
        const next = { ...frame, offset: previous.offset + dy }
        if (dy === 0) {
          // Keep the cleaner settled frame if an overlay/HUD suddenly appears
          // at the end of a completed scroll.
          if (
            active.length === 1 ||
            !hasSuddenOverlayChange(previous.pixels, frame.pixels)
          ) {
            active[active.length - 1] = next
          }
        } else {
          active.push(next)
        }
        continue
      }
      if (missStart === -1) missStart = i
      const missed = i - missStart + 1
      const withinTimeTolerance =
        monotonic &&
        hasDense &&
        missed < 10 &&
        frame.time - frames[missStart].time <= baseDt * 2.05
      if (missed < 3 || withinTimeTolerance) continue
      // Revisit the first skipped frame when looking for a new scene.
      i = missStart
    }
    active = [{ ...frames[i], offset: 0 }]
    runs.push(active)
    missStart = -1
    lastValidTime = frames[i].time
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
  const tailTime = Math.max(run.at(-1)!.time, run === runs.at(-1) ? lastValidTime : -Infinity)
  const lostTail = frames.at(-1)!.time - tailTime > 0.4
  const hasOtherScrollFragment = runs.some((r) => r !== run && distance(r) > 0)
  return { run, split: valid.length > 1 || lostTail || hasOtherScrollFragment }
}

// Fine-align two chosen keyframes around their accumulated offset difference
// to eliminate multi-frame rounding drift before cutting seams.
function refinePairShift(
  a: Anchor,
  b: Anchor,
  expected: number,
  bounds?: MatchBounds
) {
  const h = a.pixels.length / columns
  const base = bounds ?? defaultBounds(h)
  const span = base.bottom - base.top
  const maxShift = Math.min(Math.floor(h * 0.44), Math.floor(span * 0.72))
  if (expected > maxShift || expected < 0) return expected

  const full = detectHorizontalRange(
    a.pixels,
    b.pixels,
    h,
    base.top,
    base.bottom,
    base.left,
    base.right
  )
  const fineStep = Math.max(1, Math.floor(Math.max(16, span - expected) / 140))
  const lo = Math.max(0, expected - 10)
  const hi = Math.min(maxShift, expected + 10)
  let best = Infinity
  let bestD = expected
  for (let d = lo; d <= hi; d++) {
    const err = score(
      a.pixels,
      b.pixels,
      d,
      fineStep,
      full.left,
      full.right,
      base.top,
      base.bottom
    )
    if (err < best) {
      best = err
      bestD = d
    }
  }
  return best < 0.25 ? bestD : expected
}

// Use an interior seam rather than the edge of either view. Prefer
// quiet rows that agree in both images across a 3-row band, away from
// navigation bars and right-side floating controls.
export function seam(a: Anchor, b: Anchor, bounds?: MatchBounds) {
  const h = a.pixels.length / columns
  const shift = b.offset - a.offset
  const minY = bounds ? Math.max(1, bounds.top) : Math.floor(h * 0.23)
  const maxY = bounds
    ? Math.min(h - 2, bounds.bottom - 2)
    : Math.floor(h * 0.81)
  const lo = Math.max(1, minY)
  const hi = Math.min(h - 2 - shift, maxY - shift)
  if (hi < lo) {
    const fallback = Math.max(0, Math.min(h - 1 - shift, Math.round((lo + hi) / 2)))
    return b.offset + fallback
  }

  const mid = Math.round((lo + hi) / 2)
  const xStart = bounds ? Math.max(1, bounds.left) : 1
  const xEnd = bounds ? Math.min(columns - 1, bounds.right) : DEFAULT_RIGHT
  let best = Infinity
  let row = mid
  // Moving the seam down keeps more of the earlier frame. Penalize
  // extended differences in the thumbnail strip, where images often
  // fade in as the list scrolls. Ignore small compression differences.
  let stale = 0
  for (let y = lo; y <= hi; y++) {
    let cost = (Math.abs(y - mid) / h) * 300
    let changed = 0
    for (let x = xStart; x < xEnd; x++) {
      const p = y * columns + x
      const pa = p + shift * columns
      const diff = Math.abs(a.pixels[pa] - b.pixels[p])
      if (x < 13 && diff > 24) changed++
      cost += diff
      cost +=
        (Math.abs(a.pixels[pa - columns] - b.pixels[p - columns]) +
          Math.abs(a.pixels[pa + columns] - b.pixels[p + columns])) *
        0.25
      cost +=
        (Math.abs(b.pixels[p] - b.pixels[p - columns]) +
          Math.abs(b.pixels[p + columns] - b.pixels[p])) *
        0.2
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
  const bounds = detectSequenceBounds(run)
  const selectedIdx = [0]
  for (let i = 1; i < run.length - 1; i++) {
    if (run[i + 1].offset - run[selectedIdx.at(-1)!].offset > h * 0.31) {
      selectedIdx.push(i)
    }
  }
  selectedIdx.push(run.length - 1)

  // Drop a nearly-redundant penultimate key if the tail still fits comfortably
  // within a single step from the key before it.
  if (
    selectedIdx.length >= 3 &&
    run[selectedIdx.at(-1)!].offset - run[selectedIdx.at(-2)!].offset < h * 0.04 &&
    run[selectedIdx.at(-1)!].offset - run[selectedIdx.at(-3)!].offset <= h * 0.36
  ) {
    selectedIdx.splice(selectedIdx.length - 2, 1)
  }

  // Re-align non-adjacent keyframes directly to remove accumulated drift.
  const keys: Anchor[] = [{ ...run[selectedIdx[0]], offset: 0 }]
  for (let k = 1; k < selectedIdx.length; k++) {
    const prevIdx = selectedIdx[k - 1]
    const currIdx = selectedIdx[k]
    const rawShift = run[currIdx].offset - run[prevIdx].offset
    const prevKey = keys[k - 1]
    const shift =
      currIdx - prevIdx > 1
        ? refinePairShift(prevKey, run[currIdx], rawShift, bounds)
        : rawShift
    keys.push({ ...run[currIdx], offset: prevKey.offset + shift })
  }

  // Iteratively build monotonic cuts; if a key gets clamped out completely,
  // drop it and recompute the seam directly between its surviving neighbors.
  let activeKeys = keys
  let cuts: number[] = []
  while (true) {
    cuts = [0]
    let dropped = -1
    for (let i = 1; i < activeKeys.length; i++) {
      const nextCut = seam(activeKeys[i - 1], activeKeys[i], bounds)
      if (nextCut <= cuts[i - 1] && i < activeKeys.length - 1) {
        dropped = i
        break
      }
      cuts.push(Math.max(cuts[i - 1], nextCut))
    }
    if (dropped !== -1 && activeKeys.length > 2) {
      activeKeys = activeKeys.filter((_, idx) => idx !== dropped)
      continue
    }
    break
  }
  cuts.push(activeKeys.at(-1)!.offset + h)

  return activeKeys
    .map(({ time, offset }, i) => ({
      time,
      source: cuts[i] - offset,
      start: cuts[i],
      end: cuts[i + 1],
    }))
    .filter((slice) => slice.end > slice.start)
}

// Run refine -> track -> plan while sharing pairwise displacement cache and
// detected sequence bounds so adjacent pairs are never matched twice.
export async function analyze(
  frames: Frame[],
  read: (time: number) => Promise<Frame>,
  options: RefineOptions = {}
): Promise<{ slices: Slice[]; split: boolean }> {
  const bounds = options.bounds ?? detectSequenceBounds(frames)
  const cache: PairCache = options.cache ?? new WeakMap()
  const refined = await refine(frames, read, {
    ...options,
    bounds,
    cache,
  })
  options.signal?.throwIfAborted()
  const { run, split } = track(refined, {
    signal: options.signal,
    bounds,
    cache,
  })
  options.signal?.throwIfAborted()
  const slices = plan(run)
  return { slices, split }
}
