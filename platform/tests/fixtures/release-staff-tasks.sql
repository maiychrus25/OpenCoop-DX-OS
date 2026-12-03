-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers
-- Release Acceptance W3-05: two roster staff tasks, one per cooperative, for the cross-cooperative probe
-- (apps/web/tests/e2e/release/release-session.spec.ts). No web route creates a staff task (they come from approved agent proposals),
-- and the release stack has no agent run, so the rows are inserted. Fake data only; the cooperatives need not exist (htx_code is text).
-- Re-runnable: removes its own rows first. Fixed ids are shared with the spec.
delete from platform.staff_tasks where proposal_id in ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005b2');

insert into platform.staff_tasks (id, htx_code, title_vi, due_date, assignee_kind, assignee_ref, assignee_name, source_kind, proposal_id) values
  ('00000000-0000-4000-8000-0000000005a1', 'LB', 'Fake task of LB', current_date, 'roster', 'rel-roster-lb', 'Fake Roster LB', 'release_probe', '00000000-0000-4000-8000-0000000005b1'),
  ('00000000-0000-4000-8000-0000000005a2', 'TC', 'Fake task of TC', current_date, 'roster', 'rel-roster-tc', 'Fake Roster TC', 'release_probe', '00000000-0000-4000-8000-0000000005b2');
