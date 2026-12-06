// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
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
)

const (
	appPrefix    = "/apps/org-hrm"
	overviewPath = "/dashboards/overview"
	managePath   = "/manage"
	minePath     = "/mine"
	maxFormBody  = 12 << 10
)

//go:embed templates/pages.html
var pagesHTML string

//go:embed templates/hrm.css
var pageCSS string

var (
	pages         = template.Must(template.New("pages").Parse(pagesHTML))
	tenantPattern = regexp.MustCompile(`^[A-Z0-9_-]{1,20}$`)
	codePattern   = regexp.MustCompile(`^[A-Z0-9_-]{1,24}$`)
	idPattern     = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
	staffRoles    = []string{"manager", "accountant", "officer"}
	userRoles     = []string{"manager", "accountant", "officer", "farmer"}
)

type Server struct {
	store  Store
	secret string
}

func NewServer(store Store, secret string) *Server {
	return &Server{store: store, secret: secret}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+overviewPath, s.protected(staffRoles, s.overview))
	mux.HandleFunc("GET /dashboards/cards", s.protected(staffRoles, s.dashboardCards))
	mux.HandleFunc("GET "+managePath, s.protected(staffRoles, s.manage))
	mux.HandleFunc("GET "+minePath, s.protected(userRoles, s.mine))
	mux.HandleFunc("GET "+minePath+"/hrm.css", s.protected(userRoles, func(w http.ResponseWriter, _ *http.Request, _ claims) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		_, _ = w.Write([]byte(pageCSS))
	}))
	mux.HandleFunc("POST /manage/departments", s.protected([]string{"manager"}, s.saveDepartment))
	mux.HandleFunc("POST /manage/employees", s.protected([]string{"manager"}, s.saveEmployee))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/healthz" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("ok"))
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'self'; base-uri 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if s.secret == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Dxos-App-Gateway")), []byte(s.secret)) != 1 {
			http.Error(w, "Yêu cầu không qua cổng ứng dụng", http.StatusForbidden)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		mux.ServeHTTP(w, r.WithContext(ctx))
	})
}

type claims struct {
	Sub         string `json:"sub"`
	Tenant      string `json:"htx_code"`
	Client      string `json:"azp"`
	RealmAccess struct {
		Roles []string `json:"roles"`
	} `json:"realm_access"`
}

func (c claims) hasRole(role string) bool { return slices.Contains(c.RealmAccess.Roles, role) }

// APISIX verifies the TLS-terminated web session's access token before forwarding on its private listener.
// Identity is taken only from that token after the independent gateway check.
func readClaims(authorization string) (claims, bool) {
	value, ok := strings.CutPrefix(authorization, "Bearer ")
	parts := strings.Split(value, ".")
	if !ok || len(parts) != 3 || parts[0] == "" || parts[2] == "" {
		return claims{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return claims{}, false
	}
	var c claims
	if json.Unmarshal(raw, &c) != nil || !tenantPattern.MatchString(c.Tenant) || !validSubject(c.Sub) ||
		c.Client == "dxos-apps-actor" || c.Client == "dx-os-apps-actor" || strings.HasPrefix(c.Client, "dxos-agent-") ||
		c.hasRole("agent") {
		return claims{}, false
	}
	return c, true
}

func (s *Server) protected(roles []string, serve func(http.ResponseWriter, *http.Request, claims)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, ok := readClaims(r.Header.Get("Authorization"))
		if !ok {
			http.Error(w, "Cần đăng nhập", http.StatusUnauthorized)
			return
		}
		for _, role := range roles {
			if c.hasRole(role) {
				serve(w, r, c)
				return
			}
		}
		http.Error(w, "Vai trò của bạn không dùng được trang này", http.StatusForbidden)
	}
}

type page struct {
	Title, Path, Theme, Query, Previous, Next, Notice, FormError, DepartmentToken, EmployeeToken string
	Staff, Manage                                                                                bool
	Overview                                                                                     Overview
	Departments                                                                                  []Department
	Employees                                                                                    []Employee
	DepartmentForm                                                                               *Department
	EmployeeForm                                                                                 *Employee
	Profile                                                                                      *Employee
	AccountID                                                                                    string
}

func newPage(r *http.Request, c claims, path, title string) page {
	return page{
		Title: title, Path: path, Theme: theme(r), Manage: c.hasRole("manager"),
		Staff: slices.ContainsFunc(staffRoles, c.hasRole),
	}
}

func theme(r *http.Request) string {
	switch value := r.URL.Query().Get("theme"); value {
	case "light", "dark":
		return value
	default:
		return ""
	}
}

func pageURL(path, theme string, values url.Values) string {
	if values == nil {
		values = url.Values{}
	}
	if theme != "" {
		values.Set("theme", theme)
	}
	target := url.URL{Path: appPrefix + path, RawQuery: values.Encode()}
	return target.String()
}

func (p page) Link(path string) string { return pageURL(path, p.Theme, nil) }

