-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Release Acceptance probe with DXOS_DOC_CLASSIFICATION on (issue #280, apps/web/tests/e2e/release/release-doc-classification.spec.ts):
-- one more READY lot of TC, for the spec to attach a certificate to and export, so the public certificate route has a lot to look in.
-- Load AFTER release-lots.sql (it uses the fake household, parcel and cooperative TC of that fixture). Fake data only. Re-runnable: removes its own
-- rows first, which also puts the lot back to READY. Every id starts with 'rel_dc_', a prefix release-lots.sql never deletes.
delete from lot_certificates where lot_id = 'rel_dc_lot';
delete from lot_batch_sources where lot_id = 'rel_dc_lot';
delete from lot_parcels where lot_id = 'rel_dc_lot';
delete from lots where id = 'rel_dc_lot';
delete from processing_batch_outputs where id = 'rel_dc_out';
delete from processing_batches where id = 'rel_dc_batch';

insert into lots (id, lot_code, commodity, harvest_date, status, htx_profile_id, updated_at, buyer_name, destination) values
  ('rel_dc_lot', 'REL-PROBE-DOCS', 'Fake Commodity Probe Docs', now(), 'READY', (select id from htx_profiles where htx_code = 'TC'), now(), null, null);
insert into lot_parcels (id, lot_id, parcel_id) values ('rel_dc_lp', 'rel_dc_lot', 'rel_parcel_1');
insert into processing_batches (id, htx_profile_id, batch_code, processed_on, status, created_by_id, fresh_kg, dry_kg, recovery_ratio) values
  ('rel_dc_batch', (select id from htx_profiles where htx_code = 'TC'), 'TC-MS-REL-PROBE-DC', current_date, 'FINISHED', 'rel-probe', 50.0, 10.0, 20.00);
insert into processing_batch_outputs (id, batch_id, grade, kg) values ('rel_dc_out', 'rel_dc_batch', 'DINH', 10.0);
insert into lot_batch_sources (id, lot_id, output_id, kg) values ('rel_dc_lbs', 'rel_dc_lot', 'rel_dc_out', 10.0);
