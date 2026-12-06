/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { TelegramPhotoStore } from '@/infrastructure/storage/telegram-photo-store'
import { logger } from '@/lib/logger'

const KEY = 'para/TC/Areas/Journal/2026/a.jpg'
const storage = { uploadDocument: jest.fn(), downloadDocument: jest.fn(), deleteDocument: jest.fn() }
// The guard stands in for ifNotHeld: it runs the action unless the cooperative is held.
const guard = jest.fn()
const store = () => new TelegramPhotoStore(storage as never, guard)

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
    expect(guard).not.toHaveBeenCalled()
  })

  describe('switch on', () => {
    beforeEach(() => {
      process.env.DXOS_DATA_LIFECYCLE = 'true'
    })

    it('no hold on the cooperative of the key: deletes', async () => {
      guard.mockImplementation(async (_code: string, action: () => Promise<void>) => (await action(), true))
      await store().delete(KEY)
      expect(guard).toHaveBeenCalledWith('TC', expect.any(Function))
      expect(storage.deleteDocument).toHaveBeenCalledWith(KEY)
    })

    it('a hold on that cooperative: the object stays and the log says why', async () => {
      guard.mockResolvedValue(false)
      await expect(store().delete(KEY)).resolves.toBeUndefined()
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('legal hold'), expect.anything())
    })

    it('a key with no cooperative in it: not deleted (fail closed), logged', async () => {
      await store().delete('loose/a.jpg')
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(guard).not.toHaveBeenCalled()
      expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('cooperative'), expect.anything())
    })

    it('the object store failing is still the caller\'s error, as without the switch', async () => {
      guard.mockImplementation(async (_code: string, action: () => Promise<void>) => (await action(), true))
      storage.deleteDocument.mockRejectedValue(new Error('s3 down'))
      await expect(store().delete(KEY)).rejects.toThrow('s3 down')
    })

    it('the hold lookup fails: not deleted (fail closed), logged', async () => {
      guard.mockRejectedValue(new Error('db down'))
      await expect(store().delete(KEY)).resolves.toBeUndefined()
      expect(storage.deleteDocument).not.toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalled()
    })
  })
})
