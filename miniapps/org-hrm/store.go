// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

package main

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const directoryPageSize = 40

var (
	errMissing   = errors.New("record not found")
	errConflict  = errors.New("code or login already used")
	errReference = errors.New("department not found")
)

type Department struct {
	ID, Code, Name string
	Active         bool
}

// Employee is the directory and profile projection. Login subjects never leave the store.
type Employee struct {
	ID, Code, Name, DepartmentID, DepartmentName, Title string
	Active                                              bool
}

type Overview struct {
	Departments, ActiveDepartments, Employees, ActiveEmployees int64
}

type Store interface {
	Overview(context.Context, string) (Overview, error)
	Departments(context.Context, string) ([]Department, error)
	Directory(context.Context, string, string, int) ([]Employee, error)
	Employee(context.Context, string, string) (Employee, error)
	Mine(context.Context, string, string) (Employee, error)
	SaveDepartment(context.Context, string, Department) error
	SaveEmployee(context.Context, string, Employee, *string) error
}

type PgStore struct{ pool *pgxpool.Pool }

func NewPgStore(ctx context.Context, url string) (*PgStore, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, errors.New("invalid DXOS_APP_DB_URL")
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = "app_org_hrm"
	cfg.MaxConns = 8
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, errors.New("could not initialize the database pool")
	}
	return &PgStore{pool}, nil
}

func (s *PgStore) forTenant(ctx context.Context, tenant string, run func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// The local setting is cleared at commit or rollback before the connection can serve another tenant.
		if _, err := tx.Exec(ctx, "SELECT set_config('dxos.htx_code', $1, true)", tenant); err != nil {
			return err
		}
		return run(tx)
	})
}

func (s *PgStore) Overview(ctx context.Context, tenant string) (Overview, error) {
	var summary Overview
	err := s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT
			(SELECT count(*) FROM departments WHERE htx_code = $1),
			(SELECT count(*) FROM departments WHERE htx_code = $1 AND active),
			(SELECT count(*) FROM employees WHERE htx_code = $1),
			(SELECT count(*) FROM employees WHERE htx_code = $1 AND status = 'ACTIVE')`, tenant).
			Scan(&summary.Departments, &summary.ActiveDepartments, &summary.Employees, &summary.ActiveEmployees)
	})
	return summary, err
}

func (s *PgStore) Departments(ctx context.Context, tenant string) ([]Department, error) {
	var departments []Department
	err := s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT id::text, code, name, active FROM departments
			WHERE htx_code = $1 ORDER BY code`, tenant)
		if err != nil {
			return err
		}
		departments, err = pgx.CollectRows(rows, pgx.RowToStructByPos[Department])
		return err
	})
	return departments, err
}

const employeeSelect = `SELECT e.id::text, e.employee_code, e.full_name,
	COALESCE(e.department_id::text, ''), COALESCE(d.name, ''), e.job_title, e.status = 'ACTIVE'
	FROM employees e LEFT JOIN departments d ON d.htx_code = e.htx_code AND d.id = e.department_id`

func (s *PgStore) Directory(ctx context.Context, tenant, query string, offset int) ([]Employee, error) {
	var employees []Employee
	err := s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, employeeSelect+` WHERE e.htx_code = $1
			AND ($2 = '' OR strpos(lower(e.full_name), lower($2)) > 0 OR strpos(lower(e.employee_code), lower($2)) > 0)
			ORDER BY e.employee_code LIMIT $3 OFFSET $4`, tenant, query, directoryPageSize+1, offset)
		if err != nil {
			return err
		}
		employees, err = pgx.CollectRows(rows, pgx.RowToStructByPos[Employee])
		return err
	})
	return employees, err
}

func (s *PgStore) employee(ctx context.Context, tenant, query, key string) (Employee, error) {
	var result Employee
	err := s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, employeeSelect+query, tenant, key)
		if err != nil {
			return err
		}
		result, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Employee])
		if errors.Is(err, pgx.ErrNoRows) {
			return errMissing
		}
		return err
	})
	return result, err
}

func (s *PgStore) Employee(ctx context.Context, tenant, id string) (Employee, error) {
	return s.employee(ctx, tenant, " WHERE e.htx_code = $1 AND e.id = $2::uuid", id)
}

func (s *PgStore) Mine(ctx context.Context, tenant, subject string) (Employee, error) {
	return s.employee(ctx, tenant, " WHERE e.htx_code = $1 AND e.user_sub = $2 AND e.status = 'ACTIVE'", subject)
}

func (s *PgStore) SaveDepartment(ctx context.Context, tenant string, d Department) error {
	return s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		if d.ID == "" {
			tag, err := tx.Exec(ctx, `INSERT INTO departments (htx_code, code, name, active)
				VALUES ($1, $2, $3, $4)`, tenant, d.Code, d.Name, d.Active)
			return writeResult(tag, err)
		}
		tag, err := tx.Exec(ctx, `UPDATE departments SET code = $2, name = $3, active = $4
			WHERE htx_code = $1 AND id = $5::uuid`, tenant, d.Code, d.Name, d.Active, d.ID)
		return writeResult(tag, err)
	})
}

func (s *PgStore) SaveEmployee(ctx context.Context, tenant string, e Employee, subject *string) error {
	status := "INACTIVE"
	if e.Active {
		status = "ACTIVE"
	}
	return s.forTenant(ctx, tenant, func(tx pgx.Tx) error {
		if e.ID == "" {
			tag, err := tx.Exec(ctx, `INSERT INTO employees
				(htx_code, employee_code, full_name, department_id, job_title, status, user_sub)
				VALUES ($1, $2, $3, NULLIF($4, '')::uuid, $5, $6, NULLIF($7, ''))`,
				tenant, e.Code, e.Name, e.DepartmentID, e.Title, status, subject)
			return writeResult(tag, err)
		}
		tag, err := tx.Exec(ctx, `UPDATE employees SET employee_code = $2, full_name = $3,
			department_id = NULLIF($4, '')::uuid, job_title = $5, status = $6,
			user_sub = CASE WHEN $7::text IS NULL THEN user_sub ELSE NULLIF($7, '') END
			WHERE htx_code = $1 AND id = $8::uuid`, tenant, e.Code, e.Name, e.DepartmentID, e.Title, status, subject, e.ID)
		return writeResult(tag, err)
	})
}

func writeResult(tag pgconn.CommandTag, err error) error {
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) {
		switch dbErr.Code {
		case "23505":
			return errConflict
		case "23503":
			return errReference
		}
	}
	if err == nil && tag.RowsAffected() == 0 {
		return errMissing
	}
	return err
}
