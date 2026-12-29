import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampSeekTime, computeCropRect } from '../src/lib/video-utils.ts'

test('clampSeekTime stays inside duration and seekable end bounds', () => {
  assert.equal(clampSeekTime(12, 10), 9.99)
  assert.equal(clampSeekTime(-1, 10), 0)
  const seekable = {
    length: 1,
    start: () => 0.05,
    end: () => 9.8,
  }
  assert.equal(clampSeekTime(0.01, 10, seekable), 0.05)
  assert.ok(Math.abs(clampSeekTime(9.95, 10, seekable) - 9.79) < 1e-9)
  assert.equal(clampSeekTime(4.2, 10, seekable), 4.2)
})

test('computeCropRect validates non-empty dimensions and rounds offsets', () => {
  assert.deepEqual(computeCropRect(1000, 2000, 10.4, 20.6, 18), {
    top: 10,
    bottom: 21,
    side: 18,
    width: 964,
    height: 1969,
  })
  assert.throws(() => computeCropRect(100, 200, 120, 80, 0), /裁剪尺寸无效/)
  assert.throws(() => computeCropRect(100, 200, 0, 0, 50), /裁剪尺寸无效/)
})