func (p page) Edit(kind, id string) string {
	return pageURL(managePath, p.Theme, url.Values{kind: {id}})
}

func render(w http.ResponseWriter, status int, p page) {
	var body bytes.Buffer
	if err := pages.Execute(&body, p); err != nil {
		log.Print("HRM template render failed")
		http.Error(w, "Không thể mở trang nhân sự", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body.Bytes())
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request, c claims) {
	p := newPage(r, c, overviewPath, "Tổng quan nhân sự")
	summary, err := s.store.Overview(r.Context(), c.Tenant)
	if err != nil {
		renderStorageError(w)
		return
	}
	p.Overview = summary
	render(w, http.StatusOK, p)
}

type dashboardCard struct {
	Label string `json:"label_vi"`
	Value int64  `json:"value"`
	Href  string `json:"href"`
}

func (s *Server) dashboardCards(w http.ResponseWriter, r *http.Request, c claims) {
	summary, err := s.store.Overview(r.Context(), c.Tenant)
	if err != nil {
		renderStorageError(w)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(struct {
		Cards []dashboardCard `json:"cards"`
	}{Cards: []dashboardCard{
		{Label: "Phòng ban", Value: summary.Departments, Href: managePath},
		{Label: "Phòng ban hoạt động", Value: summary.ActiveDepartments, Href: managePath},
		{Label: "Hồ sơ nhân sự", Value: summary.Employees, Href: managePath},
		{Label: "Đang làm việc", Value: summary.ActiveEmployees, Href: managePath},
	}})
}

func (s *Server) mine(w http.ResponseWriter, r *http.Request, c claims) {
	p := newPage(r, c, minePath, "Hồ sơ cá nhân")
	profile, err := s.store.Mine(r.Context(), c.Tenant, c.Sub)
	switch {
	case err == nil:
		p.Profile = &profile
	case errors.Is(err, errMissing):
		p.AccountID = c.Sub
	default:
		renderStorageError(w)
		return
	}
	render(w, http.StatusOK, p)
}

func renderStorageError(w http.ResponseWriter) {
	log.Print("HRM storage operation failed")
	http.Error(w, "Chưa truy cập được dữ liệu nhân sự. Vui lòng thử lại.", http.StatusServiceUnavailable)
}

func (s *Server) manage(w http.ResponseWriter, r *http.Request, c claims) {
	p := newPage(r, c, managePath, "Phòng ban và nhân sự")
	if p.Manage && r.URL.Query().Get("saved") == "department" {
		p.Notice = "Đã lưu phòng ban."
	}
	if p.Manage && r.URL.Query().Get("saved") == "employee" {
		p.Notice = "Đã lưu hồ sơ nhân sự."
	}
	s.renderManage(w, r, c, http.StatusOK, p)
}

func (s *Server) renderManage(w http.ResponseWriter, r *http.Request, c claims, status int, p page) {
	query := r.URL.Query()
	p.Query = strings.TrimSpace(query.Get("q"))
	pageNumber := 1
	if rawPage := query.Get("page"); rawPage != "" {
		var err error
		pageNumber, err = strconv.Atoi(rawPage)
		if err != nil || pageNumber < 1 || pageNumber > 10000 {
			http.Error(w, "Số trang không hợp lệ", http.StatusBadRequest)
			return
		}
	}
	if !validText(p.Query, 0, 120) {
		http.Error(w, "Từ khóa không hợp lệ", http.StatusBadRequest)
		return
	}
	var err error
	p.Departments, err = s.store.Departments(r.Context(), c.Tenant)
	if err != nil {
		renderStorageError(w)
		return
	}
	p.Employees, err = s.store.Directory(r.Context(), c.Tenant, p.Query, (pageNumber-1)*directoryPageSize)
	if err != nil {
		renderStorageError(w)
		return
	}
	if len(p.Employees) > directoryPageSize {
		p.Employees = p.Employees[:directoryPageSize]
		p.Next = pageURL(managePath, p.Theme, url.Values{"q": {p.Query}, "page": {strconv.Itoa(pageNumber + 1)}})
	}
	if pageNumber > 1 {
		p.Previous = pageURL(managePath, p.Theme, url.Values{"q": {p.Query}, "page": {strconv.Itoa(pageNumber - 1)}})
	}

	if p.Manage {
		p.DepartmentToken = s.csrf(c, "/manage/departments")
		p.EmployeeToken = s.csrf(c, "/manage/employees")
		if status == http.StatusOK {
			if id := query.Get("department"); id != "" {
				i := slices.IndexFunc(p.Departments, func(d Department) bool { return d.ID == id })
				if i == -1 {
					http.NotFound(w, r)
					return
				}
				p.DepartmentForm = &p.Departments[i]
			}
			if id := query.Get("employee"); id != "" {
				if !idPattern.MatchString(id) {
					http.NotFound(w, r)
					return
				}
				e, err := s.store.Employee(r.Context(), c.Tenant, id)
				if errors.Is(err, errMissing) {
					http.NotFound(w, r)
					return
				}
				if err != nil {
					renderStorageError(w)
					return
				}
				p.EmployeeForm = &e
			}
		}
	}
	render(w, status, p)
}

func validText(value string, min, max int) bool {
	n := utf8.RuneCountInString(value)
	return utf8.ValidString(value) && n >= min && n <= max && !strings.ContainsFunc(value, unicode.IsControl)
}

func validSubject(subject string) bool {
	return subject == strings.TrimSpace(subject) && validText(subject, 1, 255)
}

func (s *Server) csrf(c claims, action string) string {
	mac := hmac.New(sha256.New, []byte(s.secret))
	_, _ = mac.Write([]byte("org-hrm/csrf\x00" + c.Tenant + "\x00" + c.Sub + "\x00" + action))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Server) form(w http.ResponseWriter, r *http.Request, c claims) (url.Values, bool) {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/x-www-form-urlencoded" {
		http.Error(w, "Định dạng biểu mẫu không hợp lệ", http.StatusUnsupportedMediaType)
		return nil, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxFormBody)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "Biểu mẫu không hợp lệ", http.StatusBadRequest)
		return nil, false
	}
	token := []byte(r.PostForm.Get("csrf"))
	if !hmac.Equal(token, []byte(s.csrf(c, r.URL.Path))) {
		http.Error(w, "Biểu mẫu hết hiệu lực. Hãy mở lại trang và thử lại.", http.StatusForbidden)
		return nil, false
	}
	return r.PostForm, true
}

