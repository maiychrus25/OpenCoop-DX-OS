// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { HpdiRadar } from '@/components/features/assessment/HpdiRadar'

const CENTER = 130
const RADIUS = 80

/** The shape's vertices as fractions of each axis ceiling, read back from the drawn points (clockwise: H, D, I, P). */
const drawnFractions = (container: HTMLElement) => {
  const shape = container.querySelector('polygon[class*="radarShape"]') as SVGPolygonElement
  return shape.getAttribute('points')!.split(' ').map(pair => {
    const [x, y] = pair.split(',').map(Number)
    return Math.hypot(x - CENTER, y - CENTER) / RADIUS
  })
}
/** The same fractions in canonical order H, P, D, I. */
const canonical = (clockwise: number[]) => {
  const [h, d, i, p] = clockwise
  return [h, p, d, i]
}

describe('HpdiRadar', () => {
  it('draws the HP01 radii: H 0.901, P 0.33, D 0, I 0', () => {
    const { container } = render(<HpdiRadar radii={{ H: 0.901, P: 0.33, D: 0, I: 0 }} scores={{ H: 90.1, P: 10, D: 0, I: 0 }} />)
    const drawn = canonical(drawnFractions(container))
    expect(drawn[0]).toBeCloseTo(0.901, 6)
    expect(drawn[1]).toBeCloseTo(0.33, 6)
    expect(drawn[2]).toBeCloseTo(0, 6)
    expect(drawn[3]).toBeCloseTo(0, 6)
  })

  it('draws GC30 (H10/P30/D30/I30) at radii [0.1, 1, 1, 1]', () => {
    const { container } = render(<HpdiRadar radii={{ H: 0.1, P: 1, D: 1, I: 1 }} scores={{ H: 10, P: 30, D: 30, I: 30 }} />)
    const drawn = canonical(drawnFractions(container))
    expect(drawn.map(value => Number(value.toFixed(6)))).toEqual([0.1, 1, 1, 1])
  })

  it('draws the clockwise vertices from the top: H, D, I, P', () => {
    const { container } = render(<HpdiRadar radii={{ H: 1, P: 0.5, D: 0, I: 0 }} scores={{ H: 100, P: 15, D: 0, I: 0 }} />)
    const shape = container.querySelector('polygon[class*="radarShape"]') as SVGPolygonElement
    // H top at full radius, D right and I bottom at the centre, P left at half radius.
    expect(shape.getAttribute('points')).toBe(`${CENTER},${CENTER - RADIUS} ${CENTER},${CENTER} ${CENTER},${CENTER} ${CENTER - RADIUS / 2},${CENTER}`)
  })

  it('draws an out-of-range value as given, without clamping it', () => {
    const { container } = render(<HpdiRadar radii={{ H: 1.5, P: 0, D: 0, I: 0 }} scores={{ H: 150, P: 0, D: 0, I: 0 }} />)
    expect(canonical(drawnFractions(container))[0]).toBeCloseTo(1.5, 6)
  })

  it('names the radar with the real numbers in the canonical order, with the same wording as the legend', () => {
    render(<HpdiRadar radii={{ H: 0.6, P: 0.667, D: 0.333, I: 0.333 }} scores={{ H: 60, P: 20, D: 10, I: 10 }} />)
    const label = 'Radar HPDI-Mini: H: 60 (trục tối đa 100), P: 20 (trục tối đa 30), D: 10 (trục tối đa 30), I: 10 (trục tối đa 30)'
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument()
    const legend = screen.getByRole('list', { name: 'Điểm HPDI-Mini theo trục' })
    expect(Array.from(legend.querySelectorAll('li')).map(item => item.textContent)).toEqual([
      'H: 60 (trục tối đa 100)', 'P: 20 (trục tối đa 30)', 'D: 10 (trục tối đa 30)', 'I: 10 (trục tối đa 30)',
    ])
  })
})
