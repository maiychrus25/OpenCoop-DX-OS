// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { AuthManagementPort, RegisterData, MemberData, MemberDetail } from '@/domain/auth/ports/auth-management.port'
import { logger } from '@/lib/logger'
import { ValidationError } from '@/domain/errors'

export interface KeycloakUserResponse {
  id: string;
  email?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  requiredActions?: string[];
  createdTimestamp?: number;
  attributes?: {
    fullName?: string[];
    phone?: string[];
    htxId?: string[];
    htx_code?: string[];
    [key: string]: any;
  };
}

let cachedAdminToken: string | null = null;
let adminTokenExpiry: number = 0;

export class KeycloakAdminAdapter implements AuthManagementPort {
  private readonly baseUrl: string;
  private readonly realm: string;
  private readonly adminUser: string;
  private readonly adminPass: string;

  constructor() {
    this.baseUrl = process.env.KEYCLOAK_INTERNAL_URL?.replace('/realms/agrimarket', '') || 'http://keycloak:8080';
    this.realm = 'agrimarket';
    const adminUser = process.env.KC_BOOTSTRAP_ADMIN_USERNAME || process.env.KEYCLOAK_ADMIN;
    const adminPass = process.env.KC_BOOTSTRAP_ADMIN_PASSWORD || process.env.KEYCLOAK_ADMIN_PASSWORD;
    if (process.env.NODE_ENV === 'production' && !(adminUser && adminPass)) {
      throw new Error('Keycloak admin credentials are not configured: set KEYCLOAK_ADMIN and KEYCLOAK_ADMIN_PASSWORD');
    }
    this.adminUser = adminUser || 'admin';
    this.adminPass = adminPass || 'admin';
  }

