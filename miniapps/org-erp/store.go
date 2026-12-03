// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

package main

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const assetsPerPage = 50

var (
	errNotFound           = errors.New("asset not found")
	errDuplicateCode      = errors.New("asset code already exists")
	errPublicationChanged = errors.New("QR publication changed")
)

type PublicAsset struct {
	Code, Name, Category, Status, Location string
	NextMaintenanceOn                      *time.Time
}

type Asset struct {
	PublicAsset
	SerialNo, HolderSub, LocationText, Token, RegisteredBy string
	PurchasePriceVND, QRRevision                           int64
}

type assetStore interface {
	List(ctx context.Context, tenant, holder, after string) ([]Asset, error)
	Get(ctx context.Context, tenant, code string) (Asset, error)
	Register(ctx context.Context, tenant string, asset Asset) error
	Publish(ctx context.Context, tenant, code, token, location, publishedBy string, revision int64) error
	Revoke(ctx context.Context, tenant, code string, revision int64) error
	Public(ctx context.Context, tenant, token string) (PublicAsset, error)
}

type pgStore struct {
	db *pgxpool.Pool
}

// Keep every lookup tenant-scoped, including lookups of globally unique QR tokens.
const (
	publicColumns = `asset_code, name, category, status, public_location, next_maintenance_on`
	assetColumns  = publicColumns + `, serial_no, coalesce(holder_sub, ''), location_text, purchase_price_vnd, coalesce(qr_token, ''), qr_revision`
	listAssets    = `SELECT ` + assetColumns + ` FROM app_org_erp.fixed_assets
WHERE htx_code = $1 AND ($2 = '' OR (holder_sub = $2 AND status = 'ASSIGNED')) AND asset_code > $3
ORDER BY asset_code LIMIT $4`
	getAsset       = `SELECT ` + assetColumns + ` FROM app_org_erp.fixed_assets WHERE htx_code = $1 AND asset_code = $2`
	getPublicAsset = `SELECT ` + publicColumns + ` FROM app_org_erp.fixed_assets WHERE htx_code = $1 AND qr_token = $2`
	registerAsset  = `INSERT INTO app_org_erp.fixed_assets
(htx_code, asset_code, name, category, serial_no, purchase_price_vnd, holder_sub, location_text, next_maintenance_on, status, registered_by_sub)
VALUES ($1, $2, $3, $4, $5, $6, nullif($7, ''), $8, $9, $10, $11)
ON CONFLICT (htx_code, asset_code) DO NOTHING`
	// A retry may preserve the current publication, but a stale form cannot reopen a revoked revision.
	publishAsset = `UPDATE app_org_erp.fixed_assets SET
qr_token = coalesce(qr_token, $3), public_location = CASE WHEN qr_token IS NULL THEN $4 ELSE public_location END,
qr_published_by_sub = coalesce(qr_published_by_sub, $5), qr_published_at = coalesce(qr_published_at, now()),
qr_revision = CASE WHEN qr_token IS NULL THEN qr_revision + 1 ELSE qr_revision END
WHERE htx_code = $1 AND asset_code = $2
AND ((qr_token IS NULL AND qr_revision = $6) OR (qr_token IS NOT NULL AND qr_revision - 1 = $6))`
	revokeAsset = `UPDATE app_org_erp.fixed_assets SET qr_token = NULL, qr_published_at = NULL,
qr_published_by_sub = NULL, public_location = '', qr_revision = qr_revision + 1
WHERE htx_code = $1 AND asset_code = $2 AND qr_token IS NOT NULL AND qr_revision = $3`
)

type scanner interface{ Scan(...any) error }

func scanAsset(row scanner) (Asset, error) {
	var a Asset
	err := row.Scan(&a.Code, &a.Name, &a.Category, &a.Status, &a.Location, &a.NextMaintenanceOn,
		&a.SerialNo, &a.HolderSub, &a.LocationText, &a.PurchasePriceVND, &a.Token, &a.QRRevision)
	return a, err
}

func (s *pgStore) withTenant(ctx context.Context, tenant string, run func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT set_config('dxos.htx_code', $1, true)", tenant); err != nil {
			return err
		}
		return run(tx)
	})
}

func (s *pgStore) List(ctx context.Context, tenant, holder, after string) ([]Asset, error) {
	var assets []Asset
	err := s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, listAssets, tenant, holder, after, assetsPerPage+1)
		if err != nil {
			return err
		}
		assets, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (Asset, error) { return scanAsset(row) })
		return err
	})
	return assets, err
}

func (s *pgStore) Get(ctx context.Context, tenant, code string) (Asset, error) {
	var asset Asset
	err := s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		var err error
		asset, err = scanAsset(tx.QueryRow(ctx, getAsset, tenant, code))
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		err = errNotFound
	}
	return asset, err
}

func (s *pgStore) Register(ctx context.Context, tenant string, asset Asset) error {
	return s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, registerAsset, tenant, asset.Code, asset.Name, asset.Category, asset.SerialNo,
			asset.PurchasePriceVND, asset.HolderSub, asset.LocationText, asset.NextMaintenanceOn, asset.Status, asset.RegisteredBy)
		if err == nil && result.RowsAffected() == 0 {
			return errDuplicateCode
		}
		return err
	})
}

func (s *pgStore) Publish(ctx context.Context, tenant, code, token, location, publishedBy string, revision int64) error {
	return s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, publishAsset, tenant, code, token, location, publishedBy, revision)
		if err == nil && result.RowsAffected() == 0 {
			return errPublicationChanged
		}
		return err
	})
}

func (s *pgStore) Revoke(ctx context.Context, tenant, code string, revision int64) error {
	return s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		result, err := tx.Exec(ctx, revokeAsset, tenant, code, revision)
		if err == nil && result.RowsAffected() == 0 {
			return errPublicationChanged
		}
		return err
	})
}

func (s *pgStore) Public(ctx context.Context, tenant, token string) (PublicAsset, error) {
	var a PublicAsset
	err := s.withTenant(ctx, tenant, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, getPublicAsset, tenant, token).
			Scan(&a.Code, &a.Name, &a.Category, &a.Status, &a.Location, &a.NextMaintenanceOn)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		err = errNotFound
	}
	return a, err
}
