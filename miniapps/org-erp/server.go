// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"html/template"
	"log"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"rsc.io/qr"
)

const appPrefix = "/apps/org-erp"

//go:embed templates/*.html
var templateFiles embed.FS

var (
	tenantPattern     = regexp.MustCompile(`^[A-Z0-9_-]{1,20}$`)
	assetCodePattern  = regexp.MustCompile(`^[A-Z0-9][A-Z0-9_-]{0,39}$`)
	holderPattern     = regexp.MustCompile(`^[A-Za-z0-9_:.@-]{1,128}$`)
	publicPathPattern = regexp.MustCompile(`^/public/([A-Z0-9_-]{1,20})/asset/([0-9a-f]{32})$`)
	pages             = template.Must(template.New("pages").Funcs(template.FuncMap{
		"day": func(t *time.Time) string { return t.Format("02/01/2006") },
		"status": func(status string) string {
			return map[string]string{
				"IN_STOCK": "Trong kho", "ASSIGNED": "Đã bàn giao", "MAINTENANCE": "Đang bảo trì", "DISPOSED": "Đã thanh lý",
			}[status]
		},
	}).ParseFS(templateFiles, "templates/*.html"))
)

type server struct {
	store      assetStore
	secret     string
	publicBase string
}

func newServer(store assetStore, secret, publicBase string) *server {
	base, err := url.Parse(publicBase)
	if err != nil || (base.Scheme != "https" && base.Scheme != "http") || base.Hostname() == "" ||
		base.User != nil || base.ForceQuery || base.RawQuery != "" || base.Fragment != "" ||
		(base.Path != "" && base.Path != "/") {
		publicBase = ""
	}
	return &server{store: store, secret: secret, publicBase: strings.TrimRight(publicBase, "/")}
}

type person struct {
	Subject string `json:"sub"`
	Tenant  string `json:"htx_code"`
	Client  string `json:"azp"`
	Realm   struct {
		Roles []string `json:"roles"`
	} `json:"realm_access"`
}

