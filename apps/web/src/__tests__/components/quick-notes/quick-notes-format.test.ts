// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { VIETNAM_TIME_FORMAT, changedAt, isContentValid, isTagValid, refusalMessage } from '@/components/features/quick-notes/quick-notes-format'

/**
 * The browser's own zone must never decide a Vietnam answer. Setting the process zone does not work inside this Jest worker,
 * so instead every local-zone getter throws for the test's duration: code that reads the browser's zone fails on any machine.
 */
function forbidBrowserZone() {
  const names = ['getHours', 'getMinutes', 'getDate', 'getMonth', 'getFullYear', 'getDay', 'getTimezoneOffset', 'toLocaleDateString', 'toLocaleTimeString']
  for (const name of names) {
    jest.spyOn(Date.prototype, name as keyof Date).mockImplementation(() => {
      throw new Error(`browser zone read: ${name}`)
    })
  }
}

/** Formatters built without a time zone take one far from Vietnam: a browser-zone reading gives another answer here, on any machine. */
function browserZoneIntl(): () => void {
  const RealFormat = Intl.DateTimeFormat
  class BrowserZoneFormat extends RealFormat {
    constructor(locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      super(locales, options?.timeZone ? options : { ...options, timeZone: 'America/Los_Angeles' })
    }
  }
  Intl.DateTimeFormat = BrowserZoneFormat as typeof Intl.DateTimeFormat
  return () => {
    Intl.DateTimeFormat = RealFormat
  }
}

const FALLBACK = 'Không thực hiện được. Vui lòng thử lại sau.'
const response = (body: unknown) => ({ json: async () => body }) as unknown as Response

describe('refusalMessage', () => {
  test.each([
    ['VALIDATION_ERROR', 'Nội dung chưa hợp lệ. Vui lòng kiểm tra độ dài ghi chú và nhãn.'],
    ['NOT_FOUND', 'Không tìm thấy ghi chú. Danh sách đã được tải lại.'],
    ['FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'],
    ['NOTE_CONVERTED', 'Ghi chú đã chuyển thành việc, không đổi trạng thái được.'],
    ['NOTE_ARCHIVED', 'Ghi chú đã lưu trữ, không chuyển thành việc được.'],
    ['NOTE_STATE_NOT_SETTABLE', 'Trạng thái này do hệ thống đặt, không chọn được.'],
    ['NOTE_TO_TASK_IN_PROGRESS', 'Việc đang được tạo, vui lòng thử lại sau ít phút.'],
    ['NOTE_TO_TASK_REFUSED', 'Chưa chuyển được ghi chú thành việc. Vui lòng thử lại.'],
  ])('%s has its plain sentence', async (code, sentence) => {
    expect(await refusalMessage(response({ error: { code, message: 'English server text' } }))).toBe(sentence)
  })

  test('an unknown code, a body without a code and a body that is not JSON get the fallback sentence', async () => {
    expect(await refusalMessage(response({ error: { code: 'SOMETHING_NEW' } }))).toBe(FALLBACK)
    expect(await refusalMessage(response({}))).toBe(FALLBACK)
    const broken = { json: async () => Promise.reject(new SyntaxError('not json')) } as unknown as Response
    expect(await refusalMessage(broken)).toBe(FALLBACK)
  })
})

describe('limits as the contract counts them', () => {
  test('a note is 1 to 1000 characters after trimming; an emoji counts as one character', () => {
    expect(isContentValid('   ')).toBe(false)
    expect(isContentValid('  a  ')).toBe(true)
    expect(isContentValid('a'.repeat(1000))).toBe(true)
    expect(isContentValid('a'.repeat(1001))).toBe(false)
    expect(isContentValid('😀'.repeat(1000))).toBe(true)
    expect(isContentValid('😀'.repeat(1001))).toBe(false)
  })

  test('a label is 1 to 32 characters after trimming', () => {
    expect(isTagValid('  ')).toBe(false)
    expect(isTagValid('a'.repeat(32))).toBe(true)
    expect(isTagValid('a'.repeat(33))).toBe(false)
  })
})

describe('times', () => {
  beforeEach(() => forbidBrowserZone())
  afterEach(() => jest.restoreAllMocks())

  test('the Vietnam time formatter names its zone', () => {
    // The runtime may report the alias: Asia/Saigon is the same zone (UTC+7, Vietnam).
    expect(['Asia/Ho_Chi_Minh', 'Asia/Saigon']).toContain(VIETNAM_TIME_FORMAT.resolvedOptions().timeZone)
  })

  test('the card time stays Vietnam time when the default zone of new formatters is far from Vietnam', () => {
    const restore = browserZoneIntl()
    try {
      expect(changedAt('2026-12-03T17:30:00Z')).toBe('00:30 04/12/2026')
    } finally {
      restore()
    }
  })

  test('a change is shown in Vietnam time whatever the browser zone is', () => {
    // 17:30 UTC is 00:30 the next day in Vietnam (UTC+7).
    expect(changedAt('2026-12-03T17:30:00Z')).toBe('00:30 04/12/2026')
  })
})
