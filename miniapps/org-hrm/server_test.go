// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
)

const (
	gatewaySecret    = "test-gateway-secret"
	testDepartmentID = "00000000-0000-0000-0000-000000000001"
	testEmployeeID   = "00000000-0000-0000-0000-000000000002"
)

type testStore struct {
	tenant          string
	subject         string
	savedDepartment Department
	savedEmployee   Employee
}

func (s *testStore) Overview(_ context.Context, tenant string) (Overview, error) {
	s.tenant = tenant
	return Overview{Departments: 10, ActiveDepartments: 8, Employees: 24, ActiveEmployees: 19}, nil
}
func (s *testStore) Departments(_ context.Context, tenant string) ([]Department, error) {
	s.tenant = tenant
	return []Department{{ID: testDepartmentID, Code: "OPS", Name: "Vận hành", Active: true}}, nil
}
func (s *testStore) Directory(_ context.Context, tenant, _ string, _ int) ([]Employee, error) {
	s.tenant = tenant
	return []Employee{{ID: testEmployeeID, Code: "EMP01", Name: "<script>alert('x')</script>", DepartmentName: "Vận hành", DepartmentID: testDepartmentID, Title: "Điều phối", Active: true}}, nil
}
func (s *testStore) Employee(_ context.Context, tenant, id string) (Employee, error) {
	s.tenant = tenant
	return Employee{ID: id, Code: "EMP01", Name: "Nhân viên", DepartmentID: testDepartmentID, Active: true}, nil
}
func (s *testStore) Mine(_ context.Context, tenant, subject string) (Employee, error) {
	s.tenant, s.subject = tenant, subject
	if tenant != "DN" || subject != "employee-sub" {
		return Employee{}, errMissing
	}
	return Employee{Code: "EMP01", Name: "Nguyễn Văn An", DepartmentName: "Vận hành", Title: "Điều phối", Active: true}, nil
}
func (s *testStore) SaveDepartment(_ context.Context, tenant string, d Department) error {
	s.tenant, s.savedDepartment = tenant, d
	return nil
}
func (s *testStore) SaveEmployee(_ context.Context, tenant string, e Employee, subject *string) error {
	s.tenant, s.savedEmployee = tenant, e
	if subject != nil {
		s.subject = *subject
	}
	return nil
}

func token(tenant, subject, client string, roles ...string) string {
	data, _ := json.Marshal(map[string]any{
		"htx_code": tenant, "sub": subject, "azp": client,
		"realm_access": map[string][]string{"roles": roles},
	})
	return "Bearer hdr." + base64.RawURLEncoding.EncodeToString(data) + ".sig"
}

func request(handler http.Handler, method, path, secret, authorization string, values url.Values) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(values.Encode()))
	r.Header.Set("X-Dxos-App-Gateway", secret)
	r.Header.Set("Authorization", authorization)
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, r)
	return rec
}

func TestGatewayAndRoleBoundaries(t *testing.T) {
	h := NewServer(&testStore{}, gatewaySecret).Handler()
	tests := []struct {
		path, secret, auth string
		status             int
	}{
		{"/healthz", "", "", 200},
		{"/manage", "", token("DN", "admin", "dx-os-web", "manager"), 403},
		{"/manage", "wrong", token("DN", "admin", "dx-os-web", "manager"), 403},
		{"/manage", gatewaySecret, "", 401},
		{"/manage", gatewaySecret, token("DN", "admin", "dx-os-apps-actor", "manager"), 401},
		{"/manage", gatewaySecret, token("DN", "admin", "dxos-apps-actor", "manager"), 401},
		{"/manage", gatewaySecret, token("DN", "admin", "dxos-agent-dn", "manager"), 401},
		{"/manage", gatewaySecret, token("DN", "admin", "dx-os-web", "manager", "agent"), 401},
		{"/manage", gatewaySecret, token("DN*", "admin", "dx-os-web", "manager"), 401},
		{"/manage", gatewaySecret, token("DN", "admin", "dx-os-web", "farmer"), 403},
		{"/manage", gatewaySecret, token("DN", "admin", "dx-os-web", "manager"), 200},
		{"/manage", gatewaySecret, token("DN", "admin", "dx-os-web", "officer"), 200},
		{"/dashboards/overview", gatewaySecret, token("DN", "admin", "dx-os-web", "accountant"), 200},
		{"/dashboards/overview", gatewaySecret, token("DN", "admin", "dx-os-web", "farmer"), 403},
		{"/payroll", gatewaySecret, token("DN", "admin", "dx-os-web", "manager"), 404},
	}
	for _, tc := range tests {
		rec := request(h, http.MethodGet, tc.path, tc.secret, tc.auth, nil)
		if rec.Code != tc.status {
			t.Fatalf("%+v: got %d, body %s", tc, rec.Code, rec.Body.String())
		}
	}
	rec := request(NewServer(&testStore{}, "").Handler(), http.MethodGet, "/manage", "", token("DN", "admin", "dx-os-web", "manager"), nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing gateway configuration: got %d", rec.Code)
	}
}

