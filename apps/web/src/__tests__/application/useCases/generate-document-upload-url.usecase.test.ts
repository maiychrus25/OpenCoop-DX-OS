// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  GenerateDocumentUploadUrlUseCase,
  DocumentAlreadyExistsError,
  DOCUMENT_MAX_BYTES,
} from '@/application/document/generate-document-upload-url.usecase'

const stored = new Set<string>()
const port = {
  documentExists: jest.fn(async (key: string) => stored.has(key)),
  generateUploadPolicy: jest.fn(async (key: string) => ({ url: 'https://storage.test/bucket', fields: { key }, key })),
}
const useCase = new GenerateDocumentUploadUrlUseCase(port as never)
const run = (fileName: string, pathPrefix: string, contentType?: string) =>
  useCase.execute({ fileName, pathPrefix, htxCode: 'TC', contentType })

beforeEach(() => { stored.clear(); jest.clearAllMocks() })

test('an upload whose name is already in the folder is refused and nothing is signed', async () => {
  stored.add('para/TC/Projects/a.pdf')
  await expect(run('a.pdf', 'para/TC/Projects/')).rejects.toBeInstanceOf(DocumentAlreadyExistsError)
  expect(port.generateUploadPolicy).not.toHaveBeenCalled()
})

test('the name check looks at the sanitised key, so a different spelling of the same stored name is refused too', async () => {
  stored.add('para/TC/Projects/a_b.pdf')
  await expect(run('a b.pdf', 'para/TC/Projects/')).rejects.toBeInstanceOf(DocumentAlreadyExistsError)
})

test('two uploads of the same name in different folders get different keys and keep the display name', async () => {
  const one = await run('a.pdf', 'para/TC/Projects/')
  const two = await run('a.pdf', 'para/TC/Areas/')
  expect(one.key).toBe('para/TC/Projects/a.pdf')
  expect(two.key).toBe('para/TC/Areas/a.pdf')
  expect(one.key).not.toBe(two.key)
})

test('the grant is a POST policy locked to the key, the declared type and the size cap, for 900 seconds', async () => {
  const grant = await run('a.pdf', 'para/TC/Projects/', 'application/pdf')
  expect(port.generateUploadPolicy).toHaveBeenCalledWith('para/TC/Projects/a.pdf', {
    contentType: 'application/pdf', maxBytes: DOCUMENT_MAX_BYTES, expiresIn: 900,
  })
  expect(grant).toEqual({ uploadUrl: 'https://storage.test/bucket', fields: { key: 'para/TC/Projects/a.pdf' }, key: 'para/TC/Projects/a.pdf', expiresIn: 900 })
})

test('a missing content type is locked as application/octet-stream', async () => {
  await run('a.pdf', 'para/TC/Projects/')
  expect(port.generateUploadPolicy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ contentType: 'application/octet-stream' }))
})
