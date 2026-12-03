// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import manifest from './seed-template-manifest.json'
import { documentDisplayName } from '@/domain/document/document-key'

const HASHES: Readonly<Record<string, string>> = manifest

/**
 * The path `./dxos para seed` gives a template inside a cooperative, without its uuid: `Resources/<folder>/<name>`. Null for a key
 * outside the four folders. The manifest is rebuilt from docs/templates/para-tea-cooperative; a test fails when it is stale.
 */
export function seedPathOf(key: string, htxCode: string): string | null {
  const root = `para/${htxCode}/`
  if (!key.startsWith(root)) return null
  const segments = key.slice(root.length).split('/')
  const name = segments.pop()
  return name ? [...segments, documentDisplayName(name)].join('/') : null
}

/** A seed template is matched by path and by sha256, so a file someone edited, or put at another path, is not one (design 4.3). */
export function isSeedTemplate(path: string | null, sha256: string): boolean {
  return path !== null && HASHES[path] === sha256
}
