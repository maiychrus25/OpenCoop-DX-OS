// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type Obj = { text?: string; dir?: true; size?: number; at?: string }

/** A bucket of keys: a key ending in `/` is a folder. Listing is one level, as the MinIO adapter does it. */
export function bucket(objects: Record<string, Obj>) {
  const listDocuments = jest.fn(async (prefix: string) =>
    Object.entries(objects)
      .filter(([key]) => key.startsWith(prefix) && key !== prefix)
      .flatMap(([key, o]) => {
        const rest = key.slice(prefix.length)
        const slash = rest.indexOf('/')
        if (slash === -1) return [{ name: rest, size: o.size ?? 10, uploadDate: new Date(o.at ?? '2026-11-01'), key, isDir: false }]
        const dir = `${prefix}${rest.slice(0, slash + 1)}`
        return [{ name: rest.slice(0, slash), size: 0, uploadDate: new Date('2026-11-01'), key: dir, isDir: true }]
      })
      .filter((item, i, all) => all.findIndex((x) => x.key === item.key) === i),
  )
  const getDocumentContent = jest.fn(async (key: string) => objects[key]?.text ?? '')
  return { listDocuments, getDocumentContent }
}
