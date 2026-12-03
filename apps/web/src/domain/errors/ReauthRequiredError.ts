// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** The session's sign-in with credentials is older than the action allows (or unknown): answered 401 REAUTH_REQUIRED, and the web sends the person through sign-in again. */
export class ReauthRequiredError extends Error {
  constructor() {
    super('REAUTH_REQUIRED')
    this.name = 'ReauthRequiredError'
  }
}
