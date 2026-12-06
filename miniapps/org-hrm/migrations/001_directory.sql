-- SPDX-License-Identifier: MIT
-- SPDX-FileCopyrightText: 2026 OpenTea Developers

CREATE TABLE departments (
  id         uuid    NOT NULL DEFAULT gen_random_uuid(),
  htx_code   text    NOT NULL,
  code       text    NOT NULL CHECK (code ~ '^[A-Z0-9_-]{1,24}$'),
  name       text    NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (htx_code, id),
  UNIQUE (htx_code, code)
);

CREATE TABLE employees (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  htx_code      text NOT NULL,
  employee_code text NOT NULL CHECK (employee_code ~ '^[A-Z0-9_-]{1,24}$'),
  full_name     text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 120),
  department_id uuid,
  job_title     text NOT NULL DEFAULT '' CHECK (char_length(job_title) <= 120),
  user_sub      text CHECK (char_length(btrim(user_sub)) BETWEEN 1 AND 255),
  status        text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  PRIMARY KEY (htx_code, id),
  UNIQUE (htx_code, employee_code),
  UNIQUE (htx_code, user_sub),
  FOREIGN KEY (htx_code, department_id) REFERENCES departments (htx_code, id)
);

CREATE INDEX employees_department ON employees (htx_code, department_id);

ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_departments ON departments
  USING (htx_code = current_setting('dxos.htx_code', true))
  WITH CHECK (htx_code = current_setting('dxos.htx_code', true));

ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_employees ON employees
  USING (htx_code = current_setting('dxos.htx_code', true))
  WITH CHECK (htx_code = current_setting('dxos.htx_code', true));
