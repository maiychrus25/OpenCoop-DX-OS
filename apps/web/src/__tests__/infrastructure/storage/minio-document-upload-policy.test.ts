/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'

const presignedPostPolicy = jest.fn(async () => ({ postURL: 'https://files.example/agrimarket-private', formData: { key: 'k', policy: 'p' } }))
const statObject = jest.fn()
jest.mock('minio', () => ({
  ...jest.requireActual('minio'),
  Client: jest.fn(() => ({ bucketExists: jest.fn().mockResolvedValue(true), presignedPostPolicy, statObject })),
}))

test('the upload policy binds bucket, key, content type and size, and expires with the lifetime', async () => {
  const grant = await new MinioDocumentAdapter().generateUploadPolicy('para/TC/Projects/a.pdf', { contentType: 'application/pdf', maxBytes: 1000, expiresIn: 900 })
  const policy = (presignedPostPolicy.mock.calls[0] as unknown as [{ policy: { conditions: unknown[]; expiration: string } }])[0].policy
  expect(policy.conditions).toEqual(expect.arrayContaining([
    ['eq', '$bucket', 'agrimarket-private'],
    ['eq', '$key', 'para/TC/Projects/a.pdf'],
    ['eq', '$Content-Type', 'application/pdf'],
    ['content-length-range', 0, 1000],
  ]))
  expect(Date.parse(policy.expiration) - Date.now()).toBeLessThanOrEqual(900_000)
  expect(grant).toEqual({ url: 'https://files.example/agrimarket-private', fields: { key: 'k', policy: 'p' }, key: 'para/TC/Projects/a.pdf' })
})

test('documentExists is true for a stored object and false when it is not in the bucket', async () => {
  statObject.mockResolvedValueOnce({ etag: 'e', lastModified: new Date(), size: 1, metaData: {} })
  expect(await new MinioDocumentAdapter().documentExists('para/TC/Projects/a.pdf')).toBe(true)
  statObject.mockRejectedValueOnce(Object.assign(new Error('nope'), { code: 'NotFound' }))
  expect(await new MinioDocumentAdapter().documentExists('para/TC/Projects/b.pdf')).toBe(false)
})