// APISIX verifies the signed JWT on protected routes before forwarding it with the app-specific secret.
func readPerson(header string) (person, bool) {
	var caller person
	token, found := strings.CutPrefix(header, "Bearer ")
	parts := strings.Split(token, ".")
	if !found || len(parts) != 3 || parts[0] == "" || parts[2] == "" {
		return caller, false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(payload, &caller) != nil || caller.Subject == "" ||
		!tenantPattern.MatchString(caller.Tenant) || caller.Client == "dxos-apps-actor" ||
		strings.HasPrefix(caller.Client, "dxos-agent-") || caller.has("agent") {
		return caller, false
	}
	return caller, true
}

func (p person) has(role string) bool { return slices.Contains(p.Realm.Roles, role) }

func (p person) office() bool      { return p.has("manager") || p.has("accountant") || p.has("officer") }
func (p person) canRegister() bool { return p.has("manager") || p.has("officer") }
func (p person) canSeePrice() bool { return p.has("manager") || p.has("accountant") }

type assetHandler func(http.ResponseWriter, *http.Request, person)

func requireRole(allowed func(person) bool, run assetHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		caller, ok := readPerson(r.Header.Get("Authorization"))
		if !ok {
			http.Error(w, "Cần đăng nhập", http.StatusUnauthorized)
			return
		}
		if !allowed(caller) {
			http.Error(w, "Vai trò của bạn không dùng được trang này", http.StatusForbidden)
			return
		}
		run(w, r, caller)
	}
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	managers := func(p person) bool { return p.has("manager") }
	mux.HandleFunc("GET /assets", requireRole(func(p person) bool { return p.office() || p.has("farmer") }, s.assets))
	mux.HandleFunc("POST /assets", requireRole(person.canRegister, s.register))
	mux.HandleFunc("GET /assets/{code}/publish", requireRole(managers, s.reviewPublication))
	mux.HandleFunc("POST /assets/{code}/publish", requireRole(managers, s.publish))
	mux.HandleFunc("GET /assets/{code}/label", requireRole(person.office, s.label))
	mux.HandleFunc("POST /assets/{code}/revoke", requireRole(managers, s.revoke))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/healthz" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("ok"))
			return
		}
		if s.secret == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Dxos-App-Gateway")), []byte(s.secret)) != 1 {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}

		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'self'")
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		r = r.WithContext(ctx)

		// Match before ServeMux can redirect an untrusted path to its cleaned version.
		if strings.HasPrefix(r.URL.Path, "/public") {
			s.public(w, r)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

type view struct {
	Title, Theme, Error, CSRF, Tenant, Next, After       string
	CanRegister, CanPublish, Office, SeePrice, PrintMode bool
	Assets                                               []Asset
	Asset                                                Asset
	Public                                               PublicAsset
	QR                                                   template.URL
	PublicPath                                           string
	Form                                                 url.Values
}

func (v view) Href(path string) string {
	if v.Theme != "" {
		if strings.Contains(path, "?") {
			path += "&"
		} else {
			path += "?"
		}
		path += "theme=" + v.Theme
	}
	return appPrefix + path
}

func getTheme(r *http.Request) string {
	theme := r.URL.Query().Get("theme")
	if theme == "light" || theme == "dark" {
		return theme
	}
	return ""
}

func render(w http.ResponseWriter, r *http.Request, status int, page string, data view) {
	data.Theme = getTheme(r)
	var body bytes.Buffer
	if err := pages.ExecuteTemplate(&body, page, data); err != nil {
		fail(w, "render "+page, err)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body.Bytes())
}

func fail(w http.ResponseWriter, operation string, err error) {
	log.Printf("org-erp %s: %T", operation, err)
	http.Error(w, "Hệ thống chưa xử lý được yêu cầu. Vui lòng thử lại.", http.StatusInternalServerError)
}

func redirect(w http.ResponseWriter, r *http.Request, path string) {
	v := view{Theme: getTheme(r)}
	http.Redirect(w, r, v.Href(path), http.StatusSeeOther)
}

func (s *server) csrfToken(p person, path string) string {
	mac := hmac.New(sha256.New, []byte(s.secret))
	_, _ = mac.Write([]byte(p.Tenant + "\x00" + p.Subject + "\x00" + path))
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *server) checkForm(w http.ResponseWriter, r *http.Request, p person) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/x-www-form-urlencoded" {
		http.Error(w, "Dữ liệu biểu mẫu không hợp lệ", http.StatusBadRequest)
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "Dữ liệu biểu mẫu không hợp lệ", http.StatusBadRequest)
		return false
	}
	if !hmac.Equal([]byte(r.PostForm.Get("csrf")), []byte(s.csrfToken(p, r.URL.Path))) {
		http.Error(w, "Biểu mẫu không hợp lệ. Hãy tải lại trang.", http.StatusForbidden)
		return false
	}
	return true
}

func (s *server) assets(w http.ResponseWriter, r *http.Request, p person) {
	s.showAssets(w, r, p, http.StatusOK, "")
}

func (s *server) showAssets(w http.ResponseWriter, r *http.Request, p person, status int, problem string) {
	holder := ""
	if !p.office() {
		holder = p.Subject
	}
	after := r.URL.Query().Get("after")
	if after != "" && !assetCodePattern.MatchString(after) {
		http.Error(w, "Mã phân trang không hợp lệ", http.StatusBadRequest)
		return
	}
	assets, err := s.store.List(r.Context(), p.Tenant, holder, after)
	if err != nil {
		fail(w, "list assets", err)
		return
	}
	data := view{Title: "Tài sản cố định", Assets: assets, Office: p.office(), SeePrice: p.canSeePrice(),
		CanRegister: p.canRegister(), CanPublish: p.has("manager"), Tenant: p.Tenant, After: after,
		Error: problem, Form: r.PostForm}
	if data.CanRegister {
		data.CSRF = s.csrfToken(p, "/assets")
	}
	if len(assets) > assetsPerPage {
		data.Assets = assets[:assetsPerPage]
		data.Next = assets[assetsPerPage-1].Code
	}
	render(w, r, status, "assets", data)
}

