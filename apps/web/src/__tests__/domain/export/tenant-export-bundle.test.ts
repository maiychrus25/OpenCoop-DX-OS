// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import {
  buildTenantExportBundle,
  canRoleExportRecord,
  CrossTenantExportError,
  ExportAuthorizationError,
  ExportChecksumMismatchError,
  maskExportFieldsForRole,
  normalizeDocumentSensitivity,
  sha256HexPure,
  type TenantExportRecord,
  verifyTenantExportBundle,
} from '@/domain/export/tenant-export-bundle'

const HTX_TC = 'htx-tc-01'
const HTX_OTHER = 'htx-other-99'

function sampleRecords(): TenantExportRecord[] {
  return [
    {
      id: 'rec-public-1',
      htxProfileId: HTX_TC,
      dataset: 'certificates',
      sensitivity: 'PUBLIC',
      bankAccount: '1900123456789',
      nationalId: '001099012345',
      phone: '0912345678',
      fields: {
        certificateCode: 'CERT-TC-01',
        holderName: 'Tổ hợp tác Chè Mẫu, "Tân Cương"',
      },
    },
    {
      id: 'rec-internal-1',
      htxProfileId: HTX_TC,
      dataset: 'lots',
      sensitivity: 'INTERNAL',
      phone: '0987654321',
      fields: {
        lotCode: 'LOT-2026-01',
        bankAccount: '102938475601',
      },
    },
    {
      id: 'rec-unclassified-1',
      htxProfileId: HTX_TC,
      dataset: 'lots',
      sensitivity: null,
      fields: { lotCode: 'LOT-2026-02' },
    },
    {
      id: 'rec-empty-class-1',
      htxProfileId: HTX_TC,
      dataset: 'lots',
      sensitivity: '',
      fields: { lotCode: 'LOT-2026-03' },
    },
    {
      id: 'rec-restricted-1',
      htxProfileId: HTX_TC,
      dataset: 'members',
      sensitivity: 'RESTRICTED',
      bankAccount: '888812345678',
      nationalId: '001099099999',
      phone: '0901112233',
      fields: { memberCode: 'MEM-01' },
    },
  ]
}

