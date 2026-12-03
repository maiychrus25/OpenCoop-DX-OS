// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

// Converted to the Workspace shell (PO decision W3-15, section 3; sign-out first, it is a security behaviour). Core's version opened the
// sidebar footer, which the Workspace shell does not have. Here the account dialog "Hồ sơ người dùng" (WorkspaceOverlays.tsx,
// ProfileModal) opens from the tenant button of the system bar (WorkspaceShell.tsx, aria-label "Hợp tác xã và tài khoản …", shown above
// 1150 px), and its "Đăng xuất" runs signOutAction (app/actions/signout-action.ts). The role is manager, as in Core. After sign-out the
// web session is gone (a protected page asks for login again) and the Keycloak session is gone too: "Đăng nhập" must show the Keycloak
// username field, not sign the person back in. The real Keycloak login is used, so the stack must run: E2E_CORE=1.
import { test, expect } from '@playwright/test';
import { SMOKE_PASSWORD, keycloakLogin } from './helpers/keycloak-login';

test.describe('Sign-out Flow', () => {
  test('signs out from the account dialog, goes to login, and a protected page then asks for login again', async ({ page }) => {
    expect(process.env.E2E_CORE, 'the real stack is needed: set E2E_CORE=1').toBeTruthy();
    await keycloakLogin(page, 'smoke_manager_tc', SMOKE_PASSWORD, 'manager', false);

    await page.getByRole('button', { name: /^Hợp tác xã và tài khoản/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Hồ sơ người dùng' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Tài khoản của tôi' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Đăng xuất', exact: true }).click();

    await page.waitForURL('**/login');
    expect(page.url()).toContain('/login');

    await page.goto('/manager/dashboard');
    await expect(page).toHaveURL(/\/login/);

    // The Keycloak session must have ended too: signing in again asks for the password.
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.locator('#username')).toBeVisible();
  });
});
