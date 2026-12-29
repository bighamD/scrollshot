import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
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
