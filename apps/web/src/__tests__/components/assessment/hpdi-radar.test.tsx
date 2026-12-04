// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { HpdiRadar } from '@/components/features/assessment/HpdiRadar'

const CENTER = 130
const RADIUS = 80

describe('HpdiRadar', () => {
  it('puts every vertex of a full score on the outer ring', () => {
    const { container } = render(<HpdiRadar radii={{ H: 1, P: 1, D: 1, I: 1 }} scores={{ H: 100, P: 30, D: 30, I: 30 }} />)
    const shape = container.querySelector('polygon[class*="radarShape"]') as SVGPolygonElement
    const points = shape.getAttribute('points')!.split(' ').map(pair => pair.split(',').map(Number))
    expect(points).toHaveLength(4)
    for (const [x, y] of points) {
      expect(Math.hypot(x - CENTER, y - CENTER)).toBeCloseTo(RADIUS, 6)
    }
  })

  it('draws the vertices clockwise from the top: H, D, I, P', () => {
    const { container } = render(<HpdiRadar radii={{ H: 1, P: 0.5, D: 0, I: 0 }} scores={{ H: 100, P: 15, D: 0, I: 0 }} />)
    const shape = container.querySelector('polygon[class*="radarShape"]') as SVGPolygonElement
    // H top at full radius, D right and I bottom at the centre, P left at half radius.
    expect(shape.getAttribute('points')).toBe(`${CENTER},${CENTER - RADIUS} ${CENTER},${CENTER} ${CENTER},${CENTER} ${CENTER - RADIUS / 2},${CENTER}`)
  })

  it('names the radar with the real numbers and shows them in a visible legend', () => {
    render(<HpdiRadar radii={{ H: 0.6, P: 1 / 3, D: 1, I: 1 }} scores={{ H: 60, P: 10, D: 30, I: 30 }} />)
    expect(screen.getByRole('img', { name: 'Radar HPDI-Mini: H 60 trên 100, D 30 trên 30, I 30 trên 30, P 10 trên 30' })).toBeInTheDocument()
    const legend = screen.getByRole('list', { name: 'Điểm HPDI-Mini theo trục' })
    expect(legend).toHaveTextContent('H: 60 (trục tối đa 100)')
    expect(legend).toHaveTextContent('P: 10 (trục tối đa 30)')
  })
})
