/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'

const presignedPostPolicy = jest.fn(async () => ({ postURL: 'https://files.example/agrimarket-private', formData: { key: 'k', policy: 'p' } }))
jest.mock('minio', () => ({
  ...jest.requireActual('minio'),
  Client: jest.fn(() => ({ bucketExists: jest.fn().mockResolvedValue(true), presignedPostPolicy })),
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
  const remaining = Date.parse(policy.expiration) - Date.now()
  expect(remaining).toBeGreaterThan(890_000)
  expect(remaining).toBeLessThanOrEqual(900_000)
  expect(grant).toEqual({ url: 'https://files.example/agrimarket-private', fields: { key: 'k', policy: 'p' }, key: 'para/TC/Projects/a.pdf' })
})

test('a size of 0 only is a policy range 0..0 (the folder marker)', async () => {
  await new MinioDocumentAdapter().generateUploadPolicy('para/TC/Projects/Docs/.folder', { contentType: 'application/x-directory', maxBytes: 0, expiresIn: 900 })
  const policy = (presignedPostPolicy.mock.calls.at(-1) as unknown as [{ policy: { conditions: unknown[] } }])[0].policy
  expect(policy.conditions).toContainEqual(['content-length-range', 0, 0])
})