describe('tenant-export-bundle (WP07-03 / PF-42)', () => {
  test('pure JS SHA-256 matches Node crypto SHA-256 on ASCII and Vietnamese UTF-8', () => {
    const samples = [
      '',
      'abc',
      'Hợp tác xã chè Tân Cương — quyết toán K=3, 100% dữ liệu tổng hợp!',
      JSON.stringify({ htxProfileId: HTX_TC, note: 'Đạt chuẩn VietGAP' }),
    ]
    for (const sample of samples) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex')
      expect(sha256HexPure(sample)).toBe(expected)
    }
  })

  test('rejects immediately with CrossTenantExportError if ANY foreign tenant record is present', () => {
    const records = [
      ...sampleRecords(),
      {
        id: 'rec-foreign',
        htxProfileId: HTX_OTHER,
        dataset: 'certificates',
        sensitivity: 'PUBLIC' as const,
        fields: { certificateCode: 'FOREIGN' },
      },
    ]

    expect(() =>
      buildTenantExportBundle({
        exportId: 'exp-001',
        htxProfileId: HTX_TC,
        exportedAt: '2026-12-04T00:00:00.000Z',
        exportedByRole: 'platform_admin',
        includeRestrictedWithApproval: true,
        dataStatus: 'synthetic',
        records,
      }),
    ).toThrow(CrossTenantExportError)
  })

  test('unclassified (null, undefined, empty) defaults to CONFIDENTIAL and is excluded by default (PO Item 12)', () => {
    expect(normalizeDocumentSensitivity(null)).toBe('CONFIDENTIAL')
    expect(normalizeDocumentSensitivity(undefined)).toBe('CONFIDENTIAL')
    expect(normalizeDocumentSensitivity('')).toBe('CONFIDENTIAL')

    expect(canRoleExportRecord('manager', null)).toBe(false)
    expect(canRoleExportRecord('manager', undefined)).toBe(false)
    expect(canRoleExportRecord('manager', '')).toBe(false)
    expect(canRoleExportRecord('manager', null, true)).toBe(true)

    const bundle = buildTenantExportBundle({
      exportId: 'exp-002',
      htxProfileId: HTX_TC,
      exportedAt: '2026-12-04T00:00:00.000Z',
      exportedByRole: 'manager',
      dataStatus: 'synthetic',
      records: sampleRecords(),
    })

    // Only PUBLIC (1) and INTERNAL (1) included; 2 unclassified->CONFIDENTIAL + 1 RESTRICTED excluded
    expect(bundle.manifest.excludedCount).toBe(3)
    const lotsJson = JSON.parse(bundle.artifacts['datasets/lots.json']) as Array<{ id: string }>
    expect(lotsJson.map((r) => r.id)).toEqual(['rec-internal-1'])
    expect(bundle.artifacts['datasets/members.json']).toBeUndefined()
  })

  test('denies INTERNAL records to accountant and farmer before pilot (PO Item 13)', () => {
    for (const role of ['accountant', 'farmer'] as const) {
      expect(canRoleExportRecord(role, 'PUBLIC')).toBe(true)
      expect(canRoleExportRecord(role, 'INTERNAL')).toBe(false)
      expect(canRoleExportRecord(role, 'CONFIDENTIAL')).toBe(false)
      expect(canRoleExportRecord(role, 'RESTRICTED')).toBe(false)

      const bundle = buildTenantExportBundle({
        exportId: `exp-${role}`,
        htxProfileId: HTX_TC,
        exportedAt: '2026-12-04T00:00:00.000Z',
        exportedByRole: role,
        dataStatus: 'synthetic',
        records: sampleRecords(),
      })

      expect(bundle.manifest.files.map((f) => f.dataset)).toEqual(['certificates', 'certificates'])
      expect(bundle.manifest.excludedCount).toBe(4)
    }

    expect(canRoleExportRecord('officer', 'INTERNAL')).toBe(true)
  })

  test('rejects ExportAuthorizationError when non-approver role requests includeRestrictedWithApproval', () => {
    for (const role of ['officer', 'accountant', 'farmer'] as const) {
      expect(canRoleExportRecord(role, 'CONFIDENTIAL', true)).toBe(false)
      expect(canRoleExportRecord(role, 'RESTRICTED', true)).toBe(false)
      expect(() =>
        buildTenantExportBundle({
          exportId: 'exp-unauth',
          htxProfileId: HTX_TC,
          exportedAt: '2026-12-04T00:00:00.000Z',
          exportedByRole: role,
          includeRestrictedWithApproval: true,
          dataStatus: 'synthetic',
          records: sampleRecords(),
        }),
      ).toThrow(ExportAuthorizationError)
    }
  })

  test('masks raw PII for restricted PII roles and preserves for approved manager/platform_admin', () => {
    const rec = sampleRecords()[0]
    const maskedOfficer = maskExportFieldsForRole(rec, 'officer')
    expect(maskedOfficer.bankAccount).toBe('*********6789')
    expect(maskedOfficer.nationalId).toBe('********2345')
    expect(maskedOfficer.phone).toBe('******5678')

    const maskedManagerNoApproval = maskExportFieldsForRole(rec, 'manager', false)
    expect(maskedManagerNoApproval.bankAccount).toBe('*********6789')

    const unmaskedApproved = maskExportFieldsForRole(rec, 'manager', true)
    expect(unmaskedApproved.bankAccount).toBe('1900123456789')
    expect(unmaskedApproved.nationalId).toBe('001099012345')
    expect(unmaskedApproved.phone).toBe('0912345678')

    const officerBundle = buildTenantExportBundle({
      exportId: 'exp-officer',
      htxProfileId: HTX_TC,
      exportedAt: '2026-12-04T00:00:00.000Z',
      exportedByRole: 'officer',
      dataStatus: 'synthetic',
      records: sampleRecords(),
    })
    expect(officerBundle.artifacts['datasets/lots.json']).not.toContain('102938475601')
    expect(officerBundle.artifacts['datasets/lots.json']).not.toContain('0987654321')
    expect(officerBundle.artifacts['datasets/certificates.csv']).not.toContain('1900123456789')
    expect(officerBundle.artifacts['datasets/certificates.csv']).not.toContain('001099012345')
  })

  test('builds deterministic CSV + JSON manifest and verifies checksums & tenant isolation', () => {
    const bundle = buildTenantExportBundle({
      exportId: 'exp-admin',
      htxProfileId: HTX_TC,
      exportedAt: '2026-12-04T00:00:00.000Z',
      exportedByRole: 'platform_admin',
      includeRestrictedWithApproval: true,
      dataStatus: 'real',
      records: sampleRecords(),
    })

    expect(bundle.manifest.formats).toEqual(['json', 'csv'])
    expect(bundle.manifest.dataStatus).toBe('real')
    expect(bundle.manifest.excludedCount).toBe(0)
    expect(bundle.manifest.files).toHaveLength(6)

    const summary = verifyTenantExportBundle(bundle, HTX_TC)
    expect(summary).toEqual({
      verified: true,
      htxProfileId: HTX_TC,
      fileCount: 6,
      totalRows: 10,
    })
  })

  test('verifyTenantExportBundle detects tampered CSV/JSON checksums and injected cross-tenant rows', () => {
    const bundle = buildTenantExportBundle({
      exportId: 'exp-verify',
      htxProfileId: HTX_TC,
      exportedAt: '2026-12-04T00:00:00.000Z',
      exportedByRole: 'officer',
      dataStatus: 'synthetic',
      records: sampleRecords(),
    })

    // 1. Tamper CSV content without updating sha256 -> ExportChecksumMismatchError
    const tamperedCsvBundle = {
      manifest: { ...bundle.manifest, files: bundle.manifest.files.map((f) => ({ ...f })) },
      artifacts: {
        ...bundle.artifacts,
        'datasets/certificates.csv': bundle.artifacts['datasets/certificates.csv'].replace(
          'CERT-TC-01',
          'CERT-HACKED',
        ),
      },
    }
    expect(() => verifyTenantExportBundle(tamperedCsvBundle, HTX_TC)).toThrow(
      ExportChecksumMismatchError,
    )

    // 2. Tamper JSON row with foreign tenant AND recompute sha256 -> CrossTenantExportError
    const foreignJson = JSON.stringify(
      [
        {
          id: 'rec-public-1',
          htxProfileId: HTX_OTHER,
          dataset: 'certificates',
          sensitivity: 'PUBLIC',
          fields: {},
        },
      ],
      null,
      2,
    )
    const crossTenantBundle = {
      manifest: {
        ...bundle.manifest,
        files: bundle.manifest.files.map((f) =>
          f.path === 'datasets/certificates.json'
            ? { ...f, sha256: sha256HexPure(foreignJson) }
            : { ...f },
        ),
      },
      artifacts: {
        ...bundle.artifacts,
        'datasets/certificates.json': foreignJson,
      },
    }
    expect(() => verifyTenantExportBundle(crossTenantBundle, HTX_TC)).toThrow(
      CrossTenantExportError,
    )

    // 3. Verify against wrong target sandbox HTX -> CrossTenantExportError
    expect(() => verifyTenantExportBundle(bundle, HTX_OTHER)).toThrow(CrossTenantExportError)
  })
})