  private async getAdminToken(): Promise<string> {
    const now = Date.now();
    // Cache valid? Return immediately. Buffer of 5 seconds to prevent race conditions.
    if (cachedAdminToken && adminTokenExpiry > now + 5000) {
      return cachedAdminToken;
    }

    const params = new URLSearchParams();
    params.append('client_id', 'admin-cli');
    params.append('username', this.adminUser);
    params.append('password', this.adminPass);
    params.append('grant_type', 'password');

    const res = await fetch(`${this.baseUrl}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      cache: 'no-store'
    });

    if (!res.ok) {
      const text = await res.text();
      logger.error('Failed to get Keycloak admin token', { status: res.status, text });
      throw new Error('Could not authenticate with Keycloak Admin');
    }

    const data = await res.json();
    cachedAdminToken = data.access_token;
    // data.expires_in is usually in seconds (e.g. 60).
    adminTokenExpiry = now + (data.expires_in * 1000);

    return data.access_token;
  }

  async registerFarmer(data: RegisterData, enabled: boolean): Promise<string> {
    return this.registerUser(data, ['farmer'], enabled);
  }

  async registerUser(data: RegisterData, roles: string[], enabled: boolean): Promise<string> {
    const token = await this.getAdminToken();
    const usersUrl = `${this.baseUrl}/admin/realms/${this.realm}/users`;
    // A staff password is set by someone else (the manager or the platform admin), so it is temporary: Keycloak asks for a new one at the first login.
    // A farmer PIN is the farmer's own choice and stays.
    const temporary = roles.some((role) => role !== 'farmer');

    // 1. Create User
    const userPayload = {
      username: data.phone, // PRODUCT DECISION PENDING: the login name is the phone and is unique in the realm, so a second cooperative cannot give an account to a phone that already has one (409 below)
      enabled: enabled,
      firstName: data.fullName.split(' ').slice(0, -1).join(' ') || data.fullName,
      lastName: data.fullName.split(' ').slice(-1)[0] || '',
      attributes: {
        fullName: [data.fullName],
        htxId: [data.htxId],
        htx_code: [data.htxCode],
        phone: [data.phone]
      },
      credentials: [
        {
          type: 'password',
          value: data.pin,
          temporary
        }
      ]
    };

    const createRes = await fetch(usersUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(userPayload)
    });

    if (!createRes.ok) {
      const errorText = await createRes.text();
      logger.error('Failed to create Keycloak user', { status: createRes.status, errorText });
      if (createRes.status === 409) {
        throw new ValidationError('Số điện thoại này đã được đăng ký!');
      }
      throw new Error('Lỗi hệ thống khi tạo tài khoản');
    }

    // 2. Extract new user ID from Location header
    const location = createRes.headers.get('location');
    if (!location) {
      throw new Error('Could not retrieve created user ID from Keycloak');
    }
    const userId = location.substring(location.lastIndexOf('/') + 1);

    // 3. Assign roles. The realm's browser flow (not this adapter) asks the OTP roles (OTP_ROLES in lib/auth/roles.ts) for a one-time code at every login, and sets one up at the first login after the account gets such a role (also after a raise, see members/[id]/roles). farmer and officer only use one if they set it up.
    for (const role of roles) await this.assignRealmRole(userId, role, token);

    return userId;
  }

  /** Adds and removes realm roles of a user. The caller decides which names are allowed. */
  async setRealmRoles(userId: string, add: string[], remove: string[]): Promise<void> {
    const token = await this.getAdminToken();
    const mappingUrl = `${this.baseUrl}/admin/realms/${this.realm}/users/${userId}/role-mappings/realm`;
    const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
    const representations = async (names: string[]) =>
      Promise.all(names.map(async (name) => {
        const res = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/roles/${name}`, { headers });
        if (!res.ok) throw new Error(`Could not find role ${name} in realm`);
        return res.json();
      }));
    for (const [method, names] of [['POST', add], ['DELETE', remove]] as const) {
      if (names.length === 0) continue;
      const res = await fetch(mappingUrl, { method, headers, body: JSON.stringify(await representations(names)) });
      if (!res.ok) {
        logger.error('Failed to change realm roles', { status: res.status, userId });
        throw new Error('Could not change roles of user');
      }
    }
  }

  /**
   * Makes Keycloak ask this user for a new password at the next login. The actions the user already has stay.
   * Returns false when the user already had the action (so a caller that undoes its work leaves it alone).
   */
  async requirePasswordUpdate(userId: string): Promise<boolean> {
    const current = await this.readRequiredActions(userId);
    if (current.includes('UPDATE_PASSWORD')) return false;
    await this.writeRequiredActions(userId, [...current, 'UPDATE_PASSWORD']);
    return true;
  }

  /** Takes the UPDATE_PASSWORD action off again (the undo of requirePasswordUpdate). */
  async dropPasswordUpdate(userId: string): Promise<void> {
    const current = await this.readRequiredActions(userId);
    await this.writeRequiredActions(userId, current.filter((action) => action !== 'UPDATE_PASSWORD'));
  }

  private async readRequiredActions(userId: string): Promise<string[]> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`, { headers: { 'Authorization': `Bearer ${token}` } });
    if (!res.ok) throw new Error('Could not read user');
    const user: KeycloakUserResponse = await res.json();
    return user.requiredActions ?? [];
  }

  private async writeRequiredActions(userId: string, requiredActions: string[]): Promise<void> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ requiredActions }),
    });
    if (!res.ok) {
      logger.error('Failed to change required actions', { status: res.status, userId });
      throw new Error('Could not change required actions');
    }
  }

  /** Ends every Keycloak session of the user: the next token refresh fails, so the next action goes through a fresh login. */
  async endSessions(userId: string): Promise<void> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/users/${userId}/logout`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!res.ok) {
      logger.error('Failed to end the sessions of a user', { status: res.status, userId });
      throw new Error('Could not end the sessions of user');
    }
  }

  /** One user with the realm roles they hold, or null when missing. */
  async getMember(userId: string): Promise<MemberDetail | null> {
    const token = await this.getAdminToken();
    const headers = { 'Authorization': `Bearer ${token}` };
    const base = `${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`;
    const res = await fetch(base, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Could not read user');
    const user: KeycloakUserResponse = await res.json();
    const rolesRes = await fetch(`${base}/role-mappings/realm`, { headers });
    if (!rolesRes.ok) throw new Error('Could not read roles of user');
    const roles: { name: string }[] = await rolesRes.json();
    return {
      id: user.id,
      htxCode: user.attributes?.htx_code?.[0] ?? null,
      fullName: user.attributes?.fullName?.[0] || `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      phone: user.attributes?.phone?.[0] ?? user.username ?? '',
      enabled: user.enabled !== false,
      roles: roles.map((r) => r.name),
    };
  }

  private async assignRealmRole(userId: string, roleName: string, token: string): Promise<void> {
    // First, find the role ID for the given roleName
    const rolesUrl = `${this.baseUrl}/admin/realms/${this.realm}/roles/${roleName}`;
    const roleRes = await fetch(rolesUrl, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!roleRes.ok) {
      throw new Error(`Could not find role ${roleName} in realm`);
    }

    const roleData = await roleRes.json();

    // Then, assign it to the user
    const assignUrl = `${this.baseUrl}/admin/realms/${this.realm}/users/${userId}/role-mappings/realm`;
    const assignRes = await fetch(assignUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify([roleData]) // Array of roles
    });

    if (!assignRes.ok) {
      logger.error('Failed to assign role', { status: assignRes.status });
      throw new Error('Could not assign role to user');
    }
  }

  async listUsersByRole(role: string, htxCode: string): Promise<MemberData[]> {
    const token = await this.getAdminToken();
    // shortcut: one large page covers the realm because filtering is client-side; page with first/max past 10000 users per role.
    const usersUrl = `${this.baseUrl}/admin/realms/${this.realm}/roles/${role}/users?max=10000`;

    const res = await fetch(usersUrl, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      logger.error('Failed to list users by role', { status: res.status });
      throw new Error('Could not list users');
    }

    const users = await res.json();
    return users.filter((u: KeycloakUserResponse) => u.attributes?.htx_code?.[0] === htxCode).map((u: KeycloakUserResponse) => ({
      id: u.id,
      email: u.email || u.username,
      full_name: u.attributes?.fullName?.[0] || `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Chưa cập nhật',
      role: role.toUpperCase(),
      is_active: u.enabled, // enabled = true means ACTIVE, false means PENDING
      phone: u.attributes?.phone?.[0] || 'Chưa cập nhật',
      household_id: u.attributes?.htxId?.[0] || null, // we repurpose household_id in UI as htxId for now
      createdTimestamp: u.createdTimestamp,
    }));
  }

  async getUserHtxCode(userId: string): Promise<string | null> {
    const token = await this.getAdminToken();
    const res = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (res.status === 404) return null;
    if (!res.ok) {
      logger.error('Failed to read user', { status: res.status, userId });
      throw new Error('Could not read user');
    }

    const user: KeycloakUserResponse = await res.json();
    return user.attributes?.htx_code?.[0] ?? null;
  }

  async updateUserStatus(userId: string, enabled: boolean): Promise<void> {
    const token = await this.getAdminToken();
    const url = `${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`;

    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ enabled })
    });

    if (!res.ok) {
      logger.error('Failed to update user status', { status: res.status, userId });
      throw new Error('Could not update user status');
    }
  }

  async deleteUser(userId: string): Promise<void> {
    const token = await this.getAdminToken();
    const url = `${this.baseUrl}/admin/realms/${this.realm}/users/${userId}`;

    const res = await fetch(url, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      logger.error('Failed to delete user', { status: res.status, userId });
      throw new Error('Could not delete user');
    }
  }
}
