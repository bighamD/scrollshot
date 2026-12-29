import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  analyze,
  columns,
  displacement,
  plan,
  track,
  refine,
  seam,
} from '../src/lib/match.ts'
const h = 480
// Fixed top and bottom bars, deterministic textured content between them.
function screen(dy, seed = 0, block = 4) {
  const pixels = Uint8Array.from({ length: h * columns }, (_, i) => {
    const y = Math.floor(i / columns)
    if (y < 90 || y >= 430) return 248
    const row = Math.floor((y + dy) / block)
    return (
      Math.floor(
        Math.sin((row * columns + (i % columns) + seed) * 12.9898) * 43758.5453
      ) & 255
    )
  })
  return { pixels, time: dy }
}
test('keeps exact vertical offsets for fine detail', () => {
  assert.equal(
    displacement(screen(0, 0, 1).pixels, screen(65, 0, 1).pixels),
    65
  )
})
test('ignores opening animation, duplicates, bounce and temporary obstruction', () => {
  const { run, split } = track([
    screen(0, 600),
    screen(0, 310),
    screen(0, 77),
    screen(0),
    screen(0),
    screen(60),
    screen(52),
    screen(0, 200),
    screen(121),
    screen(213),
  ])
  assert.equal(split, false)
  assert.deepEqual(
    run.map((f) => f.offset),
    [0, 60, 121, 213]
  )
})
test('does not invent a long image from stationary or blank footage', () => {
  const blank = { pixels: new Uint8Array(h * columns), time: 0 }
  for (const item of [blank, screen(0)])
    assert.throws(() => track([item, item, item, item]), /连续滚动/)
})
test('selects the longest uninterrupted scene and signals the split', () => {
  const { run, split } = track([
    screen(0, 999),
    screen(52, 999),
    screen(0),
    screen(75),
    screen(155),
  ])
  assert.ok(split)
  assert.equal(run.at(-1).offset, 155)
})
test('every row has a source in bounds and seams have no gaps', () => {
  const { run } = track(Array.from({ length: 12 }, (_, i) => screen(71 * i)))
  const segments = plan(run)
  let next = 0
  for (const s of segments) {
    assert.equal(s.start, next)
    assert.equal(s.start, s.source + s.time)
    assert.ok(s.source >= 0 && s.source + s.end - s.start <= h)
    next = s.end
  }
  assert.equal(next, h + 71 * 11)
})

test('fast flick and loading thumbnails still reach the final stationary order', async () => {
  const read = async (time) => {
    const offset = Math.min(720, Math.round(time * 10) * 180)
    const { pixels } = screen(offset)
    // A thumbnail strip occupying the left quarter fades in as the list moves.
    if (time >= 0.2) {
      for (let y = 90; y < 430; y++) {
        pixels.fill(250, y * columns, y * columns + 13)
      }
    }
    return { time, pixels }
  }
  const sparse = await Promise.all([0, 0.2, 0.4, 0.6, 0.8].map(read))
  const { run, split } = track(await refine(sparse, read))
  assert.equal(run.at(-1).offset, 720)
  assert.equal(run.at(-1).time, 0.8)
  assert.equal(split, false)
})
test('reports a lost tail even when the second screen is stationary', () => {
  const frames = [
    screen(0),
    screen(90),
    screen(150),
    screen(0, 322),
    screen(0, 322),
    screen(0, 322),
    screen(0, 322),
  ]
  const { split } = track(frames.map((f, i) => ({ ...f, time: i * 0.2 })))
  assert.equal(split, true)
})
test('a loading image does not drown out stationary text alignment', () => {
  const a = screen(0),
    b = screen(120)
  for (let y = 90; y < 430; y++) {
    a.pixels.fill(0, y * columns, y * columns + 14)
    b.pixels.fill(255, y * columns, y * columns + 14)
  }
  assert.equal(displacement(a.pixels, b.pixels), 120)
})
test('places the seam above a thumbnail that fades into view', () => {
  const a = { ...screen(0), offset: 0 },
    b = { ...screen(120), offset: 120 }
  for (let y = 140; y < 205; y++)
    a.pixels.fill(250, (y + 120) * columns, (y + 120) * columns + 13)
  assert.ok(seam(a, b) < 260)
})

test('refine + track bridges brief obstructions and small bounces without splitting', async () => {
  const readOccluded = async (t) => {
    const dy = Math.round(t * 300)
    if (t >= 0.54 && t <= 0.72) return { ...screen(0, 777), time: t }
    return { ...screen(dy), time: t }
  }
  const sparseOcc = await Promise.all(
    [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2].map(readOccluded)
  )
  const occ = track(await refine(sparseOcc, readOccluded))
  assert.equal(occ.split, false)
  assert.equal(occ.run.at(-1).offset, 360)

  const readBounce = async (t) => {
    const dy =
      t <= 0.4
        ? Math.round(t * 300)
        : t <= 0.65
          ? 105
          : Math.round((t - 0.25) * 300)
    return { ...screen(dy), time: t }
  }
  const sparseBounce = await Promise.all(
    [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4].map(readBounce)
  )
  const bounced = track(await refine(sparseBounce, readBounce))
  assert.equal(bounced.split, false)
  assert.equal(bounced.run.at(-1).offset, 345)
})

