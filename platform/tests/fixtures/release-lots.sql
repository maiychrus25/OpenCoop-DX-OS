-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Release Acceptance W3-04: lots and certificates for the public-trace and certificate_keys probes
-- (apps/web/tests/e2e/release/release-public.spec.ts). Load AFTER release-auth.spec.ts, which creates the cooperatives TC and LB
-- (the rows below look them up by htx_code). Fake data only. Re-runnable: removes its own rows first. Every id starts with 'rel_'.
delete from lot_certificates where lot_id like 'rel_lot_%';
delete from lot_batch_sources where lot_id like 'rel_lot_%';
delete from lot_parcels where lot_id like 'rel_lot_%';
delete from lots where id like 'rel_lot_%';
delete from htx_certificates where id like 'rel_cert_%';
delete from processing_batch_outputs where id like 'rel_out_%';
delete from processing_batches where id like 'rel_batch_%';
delete from parcels where id like 'rel_parcel_%';
delete from households where id like 'rel_hh_%';

insert into households (id, name, phone, htx_profile_id, updated_at) values
  ('rel_hh_1', 'Fake Household Probe', '0900000091', (select id from htx_profiles where htx_code = 'TC'), now());
insert into parcels (id, parcel_code, household_id, crop_type, area_ha, updated_at) values
  ('rel_parcel_1', 'P-REL-PROBE-001', 'rel_hh_1', 'Fake Crop Probe', 0.5, now());

-- Lot codes are unique and fake. The READY lot is a lot from batches (no DXOS_LABS on the release stack) with one parcel,
-- so the export use case accepts it; it holds no weighed ticket, so it has no withdrawal block.
insert into lots (id, lot_code, commodity, harvest_date, status, htx_profile_id, updated_at, buyer_name, destination) values
  ('rel_lot_draft', 'REL-PROBE-DRAFT', 'Fake Commodity Probe Draft', now(), 'DRAFT', (select id from htx_profiles where htx_code = 'TC'), now(), null, null),
  ('rel_lot_ready', 'REL-PROBE-READY', 'Fake Commodity Probe Ready', now(), 'READY', (select id from htx_profiles where htx_code = 'TC'), now(), null, null),
  ('rel_lot_exported', 'REL-PROBE-EXPORTED', 'Fake Commodity Probe Exported', now(), 'QR_EXPORTED', (select id from htx_profiles where htx_code = 'TC'), now(), 'Fake Buyer Probe', 'Fake Destination Probe');
insert into lot_parcels (id, lot_id, parcel_id) values
  ('rel_lp_draft', 'rel_lot_draft', 'rel_parcel_1'),
  ('rel_lp_ready', 'rel_lot_ready', 'rel_parcel_1'),
  ('rel_lp_exported', 'rel_lot_exported', 'rel_parcel_1');
insert into processing_batches (id, htx_profile_id, batch_code, processed_on, status, created_by_id, fresh_kg, dry_kg, recovery_ratio) values
  ('rel_batch_1', (select id from htx_profiles where htx_code = 'TC'), 'TC-MS-REL-PROBE-01', current_date, 'FINISHED', 'rel-probe', 50.0, 10.0, 20.00);
insert into processing_batch_outputs (id, batch_id, grade, kg) values ('rel_out_1', 'rel_batch_1', 'DINH', 10.0);
insert into lot_batch_sources (id, lot_id, output_id, kg) values ('rel_lbs_1', 'rel_lot_ready', 'rel_out_1', 10.0);

-- Certificate rows with chosen file keys (the API never returns file_key). The files themselves are not stored: export-qr reads rows, not objects.
insert into htx_certificates (id, htx_profile_id, kind, number, issuer, issued_on, expires_on, file_key, file_name, file_mime, file_size, created_by_id) values
  ('rel_cert_valid', (select id from htx_profiles where htx_code = 'TC'), 'OTHER', 'REL-PROBE-VALID', 'Fake Issuer', current_date - 30, current_date + 365,
    'para/TC/Certificates/rel-probe-valid.pdf', 'rel-probe-valid.pdf', 'application/pdf', 10, 'rel-probe'),
  ('rel_cert_expired', (select id from htx_profiles where htx_code = 'TC'), 'OTHER', 'REL-PROBE-EXPIRED', 'Fake Issuer', current_date - 400, current_date - 30,
    'para/TC/Certificates/rel-probe-expired.pdf', 'rel-probe-expired.pdf', 'application/pdf', 10, 'rel-probe'),
  ('rel_cert_other_htx', (select id from htx_profiles where htx_code = 'LB'), 'OTHER', 'REL-PROBE-OTHER', 'Fake Issuer', current_date - 30, current_date + 365,
    'para/LB/Certificates/rel-probe-other-htx.pdf', 'rel-probe-other-htx.pdf', 'application/pdf', 10, 'rel-probe'),
  -- A row of LB whose key sits under TC's prefix: the prefix check lets it through, so only the cooperative filter of the certificate lookup refuses it.
  ('rel_cert_lb_row_tc_key', (select id from htx_profiles where htx_code = 'LB'), 'OTHER', 'REL-PROBE-LBROW', 'Fake Issuer', current_date - 30, current_date + 365,
    'para/TC/Certificates/rel-probe-lb-row.pdf', 'rel-probe-lb-row.pdf', 'application/pdf', 10, 'rel-probe');
