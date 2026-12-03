// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { readFileSync } from 'fs'
import { join } from 'path'
import { DEMO_BAND_HEIGHT } from '@/components/layout/WorkspaceShell/workspace-prefs'

// The shell's band height lives in two places: DEMO_BAND_HEIGHT (JS layout) and the CSS
// band height with its offset variable. This pins them together.
const css = readFileSync(
  join(__dirname, '..', '..', 'components', 'layout', 'WorkspaceShell', 'WorkspaceShell.module.css'),
  'utf8',
)

describe('Workspace demo band height', () => {
  it('matches the band height in the shell CSS', () => {
    const bandHeight = /\.demoBand \{[^}]*?\bheight: (\d+)px/.exec(css)?.[1]
    const offset = /\.desktopRoot\[data-demo='true'\] \{\s*--ws-band-offset: (\d+)px/.exec(css)?.[1]

    expect(bandHeight).toBeDefined()
    expect(offset).toBeDefined()
    expect(Number(bandHeight)).toBe(DEMO_BAND_HEIGHT)
    expect(Number(offset)).toBe(DEMO_BAND_HEIGHT)
  })
})
