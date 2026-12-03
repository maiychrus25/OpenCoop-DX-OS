// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** The `<uuid>-name` of an upload key (journal photos, certificates and documents): a full lowercase uuid, a dash, and a name. */
const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(?=.)/

/** The folder marker the "new folder" button writes; its key stays exact. */
export const FOLDER_MARKER = '.folder'

/**
 * The name a person sees for a stored file: the key's last segment without its leading uuid. A key stored before documents got a
 * uuid keeps its name; a name that merely starts like a uuid and was uploaded before is shown without that start.
 */
export function documentDisplayName(name: string): string {
  return name.replace(UUID_PREFIX, '')
}