test('intro animation does not starve fast scrolling later in the video', async () => {
  const read = async (t) => {
    if (t < 2.0) return { ...screen(0, Math.round(t * 1000)), time: t }
    return { ...screen(Math.round((t - 2.0) * 1500)), time: t }
  }
  const times = Array.from({ length: 16 }, (_, i) => +(i * 0.2).toFixed(2))
  const sparse = await Promise.all(times.map(read))
  const { run, split } = track(await refine(sparse, read))
  assert.equal(split, false)
  assert.equal(run.at(-1).offset, 1500)
})

test('vertical borders and pillarboxed blank margins do not cause false zero or blank rejection', () => {
  const card = (dy) => {
    const pixels = Uint8Array.from({ length: h * columns }, (_, i) => {
      const x = i % columns
      if (x < 6 || x >= 42) return 220
      if (x === 6 || x === 41) return 180
      return 250
    })
    for (let row = 0; row < 4; row++) {
      const barY = 160 + row * 50 - dy
      if (barY >= 0 && barY < h - 4) {
        for (let k = 0; k < 4; k++)
          pixels.fill(80, (barY + k) * columns + 12, (barY + k) * columns + 36)
      }
    }
    return pixels
  }
  assert.equal(displacement(card(0), card(80)), 80)

  const letterbox = (dy) => {
    const pixels = new Uint8Array(h * columns)
    for (let y = 0; y < h; y++) {
      for (let x = 14; x < 34; x++) {
        const row = Math.floor((y + dy) / 4)
        pixels[y * columns + x] =
          Math.floor(
            Math.sin((row * columns + x) * 12.9898) * 43758.5453
          ) & 255
      }
    }
    return pixels
  }
  assert.equal(displacement(letterbox(0), letterbox(90)), 90)
})

test('handles tall fixed headers/footers and very short video heights', () => {
  const tallBars = (dy) => {
    const pixels = new Uint8Array(h * columns).fill(250)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < columns; x++) {
        if (y < Math.floor(h * 0.26) || y >= Math.floor(h * 0.8)) {
          if (y % 18 < 6 && x > 4 && x < 42 && x % 7 < 4)
            pixels[y * columns + x] = 60
        } else {
          const gy = y + dy
          const cardY = gy % 70
          const cardId = Math.floor(gy / 70)
          if ((cardY >= 12 && cardY < 20) || (cardY >= 30 && cardY < 38)) {
            const hash = ((cardId * 31 + x * 17 + cardY) * 2654435761) >>> 24
            if (x > 4 && x < 38 && hash > 140) pixels[y * columns + x] = 40
          }
        }
      }
    }
    return pixels
  }
  assert.equal(displacement(tallBars(0), tallBars(60)), 60)
  assert.equal(displacement(tallBars(0), tallBars(120)), 120)
  assert.equal(displacement(tallBars(0), tallBars(180)), 180)

  const hTiny = 120
  const tiny = (dy) =>
    Uint8Array.from({ length: hTiny * columns }, (_, i) => {
      const y = Math.floor(i / columns)
      const x = i % columns
      const row = Math.floor((y + dy) / 2)
      return (
        Math.floor(Math.sin((row * columns + x) * 12.9898) * 43758.5453) & 255
      )
    })
  assert.equal(displacement(tiny(0), tiny(45)), 45)
})

test('plan corrects accumulated rounding drift between non-adjacent keyframes', () => {
  const makeFrame = (dy) =>
    Uint8Array.from({ length: h * columns }, (_, i) => {
      const y = Math.floor(i / columns)
      const x = i % columns
      return ((Math.floor((y + dy) / 2) * 31 + x * 17) * 19) & 255
    })
  const anchors = Array.from({ length: 11 }, (_, i) => ({
    pixels: makeFrame(Math.round(i * 15.4)),
    time: i * 0.2,
    offset: i * 15,
  }))
  const segments = plan(anchors)
  assert.equal(segments.at(-1).end, h + 154)
})

test('analyze honors AbortSignal and keeps settled end frame when a HUD pops up', async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () =>
      analyze([screen(0), screen(60)], async (t) => screen(t), {
        signal: controller.signal,
      }),
    /Abort/
  )

  const cleanEnd = { ...screen(120), time: 0.6 }
  const hudEnd = {
    pixels: Uint8Array.from(cleanEnd.pixels),
    time: 0.8,
  }
  // Simulate a recording stop HUD covering top 18% of the final frame.
  hudEnd.pixels.fill(20, 0, Math.floor(h * 0.18) * columns)
  const { run, split } = track([
    { ...screen(0), time: 0 },
    { ...screen(60), time: 0.2 },
    cleanEnd,
    hudEnd,
  ])
  assert.equal(split, false)
  assert.equal(run.at(-1).time, 0.6)
})