func validText(value string, limit int) bool {
	return utf8.ValidString(value) && utf8.RuneCountInString(value) <= limit &&
		strings.IndexFunc(value, unicode.IsControl) == -1
}

func (s *server) register(w http.ResponseWriter, r *http.Request, p person) {
	if !s.checkForm(w, r, p) {
		return
	}
	form := r.PostForm
	price, priceErr := strconv.ParseInt(strings.TrimSpace(form.Get("purchase_price_vnd")), 10, 64)
	a := Asset{
		PublicAsset: PublicAsset{Code: strings.ToUpper(strings.TrimSpace(form.Get("asset_code"))), Name: strings.TrimSpace(form.Get("name")),
			Category: strings.TrimSpace(form.Get("category")), Status: "IN_STOCK"},
		SerialNo: strings.TrimSpace(form.Get("serial_no")), LocationText: strings.TrimSpace(form.Get("location_text")),
		HolderSub: strings.TrimSpace(form.Get("holder_sub")), PurchasePriceVND: price, RegisteredBy: p.Subject,
	}
	problem := ""
	switch {
	case !assetCodePattern.MatchString(a.Code):
		problem = "Mã tài sản dùng tối đa 40 ký tự gồm chữ cái, chữ số, dấu gạch ngang hoặc gạch dưới."
	case a.Name == "" || !validText(a.Name, 120):
		problem = "Nhập tên tài sản từ 1 đến 120 ký tự."
	case a.Category == "" || !validText(a.Category, 80):
		problem = "Nhập nhóm tài sản từ 1 đến 80 ký tự."
	case priceErr != nil || price < 0:
		problem = "Giá mua phải là số nguyên không âm."
	case !validText(a.SerialNo, 120) || !validText(a.LocationText, 120):
		problem = "Mã sê-ri và vị trí nội bộ được dùng tối đa 120 ký tự mỗi trường."
	case a.HolderSub != "" && !holderPattern.MatchString(a.HolderSub):
		problem = "Mã Keycloak của người giữ không hợp lệ."
	}
	if date := form.Get("next_maintenance_on"); date != "" {
		d, err := time.Parse(time.DateOnly, date)
		if err != nil || d.Year() < 1 {
			if problem == "" {
				problem = "Ngày bảo trì kế tiếp không hợp lệ."
			}
		} else {
			a.NextMaintenanceOn = &d
		}
	}
	if problem != "" {
		s.showAssets(w, r, p, http.StatusUnprocessableEntity, problem)
		return
	}
	if a.HolderSub != "" {
		a.Status = "ASSIGNED"
	}
	err := s.store.Register(r.Context(), p.Tenant, a)
	switch {
	case errors.Is(err, errDuplicateCode):
		s.showAssets(w, r, p, http.StatusConflict, "Mã tài sản đã được dùng trong đơn vị.")
	case err != nil:
		fail(w, "register asset", err)
	default:
		redirect(w, r, "/assets")
	}
}

func (s *server) loadAsset(w http.ResponseWriter, r *http.Request, p person) (Asset, bool) {
	code := r.PathValue("code")
	if !assetCodePattern.MatchString(code) {
		http.NotFound(w, r)
		return Asset{}, false
	}
	a, err := s.store.Get(r.Context(), p.Tenant, code)
	if errors.Is(err, errNotFound) {
		http.NotFound(w, r)
	} else if err != nil {
		fail(w, "get asset", err)
	}
	return a, err == nil
}

func (s *server) reviewPublication(w http.ResponseWriter, r *http.Request, p person) {
	a, ok := s.loadAsset(w, r, p)
	if !ok {
		return
	}
	if a.Token != "" {
		redirect(w, r, "/assets/"+a.Code+"/label")
		return
	}
	data := view{Title: "Công bố tem QR", Asset: a, Public: a.PublicAsset, CSRF: s.csrfToken(p, r.URL.Path)}
	render(w, r, http.StatusOK, "publish", data)
}

