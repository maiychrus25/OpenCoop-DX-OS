// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

export interface RegisterData {
  fullName: string;
  phone: string;
  pin: string;
  htxId: string;
  htxCode: string;
}

export interface MemberData {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
  phone: string;
  household_id: string | null;
  createdTimestamp: number | undefined;
}

export interface MemberDetail {
  id: string;
  htxCode: string | null;
  fullName: string;
  phone: string;
  enabled: boolean;
  /** Realm role names, service roles included. */
  roles: string[];
}

export interface AuthManagementPort {
  /**
   * Register a new farmer (with 'farmer' role).
   * @param data User information
   * @param enabled Set to false if the user requires approval
   * @returns Created user ID (e.g. from Keycloak)
   * @throws Error if phone is already taken
   */
  registerFarmer(data: RegisterData, enabled: boolean): Promise<string>;
  registerUser(data: RegisterData, roles: string[], enabled: boolean): Promise<string>;
  setRealmRoles(userId: string, add: string[], remove: string[]): Promise<void>;
  /** The user must set a new password at the next login (Keycloak required action UPDATE_PASSWORD). False when the user already had it. */
  requirePasswordUpdate(userId: string): Promise<boolean>;
  /** Undoes requirePasswordUpdate. */
  dropPasswordUpdate(userId: string): Promise<void>;
  /** Ends every login session of the user. */
  endSessions(userId: string): Promise<void>;
  getMember(userId: string): Promise<MemberDetail | null>;
  
  /** Users holding `role` whose htx_code attribute equals `htxCode`. */
  listUsersByRole(role: string, htxCode: string): Promise<MemberData[]>;
  /** The user's htx_code, or null when the user or the attribute is missing. */
  getUserHtxCode(userId: string): Promise<string | null>;
  updateUserStatus(userId: string, enabled: boolean): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}
