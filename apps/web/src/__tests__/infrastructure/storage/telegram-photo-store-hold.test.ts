/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { TelegramPhotoStore } from '@/infrastructure/storage/telegram-photo-store'
import { logger } from '@/lib/logger'

const KEY = 'para/TC/Areas/Journal/2026/a.jpg'
const storage = { uploadDocument: jest.fn(), downloadDocument: jest.fn(), deleteDocument: jest.fn() }
const heldCodes = jest.fn()
const store = () => new TelegramPhotoStore(storage as never, heldCodes)

beforeEach(() => {
  jest.clearAllMocks()
  storage.deleteDocument.mockResolvedValue(undefined)
  jest.spyOn(logger, 'info').mockImplementation(() => undefined)
  jest.spyOn(logger, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('TelegramPhotoStore.delete and the legal hold', () => {
  it('switch off: deletes, any key, and never asks for a hold', async () => {
    await store().delete(KEY)
    await store().delete('not-a-para-key')
    expect(storage.deleteDocument).toHaveBeenCalledTimes(2)
    expect(heldCodes).not.toHaveBeenCalled()
  })

  describe('switch on', () => {
    beforeEach(() => {
      process.env.DXOS_DATA_LIFECYCLE = 'true'
    })

    it('no hold on the cooperative of the key: deletes', async () => {
      heldCodes.mockResolvedValue(new Set())
      await store().delete(KEY)
      expect(heldCodes).toHaveBeenCalledWith(undefined, ['TC'])
      expect(storage.deleteDocument).toHaveBeenCalledWith(KEY)
    })

    it('a hold on that cooperative: the object stays and the log says why', async () => {
      heldCodes.mockResolvedValue(new Set(['TC']))
      await expect(store().delete(KEY)).resolves.toBeUndefined()
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('legal hold'), expect.anything())
    })

    it('a key with no cooperative in it: not deleted (fail closed), logged', async () => {
      await store().delete('loose/a.jpg')
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(heldCodes).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('cooperative'), expect.anything())
    })

    it('the hold lookup fails: not deleted (fail closed), logged', async () => {
      heldCodes.mockRejectedValue(new Error('db down'))
      await expect(store().delete(KEY)).resolves.toBeUndefined()
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalled()
    })
  })
})