func (s *server) publish(w http.ResponseWriter, r *http.Request, p person) {
	if !s.checkForm(w, r, p) {
		return
	}
	a, ok := s.loadAsset(w, r, p)
	if !ok {
		return
	}
	revision, ok := formRevision(w, r)
	if !ok {
		return
	}
	location := strings.TrimSpace(r.PostForm.Get("public_location"))
	if !validText(location, 120) {
		data := view{Title: "Công bố tem QR", Asset: a, Public: a.PublicAsset, CSRF: s.csrfToken(p, r.URL.Path),
			Error: "Vị trí công khai được dùng tối đa 120 ký tự.", Form: r.PostForm}
		data.Asset.QRRevision = revision
		render(w, r, http.StatusUnprocessableEntity, "publish", data)
		return
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		fail(w, "generate QR token", err)
		return
	}
	switch err := s.store.Publish(r.Context(), p.Tenant, a.Code, hex.EncodeToString(random[:]), location, p.Subject, revision); {
	case errors.Is(err, errPublicationChanged):
		http.Error(w, "Tem QR đã thay đổi. Hãy tải lại trang.", http.StatusConflict)
	case err != nil:
		fail(w, "publish asset", err)
	default:
		redirect(w, r, "/assets/"+a.Code+"/label")
	}
}

func formRevision(w http.ResponseWriter, r *http.Request) (int64, bool) {
	revision, err := strconv.ParseInt(r.PostForm.Get("revision"), 10, 64)
	if err != nil || revision < 0 {
		http.Error(w, "Phiên bản tem QR không hợp lệ", http.StatusBadRequest)
		return 0, false
	}
	return revision, true
}

func (s *server) revoke(w http.ResponseWriter, r *http.Request, p person) {
	if !s.checkForm(w, r, p) {
		return
	}
	a, ok := s.loadAsset(w, r, p)
	if !ok {
		return
	}
	revision, ok := formRevision(w, r)
	if !ok {
		return
	}
	switch err := s.store.Revoke(r.Context(), p.Tenant, a.Code, revision); {
	case errors.Is(err, errPublicationChanged):
		http.Error(w, "Tem QR đã thay đổi. Hãy tải lại trang.", http.StatusConflict)
	case err != nil:
		fail(w, "revoke asset QR", err)
	default:
		redirect(w, r, "/assets")
	}
}

func publicPath(tenant, token string) string { return "/public/" + tenant + "/asset/" + token }

func (s *server) label(w http.ResponseWriter, r *http.Request, p person) {
	a, ok := s.loadAsset(w, r, p)
	if !ok {
		return
	}
	if a.Token == "" {
		http.NotFound(w, r)
		return
	}
	data := view{Title: "Tem tài sản " + a.Code, Asset: a, PublicPath: publicPath(p.Tenant, a.Token),
		PrintMode: r.URL.Query().Get("print") == "1"}
	if p.has("manager") {
		data.CSRF = s.csrfToken(p, "/assets/"+a.Code+"/revoke")
	}
	if s.publicBase != "" {
		code, err := qr.Encode(s.publicBase+appPrefix+data.PublicPath, qr.M)
		if err != nil {
			fail(w, "encode printable QR", err)
			return
		}
		// The URL consists only of a MIME type and a PNG generated here, with no remote resource.
		data.QR = template.URL("data:image/png;base64," + base64.StdEncoding.EncodeToString(code.PNG()))
	}
	render(w, r, http.StatusOK, "label", data)
}

func (s *server) public(w http.ResponseWriter, r *http.Request) {
	match := publicPathPattern.FindStringSubmatch(r.URL.EscapedPath())
	if len(match) != 3 {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "Chỉ hỗ trợ đọc", http.StatusMethodNotAllowed)
		return
	}
	a, err := s.store.Public(r.Context(), match[1], match[2])
	switch {
	case errors.Is(err, errNotFound):
		http.NotFound(w, r)
	case err != nil:
		fail(w, "get public asset", err)
	default:
		render(w, r, http.StatusOK, "public", view{Title: "Kiểm kê tài sản", Public: a})
	}
}
