// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  GenerateDocumentUploadUrlUseCase,
  DOCUMENT_MAX_BYTES,
} from '@/application/document/generate-document-upload-url.usecase'
import { ConflictError, ValidationError } from '@/domain/errors'

const UUID_KEY = /^para\/TC\/Projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-a\.pdf$/
// What the folder listing answers: display names, as the adapter strips the uuid.
let listed: { name: string; isDir: boolean }[] = []
const port = {
  listDocuments: jest.fn(async () => listed),
  generateUploadPolicy: jest.fn(async (key: string) => ({ url: 'https://storage.test/bucket', fields: { key }, key })),
}
const useCase = new GenerateDocumentUploadUrlUseCase(port as never)
const run = (fileName: string, pathPrefix: string, contentType?: string) =>
  useCase.execute({ fileName, pathPrefix, htxCode: 'TC', contentType })

beforeEach(() => { listed = []; jest.clearAllMocks() })

test('an upload whose name is already listed in the folder is refused with 409 DOCUMENT_EXISTS and nothing is signed', async () => {
  listed = [{ name: 'a.pdf', isDir: false }]
  const refused = run('a.pdf', 'para/TC/Projects/')
  await expect(refused).rejects.toBeInstanceOf(ConflictError)
  await expect(refused).rejects.toMatchObject({ code: 'DOCUMENT_EXISTS' })
  expect(port.listDocuments).toHaveBeenCalledWith('para/TC/Projects/')
  expect(port.generateUploadPolicy).not.toHaveBeenCalled()
})

test('the name check uses the sanitised name, so a different spelling of a stored name is refused too', async () => {
  listed = [{ name: 'a_b.pdf', isDir: false }]
  await expect(run('a b.pdf', 'para/TC/Projects/')).rejects.toBeInstanceOf(ConflictError)
})

test('a folder with the same name does not count as a document of that name', async () => {
  listed = [{ name: 'a.pdf', isDir: true }]
  await expect(run('a.pdf', 'para/TC/Projects/')).resolves.toBeDefined()
})

test('two uploads of the same name get different keys, and both are signed for a uuid key that ends in the name', async () => {
  const one = await run('a.pdf', 'para/TC/Projects/')
  const two = await run('a.pdf', 'para/TC/Projects/')
  expect(one.key).toMatch(UUID_KEY)
  expect(two.key).toMatch(UUID_KEY)
  expect(one.key).not.toBe(two.key)
})

test('the grant is a POST policy locked to the unique key, the declared type and the size cap, for 900 seconds', async () => {
  const grant = await run('a.pdf', 'para/TC/Projects/', 'application/pdf')
  expect(port.generateUploadPolicy).toHaveBeenCalledWith(grant.key, { contentType: 'application/pdf', maxBytes: DOCUMENT_MAX_BYTES, expiresIn: 900 })
  expect(grant).toEqual({ uploadUrl: 'https://storage.test/bucket', fields: { key: grant.key }, key: grant.key, expiresIn: 900 })
})

test('a missing content type is locked as application/octet-stream', async () => {
  await run('a.pdf', 'para/TC/Projects/')
  expect(port.generateUploadPolicy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ contentType: 'application/octet-stream' }))
})

test.each(['text/html', 'image/svg+xml', 'application/javascript'])('%s is refused with a ValidationError before a policy is signed', async (type) => {
  await expect(run('a.pdf', 'para/TC/Projects/', type)).rejects.toBeInstanceOf(ValidationError)
  expect(port.generateUploadPolicy).not.toHaveBeenCalled()
})

test('the folder marker keeps its exact key and is never refused as a duplicate', async () => {
  listed = [{ name: 'Docs', isDir: true }]
  const grant = await run('.folder', 'para/TC/Projects/Docs/', 'application/x-directory')
  expect(grant.key).toBe('para/TC/Projects/Docs/.folder')
  expect(port.listDocuments).not.toHaveBeenCalled()
})
