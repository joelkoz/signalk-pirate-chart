// Where a chart is really drawn, as opposed to the box around it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawnAt, drawnIn } from '../src/shared/coverage'
import type { Block } from '../src/shared/grid'

// Two blocks at zoom 12 around lon 0, with the block between them missing (0.088 degrees each).
const gap = { blocks: [[2047, 2047], [2049, 2047]] as Block[], snapZoom: 12, minzoom: 10, maxzoom: 14 }

test('a point in a gap between blocks is not on the chart', () => {
  for (const zoom of [12, 14, 17]) {
    const on = drawnAt(gap, zoom)
    assert.equal(on([-0.04, 0.04]), true)
    assert.equal(on([0.04, 0.04]), false)
    assert.equal(on([0.13, 0.04]), true)
  }
})

test('zoomed out, the overview tiles fill the gap, as they are drawn', () => {
  assert.equal(drawnAt(gap, 11)([0.04, 0.04]), true)
  assert.equal(drawnAt(gap, 5)([0.04, 0.04]), true)
})

test('a view inside the gap shows none of the chart', () => {
  assert.equal(drawnIn(gap, 14, [0.02, 0.02, 0.06, 0.06]), false)
  assert.equal(drawnIn(gap, 14, [0.02, 0.02, 0.1, 0.06]), true)
  // A view across the antimeridian, with a chart just west of it.
  const edge = { ...gap, blocks: [[4095, 2047]] as Block[] }
  assert.equal(drawnIn(edge, 14, [179.95, 0.02, -179.9, 0.06]), true)
  assert.equal(drawnAt(edge, 14)([-180.01, 0.04]), true)
})
