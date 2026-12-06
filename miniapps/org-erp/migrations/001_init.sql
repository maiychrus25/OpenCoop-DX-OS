-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers

CREATE TABLE fixed_assets (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    htx_code text NOT NULL CHECK (htx_code ~ '^[A-Z0-9_-]{1,20}$'),
    asset_code text NOT NULL CHECK (asset_code ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    category text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 80),
    serial_no text NOT NULL DEFAULT '' CHECK (char_length(serial_no) <= 120),
    purchase_price_vnd bigint NOT NULL CHECK (purchase_price_vnd >= 0),
    holder_sub text CHECK (char_length(holder_sub) BETWEEN 1 AND 128),
    location_text text NOT NULL DEFAULT '' CHECK (char_length(location_text) <= 120),
    next_maintenance_on date,
    status text NOT NULL CHECK (status IN ('IN_STOCK', 'ASSIGNED', 'MAINTENANCE', 'DISPOSED')),
    registered_by_sub text NOT NULL,
    registered_at timestamptz NOT NULL DEFAULT now(),
    qr_revision bigint NOT NULL DEFAULT 0 CHECK (qr_revision >= 0),
    qr_token text UNIQUE CHECK (qr_token ~ '^[0-9a-f]{32}$'),
    qr_published_by_sub text,
    qr_published_at timestamptz,
    public_location text NOT NULL DEFAULT '' CHECK (char_length(public_location) <= 120),
    PRIMARY KEY (id, htx_code),
    UNIQUE (htx_code, asset_code),
    CHECK (status <> 'ASSIGNED' OR holder_sub IS NOT NULL),
    CHECK ((qr_token IS NULL AND qr_published_by_sub IS NULL AND qr_published_at IS NULL AND public_location = '')
        OR (qr_token IS NOT NULL AND qr_published_by_sub IS NOT NULL AND qr_published_at IS NOT NULL))
);

CREATE INDEX fixed_assets_holder_code_idx ON fixed_assets (htx_code, holder_sub, asset_code)
    WHERE status = 'ASSIGNED';

ALTER TABLE fixed_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY fixed_assets_tenant ON fixed_assets
    USING (htx_code = current_setting('dxos.htx_code', true))
    WITH CHECK (htx_code = current_setting('dxos.htx_code', true));
