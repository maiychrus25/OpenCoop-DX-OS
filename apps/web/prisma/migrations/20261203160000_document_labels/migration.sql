-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers

BEGIN;

CREATE TYPE core.document_classification AS ENUM ('PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET');

CREATE TABLE core.document_labels (
  id TEXT PRIMARY KEY,
  htx_code TEXT NOT NULL,
  object_key TEXT NOT NULL,
  classification core.document_classification NOT NULL,
  labeled_by TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX document_labels_htx_code_object_key_key
  ON core.document_labels (htx_code, object_key);

COMMIT;
