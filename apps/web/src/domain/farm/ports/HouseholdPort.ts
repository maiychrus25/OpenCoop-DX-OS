// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

export interface HouseholdSummary {
  id: string
  household_code: string
  name: string
  phone: string
  address: string | null
  parcel_count: number
  total_area_ha: number
  keycloak_user_id?: string | null
}

export interface CreateHouseholdData {
  household_code: string
  owner_name: string
  phone: string
  address?: string
  htx_profile_id: string
}

export interface UpdateHouseholdData {
  owner_name?: string
  phone?: string
  address?: string
}

export interface HouseholdPort {
  findAll(htxProfileId: string): Promise<HouseholdSummary[]>
  findById(id: string): Promise<HouseholdSummary | null>
  findByKeycloakUserId(userId: string): Promise<HouseholdSummary | null>
  findOrphanedByPhone(phone: string, htxProfileId: string): Promise<HouseholdSummary | null>
  /** True when a linked household of this HTX holds this phone. Other HTXs and unassigned households may hold it too. */
  isPhoneTaken(phone: string, htxProfileId: string): Promise<boolean>
  /** True when any household of another HTX or of none, or a linked one of this HTX, holds this phone. Public registration asks this: the login name is the phone, unique in the realm. */
  isPhoneTakenInAnyHtx(phone: string, htxProfileId: string): Promise<boolean>
  create(data: CreateHouseholdData): Promise<HouseholdSummary>
  update(id: string, data: UpdateHouseholdData): Promise<HouseholdSummary>
  linkToKeycloak(id: string, keycloakUserId: string): Promise<void>
  unlinkFromKeycloak(keycloakUserId: string): Promise<void>
}