func TestMineUsesOnlyAuthenticatedTenantAndSubject(t *testing.T) {
	store := &testStore{}
	h := NewServer(store, gatewaySecret).Handler()
	path := "/mine?theme=dark&htx_code=TN&sub=somebody-else&employee=unrelated"
	for _, role := range []string{"farmer", "officer", "accountant", "manager"} {
		rec := request(h, http.MethodGet, path, gatewaySecret, token("DN", "employee-sub", "dx-os-web", role), nil)
		if rec.Code != http.StatusOK || store.tenant != "DN" || store.subject != "employee-sub" {
			t.Fatalf("%s: got %d and scope %q/%q", role, rec.Code, store.tenant, store.subject)
		}
		body := rec.Body.String()
		if !strings.Contains(body, "Nguyễn Văn An") || !strings.Contains(body, `data-theme="dark"`) || strings.Contains(body, "somebody-else") {
			t.Fatalf("unexpected profile for %s: %s", role, body)
		}
	}
	denied := request(h, http.MethodGet, path, gatewaySecret, token("TN", "employee-sub", "dx-os-web", "farmer"), nil)
	if denied.Code != http.StatusOK || strings.Contains(denied.Body.String(), "Nguyễn Văn An") {
		t.Fatalf("profile leaked across tenants: %d %s", denied.Code, denied.Body.String())
	}
}

func TestManagerWritesRequireFormTokenAndIgnoreSuppliedTenant(t *testing.T) {
	store := &testStore{}
	h := NewServer(store, gatewaySecret).Handler()
	manager := token("DN", "manager-sub", "dx-os-web", "manager")
	rec := request(h, http.MethodGet, "/manage?theme=dark", gatewaySecret, manager, nil)
	formToken := regexp.MustCompile(`name="csrf" value="([^"]+)"`).FindStringSubmatch(rec.Body.String())
	if len(formToken) != 2 {
		t.Fatalf("manager form token missing: %s", rec.Body.String())
	}
	values := url.Values{"code": {"OPS"}, "name": {"Vận hành"}, "active": {"true"}, "htx_code": {"other"}}
	rec = request(h, http.MethodPost, "/manage/departments?csrf="+formToken[1], gatewaySecret, manager, values)
	if rec.Code != http.StatusForbidden || store.savedDepartment.Code != "" {
		t.Fatalf("missing body token: got %d", rec.Code)
	}
	values.Set("csrf", formToken[1])
	for _, auth := range []string{
		token("DN", "manager-sub", "dx-os-web", "officer"),
		token("DN", "manager-sub", "dx-os-web", "accountant"),
		token("DN", "other-manager", "dx-os-web", "manager"),
		token("TN", "manager-sub", "dx-os-web", "manager"),
	} {
		rec := request(h, http.MethodPost, "/manage/departments", gatewaySecret, auth, values)
		if rec.Code != http.StatusForbidden || store.savedDepartment.Code != "" {
			t.Fatalf("unauthorized write: %d", rec.Code)
		}
	}
	rec = request(h, http.MethodPost, "/manage/departments?theme=dark", gatewaySecret, manager, values)
	if rec.Code != http.StatusSeeOther || store.savedDepartment.Code != "OPS" || store.tenant != "DN" {
		t.Fatalf("manager write: got %d and %+v in %q", rec.Code, store.savedDepartment, store.tenant)
	}
	if location := rec.Header().Get("Location"); !strings.HasPrefix(location, "/apps/org-hrm/manage?") || !strings.Contains(location, "theme=dark") {
		t.Fatalf("post redirect lost scope or theme: %q", location)
	}
}

func TestDirectoryEscapesContentAndDoesNotShowManagerFormsToStaff(t *testing.T) {
	h := NewServer(&testStore{}, gatewaySecret).Handler()
	rec := request(h, http.MethodGet, "/manage?theme=light", gatewaySecret, token("DN", "manager-sub", "dx-os-web", "officer"), nil)
	body := rec.Body.String()
	if rec.Code != http.StatusOK || strings.Contains(body, "<script>") || !strings.Contains(body, "&lt;script&gt;") ||
		strings.Contains(body, "name=\"csrf\"") || !strings.Contains(body, `data-theme="light"`) {
		t.Fatalf("unexpected directory: %d %s", rec.Code, body)
	}
	if !strings.Contains(rec.Header().Get("Content-Security-Policy"), "script-src 'none'") ||
		rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("private page missing no-cache/no-script protection")
	}
}

