// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// One full-page PNG per visited state of a Wave 6 layout spec, for the CI job "Wave 6 Layout Screens" (artifact w6-layout-screens).
// The file is named <spec>-<state>-<width>-<theme>.png; width and theme are read from the page, so a spec only names itself and the state.
import type { Page } from '@playwright/test'
import { join } from 'node:path'

export async function shootLayout(page: Page, spec: string, state: string) {
  const width = page.viewportSize()?.width ?? 0
  const theme = (await page.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches)) ? 'dark' : 'light'
  // Relative to apps/web, where the specs run; Playwright empties test-results at the start of a run, so the eight specs run in one run.
  await page.screenshot({ path: join(process.cwd(), 'test-results', 'w6-layout', `${spec}-${state}-${width}-${theme}.png`), fullPage: true })
}
