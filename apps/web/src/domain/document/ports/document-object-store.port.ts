// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type ScanStatus = 'clean' | 'pending' | 'quarantined'

/** The object storage as the lifecycle uses it: nothing here deletes or overwrites an object. */
export interface DocumentObjectStore {
  stat(key: string): Promise<{ etag: string; size: number; contentType: string } | null>
  download(key: string): Promise<Buffer>
  /** Copies on the server; the target key never exists before (each version has a new key). */
  copy(fromKey: string, toKey: string): Promise<void>
  uploadPolicy(key: string, options: { contentType: string; maxBytes: number; expiresIn: number }): Promise<{ url: string; fields: Record<string, string>; key: string }>
  downloadUrl(key: string, expiresIn: number): Promise<string>
  /** The verdict of dxos-scanner for the object as it is now (the etag it has). */
  scanStatus(key: string): Promise<ScanStatus>
}

/** The one scan rule: only an object the scanner found clean (as it is now) is served or read. */
export async function isScanClean(store: Pick<DocumentObjectStore, 'scanStatus'>, key: string): Promise<boolean> {
  return (await store.scanStatus(key)) === 'clean'
}
