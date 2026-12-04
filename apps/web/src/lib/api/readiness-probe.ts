// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type ProbeStatus = 'ok' | 'error' | 'skipped'

export interface ReadinessProbeDeps {
  checkDatabase?: () => Promise<boolean>
  checkKeycloak?: () => Promise<boolean>
  checkGateway?: () => Promise<boolean>
  timeoutMs?: number
}

export interface ReadinessResult {
  status: 'ready' | 'not_ready'
  checks: {
    database: 'ok' | 'error'
    keycloak: ProbeStatus
    gateway: ProbeStatus
  }
  timestamp: string
}

const DEFAULT_TIMEOUT_MS = 1500

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Readiness probe timed out')), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function defaultCheckDatabase(timeoutMs: number): Promise<boolean> {
  try {
    const { prisma } = await import('@/infrastructure/db/prisma.client')
    await withTimeout(prisma.$queryRaw`SELECT 1`, timeoutMs)
    return true
  } catch {
    return false
  }
}

async function checkHttpEndpoint(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      })
      return response.ok
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return false
  }
}

async function runOptionalCheck(
  customCheck: (() => Promise<boolean>) | undefined,
  configuredUrl: string | undefined,
  timeoutMs: number,
): Promise<ProbeStatus> {
  if (customCheck) {
    try {
      return (await withTimeout(customCheck(), timeoutMs)) ? 'ok' : 'error'
    } catch {
      return 'error'
    }
  }
  if (configuredUrl) {
    return (await checkHttpEndpoint(configuredUrl, timeoutMs)) ? 'ok' : 'error'
  }
  return 'skipped'
}

/**
 * Checks service reachability (PostgreSQL `SELECT 1` and optional Keycloak/gateway URLs)
 * without exposing any cooperative/tenant data or internal error details.
 */
export async function checkReadiness(deps: ReadinessProbeDeps = {}): Promise<ReadinessResult> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const keycloakUrl = process.env.READINESS_KEYCLOAK_URL || process.env.KEYCLOAK_HEALTH_URL
  const gatewayUrl = process.env.READINESS_GATEWAY_URL

  const [dbOk, keycloakStatus, gatewayStatus] = await Promise.all([
    deps.checkDatabase
      ? withTimeout(deps.checkDatabase(), timeoutMs).catch(() => false)
      : defaultCheckDatabase(timeoutMs),
    runOptionalCheck(deps.checkKeycloak, keycloakUrl, timeoutMs),
    runOptionalCheck(deps.checkGateway, gatewayUrl, timeoutMs),
  ])

  const database: 'ok' | 'error' = dbOk ? 'ok' : 'error'
  const ready = database === 'ok' && keycloakStatus !== 'error' && gatewayStatus !== 'error'

  return {
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database,
      keycloak: keycloakStatus,
      gateway: gatewayStatus,
    },
    timestamp: new Date().toISOString(),
  }
}