func (s *Server) saveDepartment(w http.ResponseWriter, r *http.Request, c claims) {
	form, ok := s.form(w, r, c)
	if !ok {
		return
	}
	d := Department{ID: form.Get("id"), Code: strings.ToUpper(strings.TrimSpace(form.Get("code"))),
		Name: strings.TrimSpace(form.Get("name")), Active: form.Get("active") == "true"}
	var err error
	if !validID(d.ID) || !codePattern.MatchString(d.Code) || !validText(d.Name, 1, 120) || !validActive(form.Get("active")) {
		err = errInvalidForm
	} else {
		err = s.store.SaveDepartment(r.Context(), c.Tenant, d)
	}
	p := newPage(r, c, managePath, "Phòng ban và nhân sự")
	p.DepartmentForm = &d
	s.finishWrite(w, r, c, p, err, "department")
}

func (s *Server) saveEmployee(w http.ResponseWriter, r *http.Request, c claims) {
	form, ok := s.form(w, r, c)
	if !ok {
		return
	}
	e := Employee{ID: form.Get("id"), Code: strings.ToUpper(strings.TrimSpace(form.Get("code"))),
		Name: strings.TrimSpace(form.Get("name")), Title: strings.TrimSpace(form.Get("title")),
		DepartmentID: form.Get("department_id"), Active: form.Get("active") == "true"}
	inputSubject := strings.TrimSpace(form.Get("user_sub"))
	unlink := form.Get("unlink") == "true"
	var subject *string
	if unlink || inputSubject != "" {
		subject = &inputSubject
	}
	var err error
	if !validID(e.ID) || !validID(e.DepartmentID) || !codePattern.MatchString(e.Code) || !validText(e.Name, 1, 120) ||
		!validText(e.Title, 0, 120) || !validActive(form.Get("active")) ||
		(inputSubject != "" && (!validSubject(inputSubject) || unlink)) {
		err = errInvalidForm
	} else {
		err = s.store.SaveEmployee(r.Context(), c.Tenant, e, subject)
	}
	p := newPage(r, c, managePath, "Phòng ban và nhân sự")
	p.EmployeeForm = &e
	s.finishWrite(w, r, c, p, err, "employee")
}

func validID(id string) bool        { return id == "" || idPattern.MatchString(id) }
func validActive(value string) bool { return value == "true" || value == "false" }

var errInvalidForm = errors.New("invalid form")

func (s *Server) finishWrite(w http.ResponseWriter, r *http.Request, c claims, p page, err error, kind string) {
	status := http.StatusBadRequest
	switch {
	case err == nil:
		http.Redirect(w, r, pageURL(managePath, p.Theme, url.Values{"saved": {kind}}), http.StatusSeeOther)
		return
	case errors.Is(err, errMissing):
		http.NotFound(w, r)
		return
	case errors.Is(err, errInvalidForm):
		if kind == "department" {
			p.FormError = "Kiểm tra lại mã, tên và trạng thái phòng ban."
		} else {
			p.FormError = "Kiểm tra lại mã, họ tên, trạng thái và liên kết tài khoản."
		}
	case errors.Is(err, errConflict):
		status = http.StatusConflict
		p.FormError = "Mã hoặc tài khoản này đã được sử dụng trong đơn vị."
	case errors.Is(err, errReference):
		p.FormError = "Phòng ban được chọn không tồn tại trong đơn vị."
	default:
		renderStorageError(w)
		return
	}
	s.renderManage(w, r, c, status, p)
}