func TestEmployeeLinkChangesRequireTheEmployeeFormToken(t *testing.T) {
	store := &testStore{subject: "existing-sub"}
	h := NewServer(store, gatewaySecret).Handler()
	manager := token("DN", "manager-sub", "dx-os-web", "manager")
	rec := request(h, http.MethodGet, "/manage?employee="+testEmployeeID, gatewaySecret, manager, nil)
	body := rec.Body.String()
	if rec.Code != http.StatusOK || strings.Contains(body, "existing-sub") {
		t.Fatalf("edit exposed the linked subject: %d %s", rec.Code, body)
	}
	formTokens := regexp.MustCompile(`name="csrf" value="([^"]+)"`).FindAllStringSubmatch(body, -1)
	if len(formTokens) != 2 {
		t.Fatalf("manager form tokens missing: %s", body)
	}
	values := url.Values{
		"id": {testEmployeeID}, "department_id": {testDepartmentID}, "code": {" emp01 "},
		"name": {"Nhân viên"}, "title": {"Điều phối"}, "active": {"true"}, "csrf": {formTokens[0][1]},
	}
	rec = request(h, http.MethodPost, "/manage/employees", gatewaySecret, manager, values)
	if rec.Code != http.StatusForbidden || store.savedEmployee.ID != "" {
		t.Fatalf("other form token allowed an employee write: %d", rec.Code)
	}

	values.Set("csrf", formTokens[1][1])
	rec = request(h, http.MethodPost, "/manage/employees", gatewaySecret, manager, values)
	if rec.Code != http.StatusSeeOther || store.savedEmployee.Code != "EMP01" ||
		store.savedEmployee.DepartmentID != testDepartmentID || store.subject != "existing-sub" {
		t.Fatalf("blank account edit did not preserve the link: %d, %+v, %s", rec.Code, store.savedEmployee, store.subject)
	}

	values.Set("user_sub", "new-sub")
	values.Set("unlink", "true")
	rec = request(h, http.MethodPost, "/manage/employees", gatewaySecret, manager, values)
	if rec.Code != http.StatusBadRequest || store.subject != "existing-sub" {
		t.Fatalf("ambiguous account action accepted: %d, %s", rec.Code, store.subject)
	}

	values.Del("user_sub")
	rec = request(h, http.MethodPost, "/manage/employees", gatewaySecret, manager, values)
	if rec.Code != http.StatusSeeOther || store.subject != "" {
		t.Fatalf("could not unlink the profile: %d, %s", rec.Code, store.subject)
	}
}

func TestDashboardCardsExposeOnlyTenantTotalsToStaff(t *testing.T) {
	store := &testStore{}
	h := NewServer(store, gatewaySecret).Handler()
	const path = "/dashboards/cards?htx_code=OTHER"
	for _, role := range []string{"manager", "officer", "accountant"} {
		rec := request(h, http.MethodGet, path, gatewaySecret, token("DN", "staff-sub", "dx-os-web", role), nil)
		if rec.Code != http.StatusOK || store.tenant != "DN" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
			t.Fatalf("%s: got %d for tenant %q: %s", role, rec.Code, store.tenant, rec.Body.String())
		}
		var payload struct {
			Cards []struct {
				Label string `json:"label_vi"`
				Value int64  `json:"value"`
				Href  string `json:"href"`
			} `json:"cards"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		wantLabels := []string{"Phòng ban", "Phòng ban hoạt động", "Hồ sơ nhân sự", "Đang làm việc"}
		wantValues := []int64{10, 8, 24, 19}
		if len(payload.Cards) != len(wantLabels) {
			t.Fatalf("got %d dashboard cards", len(payload.Cards))
		}
		for i, card := range payload.Cards {
			if card.Label != wantLabels[i] || card.Value != wantValues[i] || card.Href != "/manage" {
				t.Fatalf("unexpected card %d: %+v", i, card)
			}
		}
	}
	store.tenant = ""
	for _, role := range []string{"farmer", "other"} {
		rec := request(h, http.MethodGet, path, gatewaySecret, token("DN", "user-sub", "dx-os-web", role), nil)
		if rec.Code != http.StatusForbidden || store.tenant != "" {
			t.Fatalf("%s reached aggregate: %d, %q", role, rec.Code, store.tenant)
		}
	}
}
