-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- A household phone is unique per cooperative, no longer across the whole system (Product Owner decision of 2026-12-04, item 10).
-- No row is changed or deleted: today's data satisfies the stricter global rule, so both new indexes build on it.
-- A plain unique index treats NULLs as distinct, so two households that belong to no cooperative (htx_profile_id IS NULL) could
-- share a phone; a partial unique index stops that. Prisma cannot express it, so it lives only here (the schema notes it).
-- So a phone is unique inside one cooperative and unique among households of none; an unassigned household and a cooperative's
-- household may share a phone. scripts/backfill-htx-profile-id.sql and the ON DELETE SET NULL of a deleted cooperative can
-- therefore fail on these indexes when the same phone sits on both sides: that failure is the intended loud stop.
-- No lookup by phone alone remains: the key (htx_profile_id, phone) and the partial index serve every query by phone.

DROP INDEX IF EXISTS core."households_phone_key";

CREATE UNIQUE INDEX IF NOT EXISTS "households_htx_profile_id_phone_key" ON core.households ("htx_profile_id", "phone");

CREATE UNIQUE INDEX IF NOT EXISTS "households_phone_unassigned_key" ON core.households ("phone") WHERE "htx_profile_id" IS NULL;

-- Rollback (manual). It FAILS once two cooperatives (or a cooperative and an unassigned household) share a phone: those rows
-- must be renumbered or removed first, and this migration deletes nothing. A rollback also needs `schema.prisma` back to
-- `phone String @unique` (without the @@unique) and `prisma migrate resolve --rolled-back 20261204062000_household_phone_per_htx_unique`.
-- DROP INDEX IF EXISTS core."households_phone_unassigned_key";
-- DROP INDEX IF EXISTS core."households_htx_profile_id_phone_key";
-- CREATE UNIQUE INDEX "households_phone_key" ON core.households ("phone");
