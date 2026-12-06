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

const testSecret = "org-erp-test-only-gateway-secret"

type memoryStore struct {
	assets map[string]map[string]Asset
}

func (s *memoryStore) List(_ context.Context, tenant, holder, after string) ([]Asset, error) {
	var result []Asset
	for code, asset := range s.assets[tenant] {
		if code > after && (holder == "" || asset.HolderSub == holder && asset.Status == "ASSIGNED") {
			result = append(result, asset)
		}
	}
	return result, nil
}

func (s *memoryStore) Get(_ context.Context, tenant, code string) (Asset, error) {
	asset, exists := s.assets[tenant][code]
	if !exists {
		return Asset{}, errNotFound
	}
	return asset, nil
}

func (s *memoryStore) Register(_ context.Context, tenant string, asset Asset) error {
	if s.assets[tenant] == nil {
		s.assets[tenant] = make(map[string]Asset)
	}
	if _, exists := s.assets[tenant][asset.Code]; exists {
		return errDuplicateCode
	}
	s.assets[tenant][asset.Code] = asset
	return nil
}

func (s *memoryStore) Publish(ctx context.Context, tenant, code, token, location, _ string, revision int64) error {
	asset, err := s.Get(ctx, tenant, code)
	if err != nil {
		return err
	}
	if asset.Token != "" && asset.QRRevision-1 == revision {
		return nil
	}
	if asset.Token != "" || asset.QRRevision != revision {
		return errPublicationChanged
	}
	asset.Token, asset.Location = token, location
	asset.QRRevision++
	s.assets[tenant][code] = asset
	return nil
}

func (s *memoryStore) Revoke(ctx context.Context, tenant, code string, revision int64) error {
	asset, err := s.Get(ctx, tenant, code)
	if err != nil {
		return err
	}
	if asset.Token == "" || asset.QRRevision != revision {
		return errPublicationChanged
	}
	asset.Token, asset.Location = "", ""
	asset.QRRevision++
	s.assets[tenant][code] = asset
	return nil
}

func (s *memoryStore) Public(_ context.Context, tenant, token string) (PublicAsset, error) {
	for _, asset := range s.assets[tenant] {
		if asset.Token == token {
			return asset.PublicAsset, nil
		}
	}
	return PublicAsset{}, errNotFound
}

func bearer(tenant, sub, role, client string) string {
	payload, _ := json.Marshal(map[string]any{
		"htx_code": tenant, "sub": sub, "azp": client,
		"realm_access": map[string][]string{"roles": {role}},
	})
	return "Bearer e30." + base64.RawURLEncoding.EncodeToString(payload) + ".c2ln"
}

func request(handler http.Handler, method, path, secret, token string, form url.Values) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(form.Encode()))
	req.Header.Set("X-Dxos-App-Gateway", secret)
	req.Header.Set("Authorization", token)
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func assertStatus(t *testing.T, rec *httptest.ResponseRecorder, status int) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("HTTP %d, wanted %d: %s", rec.Code, status, rec.Body.String())
	}
}

func csrf(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	match := regexp.MustCompile(`name="csrf" value="([^"]+)"`).FindStringSubmatch(rec.Body.String())
	if len(match) != 2 {
		t.Fatal("form is missing a CSRF token")
	}
	return match[1]
}

func revision(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	match := regexp.MustCompile(`name="revision" value="([0-9]+)"`).FindStringSubmatch(rec.Body.String())
	if len(match) != 2 {
		t.Fatal("form is missing a QR revision")
	}
	return match[1]
}

func newTestServer() (http.Handler, *memoryStore) {
	store := &memoryStore{assets: make(map[string]map[string]Asset)}
	return newServer(store, testSecret, "https://erp.example.test").handler(), store
}

