// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The document lifecycle migration as the two Postgres suites need it: its rollback (the list in the header of the
// migration file) and its statements without the BEGIN and COMMIT that would end a surrounding transaction.

export const LIFECYCLE_MIGRATION = '20261204063500_document_lifecycle'
export const LIFECYCLE_TABLES = ['document_spaces', 'documents', 'document_versions', 'document_publications', 'document_rag_phase_requests', 'document_rag_phase_changes']
// The rollback in the header of the migration, statement by statement, in its order (the keys of documents that name versions first).
export const LIFECYCLE_ROLLBACK = [
  'ALTER TABLE core.documents DROP CONSTRAINT documents_current_version_id_id_fkey, DROP CONSTRAINT documents_derived_from_version_id_htx_profile_id_fkey',
  'DROP TABLE core.document_rag_phase_changes',
  'DROP TABLE core.document_rag_phase_requests',
  'DROP TABLE core.document_publications',
  'DROP TABLE core.document_versions',
  'DROP TABLE core.documents',
  'DROP TABLE core.document_spaces',
  'DROP FUNCTION core.document_versions_guard()',
  'DROP FUNCTION core.document_append_only_guard()',
  'DROP FUNCTION core.document_publication_actor_guard()',
  ...['document_zone', 'document_kind', 'document_state', 'document_space_status', 'document_review_state', 'document_publication_action', 'document_rag_phase', 'document_rag_request_status']
    .map((name) => `DROP TYPE core.${name}`),
  `DELETE FROM public._prisma_migrations WHERE migration_name = '${LIFECYCLE_MIGRATION}'`,
]

/** Splits the migration into statements; a `$$` body may hold semicolons, so a statement ends at a `;` only outside one. */
export function lifecycleStatementsOf(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  for (const line of sql.split('\n')) {
    if (line.trimStart().startsWith('--')) continue
    current += `${line}\n`
    if (line.trimEnd().endsWith(';') && (current.match(/\$\$/g) ?? []).length % 2 === 0) {
      statements.push(current.trim().replace(/;$/, ''))
      current = ''
    }
  }
  return statements.filter((statement) => statement && statement !== 'BEGIN' && statement !== 'COMMIT')
}