func TestAssetRegistrationAndPublicLabel(t *testing.T) {
	handler, store := newTestServer()
	manager := bearer("DN", "manager-one", "manager", "dxos-web")
	officer := bearer("DN", "officer-one", "officer", "dxos-web")
	farmer := bearer("DN", "holder-private", "farmer", "dxos-web")
	form := url.Values{
		"asset_code": {"PC-001"}, "name": {"Máy tính <office>"}, "category": {"Thiết bị"},
		"purchase_price_vnd": {"98765432"}, "serial_no": {"private-serial"},
		"location_text": {"Private shelf 41"}, "next_maintenance_on": {"2027-01-02"},
		"holder_sub": {"holder-private"}, "htx_code": {"OTHER"},
	}
	page := request(handler, "GET", "/assets?theme=dark", testSecret, officer, nil)
	assertStatus(t, page, http.StatusOK)
	if !strings.Contains(page.Body.String(), `data-theme="dark"`) {
		t.Fatal("theme was dropped")
	}
	form.Set("csrf", csrf(t, page))
	saved := request(handler, "POST", "/assets?theme=dark", testSecret, officer, form)
	assertStatus(t, saved, http.StatusSeeOther)
	if saved.Header().Get("Location") != "/apps/org-erp/assets?theme=dark" {
		t.Fatalf("redirect leaves the app/theme: %q", saved.Header().Get("Location"))
	}
	if store.assets["DN"]["PC-001"].Token != "" || len(store.assets["OTHER"]) != 0 {
		t.Fatal("registration published a token or trusted the submitted tenant")
	}
	assertStatus(t, request(handler, "POST", "/assets", testSecret, officer, form), http.StatusConflict)

	ownAssets := request(handler, "GET", "/assets", testSecret, farmer, nil)
	assertStatus(t, ownAssets, http.StatusOK)
	if !strings.Contains(ownAssets.Body.String(), "PC-001") || strings.Contains(ownAssets.Body.String(), "private-serial") ||
		strings.Contains(ownAssets.Body.String(), "98765432") || strings.Contains(ownAssets.Body.String(), "holder-private") ||
		strings.Contains(ownAssets.Body.String(), `name="csrf"`) {
		t.Fatal("holder did not receive the restricted asset view")
	}
	otherHolder := request(handler, "GET", "/assets", testSecret, bearer("DN", "holder-two", "farmer", "dxos-web"), nil)
	otherTenant := request(handler, "GET", "/assets", testSecret, bearer("OTHER", "holder-private", "farmer", "dxos-web"), nil)
	for _, rec := range []*httptest.ResponseRecorder{otherHolder, otherTenant} {
		assertStatus(t, rec, http.StatusOK)
		if strings.Contains(rec.Body.String(), "PC-001") {
			t.Fatal("asset was visible to a different holder or tenant")
		}
	}

	publishPath := "/assets/PC-001/publish"
	assertStatus(t, request(handler, "GET", "/assets/PC-001/label", testSecret, manager, nil), http.StatusNotFound)
	assertStatus(t, request(handler, "GET", publishPath, testSecret, officer, nil), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", publishPath, testSecret, officer, form), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", "/assets", testSecret, farmer, form), http.StatusForbidden)
	review := request(handler, "GET", publishPath, testSecret, manager, nil)
	assertStatus(t, review, http.StatusOK)
	publication := url.Values{"public_location": {"Kho thiết bị"}}
	assertStatus(t, request(handler, "POST", publishPath, testSecret, manager, publication), http.StatusForbidden)
	publication.Set("csrf", csrf(t, review))
	publication.Set("revision", revision(t, review))
	otherManager := bearer("OTHER", "manager-one", "manager", "dxos-web")
	assertStatus(t, request(handler, "GET", publishPath, testSecret, otherManager, nil), http.StatusNotFound)
	assertStatus(t, request(handler, "POST", publishPath, testSecret, otherManager, publication), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", publishPath, testSecret, manager, publication), http.StatusSeeOther)
	token := store.assets["DN"]["PC-001"].Token
	if !regexp.MustCompile(`^[a-f0-9]{32}$`).MatchString(token) {
		t.Fatalf("invalid 128-bit token %q", token)
	}
	assertStatus(t, request(handler, "POST", publishPath, testSecret, manager, publication), http.StatusSeeOther)
	if store.assets["DN"]["PC-001"].Token != token {
		t.Fatal("retry invalidated an existing QR label")
	}

	path := "/public/DN/asset/" + token
	public := request(handler, "GET", path, testSecret, "", nil)
	assertStatus(t, public, http.StatusOK)
	for _, expected := range []string{"PC-001", "Máy tính &lt;office&gt;", "Thiết bị", "Kho thiết bị", "02/01/2027", "Đã bàn giao"} {
		if !strings.Contains(public.Body.String(), expected) {
			t.Errorf("public page missing %q", expected)
		}
	}
	for _, private := range []string{"98765432", "holder-private", "Private shelf 41", "private-serial", "Kiểm toán", "SHA-256", "csrf"} {
		if strings.Contains(public.Body.String(), private) {
			t.Errorf("public page contains %q", private)
		}
	}
	label := request(handler, "GET", "/assets/PC-001/label", testSecret, manager, nil)
	assertStatus(t, label, http.StatusOK)
	if !strings.Contains(label.Body.String(), "/apps/org-erp"+path) || !strings.Contains(label.Body.String(), "data:image/png;base64,") {
		t.Fatal("printable QR must link to the actual public page")
	}
	if !strings.Contains(label.Body.String(), `href="/apps/org-erp/assets/PC-001/label?print=1" target="_top">Mở bản in</a>`) {
		t.Fatal("label page must let a user open its standalone print view from the sandbox")
	}
	publishedPath := "/apps/org-erp" + path
	assertStatus(t, request(handler, "GET", "/public/OTHER/asset/"+token, testSecret, "", nil), http.StatusNotFound)
	assertStatus(t, request(handler, "GET", publishedPath, testSecret, "", nil), http.StatusNotFound)
	assertStatus(t, request(handler, "GET", path, "", "", nil), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", path, testSecret, "", nil), http.StatusMethodNotAllowed)
	for _, invalidPath := range []string{
		"/public/asset/" + token, path + "/", path + "/anything", "/public//DN/asset/" + token,
		"/public/%44N/asset/" + token, "/public/DN/asset/../asset/" + token, "/publicity/DN/asset/" + token,
	} {
		assertStatus(t, request(handler, "GET", invalidPath, testSecret, "", nil), http.StatusNotFound)
	}
}

func TestGatewayAndPersonRoles(t *testing.T) {
	handler, _ := newTestServer()
	manager := bearer("DN", "manager-one", "manager", "dxos-web")
	assertStatus(t, request(handler, "GET", "/healthz", "", "", nil), http.StatusOK)
	assertStatus(t, request(handler, "GET", "/assets", "", manager, nil), http.StatusForbidden)
	assertStatus(t, request(handler, "GET", "/assets", "wrong", manager, nil), http.StatusForbidden)
	assertStatus(t, request(handler, "GET", "/assets", testSecret, "", nil), http.StatusUnauthorized)
	assertStatus(t, request(handler, "GET", "/assets", testSecret, bearer("DN", "observer", "observer", "dxos-web"), nil), http.StatusForbidden)
	assertStatus(t, request(handler, "GET", "/assets", testSecret, bearer("DN", "approver", "manager", "dxos-apps-actor"), nil), http.StatusUnauthorized)
	assertStatus(t, request(handler, "GET", "/assets", testSecret, bearer("DN", "worker", "manager", "dxos-agent-DN"), nil), http.StatusUnauthorized)
	assertStatus(t, request(handler, "GET", "/assets", testSecret, bearer("invalid htx", "manager-one", "manager", "dxos-web"), nil), http.StatusUnauthorized)

	accountant := bearer("DN", "accountant-one", "accountant", "dxos-web")
	assertStatus(t, request(handler, "GET", "/assets", testSecret, accountant, nil), http.StatusOK)
	assertStatus(t, request(handler, "POST", "/assets", testSecret, accountant, url.Values{}), http.StatusForbidden)
}

func TestRevocationClosesOldQRAndRejectsStaleForms(t *testing.T) {
	handler, store := newTestServer()
	manager := bearer("DN", "manager-one", "manager", "dxos-web")
	accountant := bearer("DN", "accountant-one", "accountant", "dxos-web")
	store.assets["DN"] = map[string]Asset{"A1": {PublicAsset: PublicAsset{Code: "A1", Name: "Máy tính"}}}

	path := "/assets/A1/publish"
	preview := request(handler, "GET", path, testSecret, manager, nil)
	initial := url.Values{"csrf": {csrf(t, preview)}, "revision": {revision(t, preview)}}
	assertStatus(t, request(handler, "POST", path, testSecret, manager, initial), http.StatusSeeOther)
	first := publicPath("DN", store.assets["DN"]["A1"].Token)
	assertStatus(t, request(handler, "GET", first, testSecret, "", nil), http.StatusOK)
	label := request(handler, "GET", "/assets/A1/label", testSecret, manager, nil)
	revocation := url.Values{"csrf": {csrf(t, label)}, "revision": {revision(t, label)}}
	revokePath := "/assets/A1/revoke"
	assertStatus(t, request(handler, "POST", revokePath, testSecret, accountant, revocation), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", revokePath, testSecret, manager, url.Values{}), http.StatusForbidden)
	assertStatus(t, request(handler, "POST", revokePath, testSecret, manager, revocation), http.StatusSeeOther)
	assertStatus(t, request(handler, "GET", first, testSecret, "", nil), http.StatusNotFound)
	assertStatus(t, request(handler, "POST", path, testSecret, manager, initial), http.StatusConflict)

	preview = request(handler, "GET", path, testSecret, manager, nil)
	republication := url.Values{"csrf": {csrf(t, preview)}, "revision": {revision(t, preview)}}
	assertStatus(t, request(handler, "POST", path, testSecret, manager, republication), http.StatusSeeOther)
	second := publicPath("DN", store.assets["DN"]["A1"].Token)
	if first == second {
		t.Fatal("republishing reused the revoked token")
	}
	assertStatus(t, request(handler, "POST", revokePath, testSecret, manager, revocation), http.StatusConflict)
	assertStatus(t, request(handler, "GET", first, testSecret, "", nil), http.StatusNotFound)
	assertStatus(t, request(handler, "GET", second, testSecret, "", nil), http.StatusOK)
}
