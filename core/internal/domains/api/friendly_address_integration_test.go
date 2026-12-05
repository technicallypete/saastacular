//go:build integration

// OS008 (Plan r3 §6.1, §6.2; migration 00025), the port of Beginify G123's route proofs of the Organization address
// shortcut, on the runtime login of a private PostgreSQL migrated to version 25. Real browser sessions are issued by the
// identity Login/Callback against identitytest.Fake and the WorkOS adapter, at origins the production resolver adapter
// (cmd/server originResolver, copied) maps through domains.NewResolver on the runtime pool. Every request goes through
// the mux Handler.Register fills.
//
// TestFriendlyAddressHTTP holds the four focused core proofs (opt-in, opt-out, cross-tenant isolation, share address)
// and the closed refusals; each answer is compared byte-exactly with the closed contract, and every refusal leaves both
// Organizations' rows and friendly address audit rows unchanged. Neither friendly address route writes a domain.request
// record.
//
// TestFriendlyAddressNamespaceRace ports G123's five children: the generated label namespace (shape G) and the address
// shortcut namespace never meet, in either order and under concurrency, through the production writers only:
// signup.Service.Provision with an injected label reader, the unchanged provisioning statement with a chosen label under
// the provision writer, and the registered slug and friendly address routes.
//
// Failure messages print codes, bodies of the closed contract and counts, never a credential or a CSRF token. Fails,
// never skips, when settings are absent.
//
// Required environment: DATABASE_NAME, DB_HOST, DB_PORT, DB_MIGRATOR_PASSWORD, DB_RUNTIME_PASSWORD, DB_SUPERUSER,
// DB_SUPERUSER_PASSWORD and APP_ENV.
package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"core/internal/config"
	"core/internal/domains"
	"core/internal/domains/db"
	"core/internal/hostname"
	"core/internal/identity"
	"core/internal/identity/identitytest"
	"core/internal/identity/workos"
	"core/internal/migrate"
	"core/internal/signup"
	"core/internal/tenancy"
	"core/migrations"
)

const (
	ffClient     = "client_01FRIENDLYADDR000000000000"
	ffRootOrigin = "https://localhost:543"
	ffRoute      = "/internal/v1/organization/friendly-address"
	ffResolve    = "/internal/v1/hosts/resolve"
	// ffProvision is the provision writer's constrained provisioning body, the text of signup's sqlProvision (store.go),
	// issued unchanged with a chosen label.
	ffProvision = `SELECT outcome, organization_id::text, slug, generation, target_origin ` +
		`FROM app.signup_provision_organization($1, $2, $3, $4, $5, $6, $7, $8)`
)

// ffOrigins is the production identity host resolver (core/cmd/server originResolver): exact origins the durable resolver
// routes, anything else nowhere.
type ffOrigins struct{ r *domains.Resolver }

func (o ffOrigins) ResolveOrigin(ctx context.Context, q identity.Querier, origin string) (identity.HostResolution, error) {
	host, ok := strings.CutPrefix(origin, "https://")
	if !ok || host == "" || strings.ContainsAny(host, "/?#@") {
		return identity.HostResolution{}, nil
	}
	res, err := o.r.ResolveWith(ctx, q, host)
	if err != nil {
		return identity.HostResolution{}, err
	}
	if !res.Routing || res.Host.Origin() != origin {
		return identity.HostResolution{}, nil
	}
	return identity.HostResolution{Kind: string(res.Kind), OrganizationID: res.OrganizationID, Routing: true}, nil
}

// ffChecker and ffTLS complete the handler configuration; the friendly address routes never reach DNS or TLS.
type ffChecker struct{}

func (ffChecker) LookupTXT(context.Context, string) ([]string, error) {
	return nil, errors.New("friendly address proof: no DNS")
}

func (ffChecker) LookupCNAME(context.Context, string) (string, error) {
	return "", errors.New("friendly address proof: no DNS")
}

type ffTLS struct{}

func (ffTLS) Request(context.Context, domains.DomainRef) domains.TLSResult {
	return domains.TLSResult{}
}
func (ffTLS) Status(context.Context, domains.DomainRef) domains.TLSResult { return domains.TLSResult{} }
func (ffTLS) Remove(context.Context, domains.DomainRef) domains.TLSResult { return domains.TLSResult{} }

// ffLog is the handler's JSON log sink.
type ffLog struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *ffLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

// take returns and clears what was logged.
func (l *ffLog) take() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	s := l.b.String()
	l.b.Reset()
	return s
}

// ffLabelSeq is a label entropy source answering one block per draw (the last block repeats), counting the draws.
type ffLabelSeq struct {
	blocks [][]byte
	draws  int
}

func (r *ffLabelSeq) Read(p []byte) (int, error) {
	b := r.blocks[min(r.draws, len(r.blocks)-1)]
	r.draws++
	return copy(p, b), nil
}

// ffPool opens a pool on the disposable instance as user.
func ffPool(t *testing.T, cfg migrate.Config, user, pw string) *pgxpool.Pool {
	t.Helper()
	pc, err := pgxpool.ParseConfig("")
	if err != nil {
		t.Fatal(err)
	}
	pc.ConnConfig.Host, pc.ConnConfig.Port, pc.ConnConfig.Database = cfg.Host, uint16(cfg.Port), cfg.Database
	pc.ConnConfig.User, pc.ConnConfig.Password = user, pw
	pc.ConnConfig.ConnectTimeout = 5 * time.Second
	pc.ConnConfig.TLSConfig, pc.ConnConfig.Fallbacks = nil, nil
	pc.MaxConns = 8
	p, err := pgxpool.NewWithConfig(context.Background(), pc)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(p.Close)
	return p
}

// ffHex is n random bytes in lower-case hex.
func ffHex(t *testing.T, n int) string {
	t.Helper()
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(b)
}

// ffState is what the superuser observes of one Organization: its whole row and its friendly address audit rows.
type ffState struct {
	row      string
	stored   bool
	enabled  int
	disabled int
}

// ffSession is one signed-in browser session at its origin.
type ffSession struct {
	cred, csrf, origin string
}

// ffOrigin is the platform host origin of name under the test configuration.
func ffOrigin(name string) string { return "https://" + name + ".localhost:543" }

// ffWant is the exact friendly address answer of an Organization with label and slug (routable, as every test slug is).
func ffWant(label, slug string, enabled bool) string {
	origin := "null"
	if enabled {
		origin = `"` + ffOrigin(slug) + `"`
	}
	return fmt.Sprintf(`{"enabled":%t,"friendly_host":"%s.localhost:543","friendly_origin":%s,"generated_host":"%s.localhost:543","routable":true}`,
		enabled, slug, origin, label) + "\n"
}

// ffErr is the exact closed refusal body.
func ffErr(code string) string { return `{"error":"` + code + `"}` + "\n" }

// ffEnv is one migrated database with the registered routes, the identity service of tenant sessions (production host
// resolver) and the identity service of root signup (the platform root origin).
type ffEnv struct {
	ctx    context.Context
	setup  *pgxpool.Pool // attested superuser: fixtures and setup-side reads only, never an assertion path under test
	pool   *pgxpool.Pool // runtime login
	fake   *identitytest.Fake
	id     *identity.Service
	signup *identity.Service
	ten    *tenancy.Service
	logs   *ffLog
	mux    *http.ServeMux
}

// ffSetup migrates to the tip (version 25), opens the pools, binds a new fake provider namespace and registers the routes.
func ffSetup(t *testing.T) *ffEnv {
	t.Helper()
	ctx := context.Background()
	cfg, err := migrate.LoadConfig(os.Getenv)
	if err != nil {
		t.Fatalf("integration settings: %v", err)
	}
	runtimePW, suUser, suPW := os.Getenv("DB_RUNTIME_PASSWORD"), os.Getenv("DB_SUPERUSER"), os.Getenv("DB_SUPERUSER_PASSWORD")
	if runtimePW == "" || suUser == "" || suPW == "" {
		t.Fatal("integration settings: DB_RUNTIME_PASSWORD, DB_SUPERUSER and DB_SUPERUSER_PASSWORD are required")
	}
	r, err := migrate.Open(ctx, cfg, migrations.FS)
	if err != nil {
		t.Fatalf("open migrator: %v", err)
	}
	var out bytes.Buffer
	err = r.Up(ctx, &out)
	_ = r.Close()
	if err != nil || !strings.HasSuffix(out.String(), "current_version\t29\n") { // OS005: tip 29
		t.Fatalf("migrate up: %v %q", err, out.String())
	}
	e := &ffEnv{ctx: ctx, logs: &ffLog{}}
	e.setup = ffPool(t, cfg, suUser, suPW)
	var super bool
	if err := e.setup.QueryRow(ctx, `SELECT rolsuper FROM pg_roles WHERE rolname = current_user`).Scan(&super); err != nil || !super {
		t.Fatalf("the setup pool is not a superuser (%v)", err)
	}
	e.pool = ffPool(t, cfg, cfg.RuntimeRole(), runtimePW)
	// Earlier tests bind another provider namespace; this test's fake WorkOS is a new one. Only the namespace row is
	// removed (disposable database), as the access integration environment does.
	if _, err := e.setup.Exec(ctx, `DELETE FROM app.identity_provider_binding`); err != nil {
		t.Fatal(err)
	}

	d := config.Domains{BaseDomain: "localhost", CNAMETarget: "edge.localhost", HostPort: "543", AuthHost: "auth.localhost"}
	resolver := domains.NewResolver(e.pool, d.Hostnames())
	e.ten = tenancy.NewService(e.setup, nil)
	e.fake = identitytest.New(t, ffClient)
	prov, err := workos.New(workos.Config{APIKey: e.fake.APIKey, ClientID: ffClient, Issuer: e.fake.Issuer, BaseURL: e.fake.URL(),
		Algorithms: []string{"RS256"}})
	if err != nil {
		t.Fatal(err)
	}
	e.id = identity.NewService(identity.NewStore(e.pool), identity.Config{Provider: prov, Issuer: e.fake.Issuer, ClientID: ffClient,
		Hosts: ffOrigins{r: resolver}, Idle: 30 * time.Minute, Max: 8 * time.Hour})
	e.signup = identity.NewService(identity.NewStore(e.pool), identity.Config{Provider: prov, Issuer: e.fake.Issuer, ClientID: ffClient,
		Origins: identity.NewOrigins([]string{"https://auth.localhost:543"}), Hosts: ffOrigins{r: resolver}, RootOrigin: ffRootOrigin,
		Idle: 30 * time.Minute, Max: 8 * time.Hour, Logger: slog.New(slog.NewJSONHandler(io.Discard, nil))})

	h, err := New(Config{Pool: e.pool, Identity: e.id, Resolver: resolver, Checker: ffChecker{}, TLS: ffTLS{}, Domains: d,
		Logger: slog.New(slog.NewJSONHandler(e.logs, &slog.HandlerOptions{Level: slog.LevelDebug}))})
	if err != nil {
		t.Fatal(err)
	}
	e.mux = http.NewServeMux()
	h.Register(e.mux)
	return e
}

// agency creates an Organization behind its own platform label host (a label outside shape G, set by the superuser as a
// fixture; 00025's provisioning policy binds only the provision writer).
func (e *ffEnv) agency(t *testing.T, name, label string) tenancy.Organization {
	t.Helper()
	o, err := e.ten.CreateOrganization(e.ctx, name)
	if err != nil {
		t.Fatalf("organization: %v", err)
	}
	if _, err := e.setup.Exec(e.ctx, `UPDATE app.organizations SET platform_label = $1 WHERE id = $2::text::uuid`, label, o.ID.String()); err != nil {
		t.Fatalf("platform label: %v", err)
	}
	return o
}

// signIn creates a user with its principal and Organization role, then signs it in at origin.
func (e *ffEnv) signIn(t *testing.T, name string, org tenancy.Organization, role tenancy.OrganizationRole, origin string) ffSession {
	t.Helper()
	ctx := e.ctx
	sub := "user_01FRIENDLY" + ffHex(t, 6)
	var user string
	if err := e.setup.QueryRow(ctx, `WITH u AS (INSERT INTO app.users (display_name) VALUES ($3) RETURNING id),
  p AS (INSERT INTO app.identity_principals (issuer, subject, user_id) SELECT $1, $2, id FROM u)
SELECT id::text FROM u`, e.fake.Issuer, sub, name).Scan(&user); err != nil {
		t.Fatalf("user %s: %v", name, err)
	}
	uid, err := tenancy.ParseUserID(user)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.ten.GrantOrganizationRole(ctx, org.ID, uid, role); err != nil {
		t.Fatalf("role of %s: %v", name, err)
	}
	lo, err := e.id.Login(ctx, identity.LoginInput{Origin: origin, ReturnTo: "/account"})
	if err != nil {
		t.Fatalf("login start %s: %v", name, err)
	}
	u, err := url.Parse(lo.AuthorizationURL)
	if err != nil {
		t.Fatal(err)
	}
	code := e.fake.IssueCode(u.Query().Get("code_challenge"), identitytest.Grant{UserID: sub, FirstName: "Friendly", LastName: name,
		SID: "session_01FA" + ffHex(t, 6)})
	cb, err := e.id.Callback(ctx, identity.CallbackInput{Origin: origin, RawQuery: "code=" + url.QueryEscape(code) + "&state=" +
		url.QueryEscape(u.Query().Get("state")), Binding: lo.Binding})
	if err != nil || cb.Credential == "" {
		t.Fatalf("callback %s: %s %v", name, cb.Outcome, err)
	}
	info, err := e.id.Session(ctx, cb.Credential, origin)
	if err != nil || info.UserID != user || info.OrganizationID != org.ID.String() {
		t.Fatalf("session %s: the user %t, the origin's Organization %t, %v", name, info.UserID == user,
			info.OrganizationID == org.ID.String(), err)
	}
	return ffSession{cred: cb.Credential, csrf: base64.RawURLEncoding.EncodeToString(info.CSRFToken), origin: origin}
}

// send serves one request through the registered mux; cred "" sends no Authorization header. It calls no t method, so
// it may run in a goroutine.
func (e *ffEnv) send(method, target, cred, contentType, raw string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(raw))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if cred != "" {
		req.Header.Set("Authorization", "Session "+cred)
	}
	w := httptest.NewRecorder()
	e.mux.ServeHTTP(w, req)
	return w
}

// get reads the friendly address at origin.
func (e *ffEnv) get(cred, origin string) *httptest.ResponseRecorder {
	return e.send(http.MethodGet, ffRoute+"?origin="+url.QueryEscape(origin), cred, "", "")
}

// post sends a JSON body built from fields.
func (e *ffEnv) post(t *testing.T, cred string, fields map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	b, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return e.send(http.MethodPost, ffRoute, cred, "application/json", string(b))
}

// toggle posts exactly the contract body {origin, csrf_token, enabled} for s at its own origin (goroutine-safe).
func (e *ffEnv) toggle(s ffSession, enabled bool) *httptest.ResponseRecorder {
	return e.send(http.MethodPost, ffRoute, s.cred, "application/json",
		fmt.Sprintf(`{"origin":%q,"csrf_token":%q,"enabled":%t}`, s.origin, s.csrf, enabled))
}

// resolve asks the host resolve route about the platform host of name.
func (e *ffEnv) resolve(name string) *httptest.ResponseRecorder {
	return e.send(http.MethodGet, ffResolve+"?origin="+url.QueryEscape(ffOrigin(name)), "", "", "")
}

// setSlug is s's slug write through the registered slug route (it writes one domain.request record, cleared here).
func (e *ffEnv) setSlug(t *testing.T, s ffSession, slug string) {
	t.Helper()
	w := e.send(http.MethodPost, "/internal/v1/organization/slug", s.cred, "application/json",
		fmt.Sprintf(`{"origin":%q,"csrf_token":%q,"slug":%q}`, s.origin, s.csrf, slug))
	if w.Code != http.StatusOK || w.Body.String() != `{"slug":"`+slug+`"}`+"\n" {
		t.Fatalf("set slug: %d %q", w.Code, w.Body.String())
	}
	e.logs.take()
}

// expect checks the exact status, the exact closed body and the no-store JSON headers.
func expect(t *testing.T, what string, w *httptest.ResponseRecorder, code int, body string) {
	t.Helper()
	if w.Code != code || w.Body.String() != body {
		t.Errorf("%s: %d %q, want %d %q", what, w.Code, w.Body.String(), code, body)
	}
	if w.Header().Get("Content-Type") != "application/json" || w.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("%s: content type %q, cache control %q", what, w.Header().Get("Content-Type"), w.Header().Get("Cache-Control"))
	}
}

// snap is the superuser's view of one Organization.
func (e *ffEnv) snap(t *testing.T, org string) ffState {
	t.Helper()
	var s ffState
	if err := e.setup.QueryRow(e.ctx, `SELECT o::text, o.friendly_address,
  (SELECT count(*) FROM audit.events e WHERE e.action = 'organization.policy_changed' AND e.outcome = 'success'
     AND e.reason = 'friendly_address_enabled' AND e.organization_id = o.id AND e.resource_type = 'organization'
     AND e.resource_id = o.id)::int,
  (SELECT count(*) FROM audit.events e WHERE e.action = 'organization.policy_changed' AND e.outcome = 'success'
     AND e.reason = 'friendly_address_disabled' AND e.organization_id = o.id AND e.resource_type = 'organization'
     AND e.resource_id = o.id)::int
FROM app.organizations o WHERE o.id = $1::text::uuid`, org).Scan(&s.row, &s.stored, &s.enabled, &s.disabled); err != nil {
		t.Fatalf("organization state: %v", err)
	}
	return s
}

func TestFriendlyAddressHTTP(t *testing.T) {
	e := ffSetup(t)

	// Two Organizations, each behind its own platform label host. The labels are outside shape G and unique to this run;
	// Org A gets a slug through the registered route below, Org B has none until cross-tenant-isolation gives it one.
	tag := ffHex(t, 4)
	labelA, labelB, slugA, slugB := "ffa"+tag, "ffb"+tag, "ffs"+tag, "fft"+tag
	orgA := e.agency(t, "Friendly Address A", labelA)
	orgB := e.agency(t, "Friendly Address B", labelB)
	idA, idB := orgA.ID.String(), orgB.ID.String()
	originA, originB := ffOrigin(labelA), ffOrigin(labelB)
	friendlyOrigin := ffOrigin(slugA)

	ownerA := e.signIn(t, "OwnerA", orgA, tenancy.OrgOwner, originA)
	adminA := e.signIn(t, "AdminA", orgA, tenancy.OrgAdmin, originA)
	memberA := e.signIn(t, "MemberA", orgA, tenancy.OrgMember, originA)
	ownerB := e.signIn(t, "OwnerB", orgB, tenancy.OrgOwner, originB)

	// unchanged checks that both Organizations' rows and audit rows equal the snapshots taken before a refusal.
	unchanged := func(t *testing.T, what string, a, b ffState) {
		t.Helper()
		if got := e.snap(t, idA); got != a {
			t.Errorf("%s changed Org A: stored %t -> %t, enabled audits %d -> %d, disabled audits %d -> %d, row changed %t", what,
				a.stored, got.stored, a.enabled, got.enabled, a.disabled, got.disabled, got.row != a.row)
		}
		if got := e.snap(t, idB); got != b {
			t.Errorf("%s changed Org B: stored %t -> %t, enabled audits %d -> %d, disabled audits %d -> %d, row changed %t", what,
				b.stored, got.stored, b.enabled, got.enabled, b.disabled, got.disabled, got.row != b.row)
		}
	}
	// quiet checks that no domain.request record was written since the last check.
	quiet := func(t *testing.T) {
		t.Helper()
		if strings.Contains(e.logs.take(), `"msg":"domain.request"`) {
			t.Error("a friendly address route wrote a domain.request record")
		}
	}

	// Fixture: Org A's slug through the registered slug route as its owner. That route writes one domain.request
	// (set_slug), which also proves the log detection sees the record when one is written.
	w := e.send(http.MethodPost, "/internal/v1/organization/slug", ownerA.cred, "application/json",
		`{"origin":"`+originA+`","csrf_token":"`+ownerA.csrf+`","slug":"`+slugA+`"}`)
	if w.Code != http.StatusOK || w.Body.String() != `{"slug":"`+slugA+`"}`+"\n" {
		t.Fatalf("set slug: %d %q", w.Code, w.Body.String())
	}
	if !strings.Contains(e.logs.take(), `"msg":"domain.request"`) {
		t.Fatal("the slug route wrote no domain.request record: the log detection is blind")
	}
	if s := e.snap(t, idA); s.stored || s.enabled != 0 || s.disabled != 0 {
		t.Fatalf("Org A fixture: stored %t, enabled audits %d, disabled audits %d; want false, 0, 0", s.stored, s.enabled, s.disabled)
	}

	off, on := ffWant(labelA, slugA, false), ffWant(labelA, slugA, true)
	friendlyAnswer := `{"canonical_origin":"` + originA + `","kind":"friendly"}` + "\n"

	t.Run("share-address", func(t *testing.T) {
		// Every member of the Organization reads the same five keys (the plain member included).
		a, b := e.snap(t, idA), e.snap(t, idB)
		for _, s := range []struct {
			what string
			s    ffSession
		}{{"owner", ownerA}, {"admin", adminA}, {"member", memberA}} {
			expect(t, s.what+" read", e.get(s.s.cred, originA), http.StatusOK, off)
		}
		unchanged(t, "a read", a, b)
		quiet(t)
	})

	t.Run("opt-in", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		expect(t, "friendly host before the opt-in", e.resolve(slugA), http.StatusNotFound, ffErr("unknown_host"))
		expect(t, "admin enable", e.toggle(adminA, true), http.StatusOK, on)
		got := e.snap(t, idA)
		if !got.stored || got.enabled != a.enabled+1 || got.disabled != a.disabled || got.row == a.row {
			t.Errorf("admin enable: stored %t, enabled audits %d -> %d, disabled audits %d -> %d", got.stored, a.enabled, got.enabled,
				a.disabled, got.disabled)
		}
		if gb := e.snap(t, idB); gb != b {
			t.Error("Org A's enable changed Org B")
		}
		expect(t, "resolve the friendly origin", e.resolve(slugA), http.StatusOK, friendlyAnswer)
		expect(t, "member read after the opt-in", e.get(memberA.cred, originA), http.StatusOK, on)
		quiet(t)
	})

	t.Run("opt-in-idempotent", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		if !a.stored {
			t.Fatal("precondition: Org A's friendly address is not on")
		}
		expect(t, "owner enable again", e.toggle(ownerA, true), http.StatusOK, on)
		expect(t, "admin enable again", e.toggle(adminA, true), http.StatusOK, on)
		unchanged(t, "an idempotent enable", a, b)
		quiet(t)
	})

	t.Run("opt-out", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		expect(t, "admin disable", e.toggle(adminA, false), http.StatusOK, off)
		got := e.snap(t, idA)
		if got.stored || got.enabled != a.enabled || got.disabled != a.disabled+1 {
			t.Errorf("admin disable: stored %t, enabled audits %d -> %d, disabled audits %d -> %d", got.stored, a.enabled, got.enabled,
				a.disabled, got.disabled)
		}
		expect(t, "resolve the friendly origin after the opt-out", e.resolve(slugA), http.StatusNotFound, ffErr("unknown_host"))
		expect(t, "owner disable again", e.toggle(ownerA, false), http.StatusOK, off)
		unchanged(t, "an idempotent disable", got, b)
		expect(t, "owner read after the opt-out", e.get(ownerA.cred, originA), http.StatusOK, off)
		quiet(t)
	})

	t.Run("cross-tenant-isolation", func(t *testing.T) {
		expect(t, "owner A enable", e.toggle(ownerA, true), http.StatusOK, on)
		e.logs.take()
		a, b := e.snap(t, idA), e.snap(t, idB)
		// Each session is bound to its own origin and Organization: the other Organization's origin is unauthenticated for
		// both the read and the toggle, in both directions.
		expect(t, "B owner disables A", e.post(t, ownerB.cred, map[string]any{"origin": originA, "csrf_token": ownerB.csrf,
			"enabled": false}), http.StatusUnauthorized, ffErr("unauthenticated"))
		expect(t, "B owner reads A", e.get(ownerB.cred, originA), http.StatusUnauthorized, ffErr("unauthenticated"))
		expect(t, "A owner enables B", e.post(t, ownerA.cred, map[string]any{"origin": originB, "csrf_token": ownerA.csrf,
			"enabled": true}), http.StatusUnauthorized, ffErr("unauthenticated"))
		expect(t, "A owner reads B", e.get(ownerA.cred, originB), http.StatusUnauthorized, ffErr("unauthenticated"))
		// Org B without a slug: the one generic refusal.
		expect(t, "Org B owner enable without a slug", e.toggle(ownerB, true), http.StatusConflict, ffErr("friendly_address_unavailable"))
		unchanged(t, "a cross-Organization request or an ineligible enable", a, b)
		quiet(t)

		// B's slug with B's flag off never resolves while A's is on.
		e.setSlug(t, ownerB, slugB)
		expect(t, "B's slug with B off", e.resolve(slugB), http.StatusNotFound, ffErr("unknown_host"))
		expect(t, "A's slug with A on", e.resolve(slugA), http.StatusOK, friendlyAnswer)

		// A slug equal to another Organization's label cannot be enabled and never resolves as an address shortcut: the
		// name still answers its own Organization's platform host.
		e.setSlug(t, ownerB, labelA)
		a, b = e.snap(t, idA), e.snap(t, idB)
		expect(t, "B enables A's label as its slug", e.toggle(ownerB, true), http.StatusConflict, ffErr("friendly_address_unavailable"))
		expect(t, "A's label host", e.resolve(labelA), http.StatusOK, `{"kind":"platform","organization_id":"`+idA+`"}`+"\n")
		unchanged(t, "an enable of another Organization's label", a, b)

		// A slug in shape G cannot be enabled and never resolves.
		gShaped := ffLabelOf(t, ffRandomBlock(t))
		if !hostname.GeneratedLabelShape(gShaped) {
			t.Fatalf("fixture %q is not in shape G", gShaped)
		}
		e.setSlug(t, ownerB, gShaped)
		a, b = e.snap(t, idA), e.snap(t, idB)
		expect(t, "B enables a slug in shape G", e.toggle(ownerB, true), http.StatusConflict, ffErr("friendly_address_unavailable"))
		expect(t, "a name in shape G", e.resolve(gShaped), http.StatusNotFound, ffErr("unknown_host"))
		unchanged(t, "an enable of a slug in shape G", a, b)

		e.setSlug(t, ownerB, slugB)
		expect(t, "owner A disable", e.toggle(ownerA, false), http.StatusOK, off)
		quiet(t)
	})

	t.Run("member-forbidden", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		expect(t, "member enable", e.toggle(memberA, true), http.StatusForbidden, ffErr("forbidden"))
		expect(t, "member disable", e.toggle(memberA, false), http.StatusForbidden, ffErr("forbidden"))
		unchanged(t, "a member toggle", a, b)
		expect(t, "member read", e.get(memberA.cred, originA), http.StatusOK, off)
		quiet(t)
	})

	t.Run("csrf-wrong-and-missing", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		for _, c := range []struct {
			what   string
			fields map[string]any
		}{
			{"another session's token", map[string]any{"origin": originA, "csrf_token": adminA.csrf, "enabled": true}},
			{"a malformed token", map[string]any{"origin": originA, "csrf_token": "not-a-token", "enabled": true}},
			{"an empty token", map[string]any{"origin": originA, "csrf_token": "", "enabled": true}},
			{"a missing token", map[string]any{"origin": originA, "enabled": true}},
		} {
			expect(t, c.what, e.post(t, ownerA.cred, c.fields), http.StatusForbidden, ffErr("csrf_failed"))
		}
		unchanged(t, "a CSRF refusal", a, b)
		quiet(t)
	})

	t.Run("unauthenticated", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		body := map[string]any{"origin": originA, "csrf_token": ownerA.csrf, "enabled": true}
		expect(t, "enable without a credential", e.post(t, "", body), http.StatusUnauthorized, ffErr("unauthenticated"))
		expect(t, "enable with an unknown credential", e.post(t, "unknown"+ffHex(t, 8), body), http.StatusUnauthorized,
			ffErr("unauthenticated"))
		expect(t, "read without a credential", e.get("", originA), http.StatusUnauthorized, ffErr("unauthenticated"))
		expect(t, "read with an unknown credential", e.get("unknown"+ffHex(t, 8), originA), http.StatusUnauthorized,
			ffErr("unauthenticated"))
		unchanged(t, "an unauthenticated request", a, b)
		quiet(t)
	})

	t.Run("friendly-origin-refused", func(t *testing.T) {
		// The friendly host is never a session origin, even while it is enabled and answering.
		expect(t, "owner enable", e.toggle(ownerA, true), http.StatusOK, on)
		a, b := e.snap(t, idA), e.snap(t, idB)
		for _, en := range []bool{false, true} {
			expect(t, fmt.Sprintf("toggle %t at the friendly origin", en), e.post(t, ownerA.cred, map[string]any{"origin": friendlyOrigin,
				"csrf_token": ownerA.csrf, "enabled": en}), http.StatusForbidden, ffErr("origin_rejected"))
		}
		expect(t, "read at the friendly origin", e.get(ownerA.cred, friendlyOrigin), http.StatusForbidden, ffErr("origin_rejected"))
		expect(t, "anonymous read at the friendly origin", e.get("", friendlyOrigin), http.StatusForbidden, ffErr("origin_rejected"))
		unchanged(t, "a request at the friendly origin", a, b)
		expect(t, "owner disable", e.toggle(ownerA, false), http.StatusOK, off)
		quiet(t)
	})

	t.Run("body-shape-refused", func(t *testing.T) {
		a, b := e.snap(t, idA), e.snap(t, idB)
		valid := `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `","enabled":true}`
		for _, c := range []struct {
			what, contentType, raw string
			code                   int
			err                    string
		}{
			{"a text/plain body", "text/plain", valid, http.StatusUnsupportedMediaType, "unsupported_media_type"},
			{"no content type", "", valid, http.StatusUnsupportedMediaType, "unsupported_media_type"},
			{"an Organization in the body", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf +
				`","enabled":true,"organization_id":"` + idB + `"}`, http.StatusBadRequest, "invalid_request"},
			{"trailing data", "application/json", valid + `{}`, http.StatusBadRequest, "invalid_request"},
			{"not JSON", "application/json", `enabled=true`, http.StatusBadRequest, "invalid_request"},
			{"enabled as a string", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `","enabled":"true"}`,
				http.StatusBadRequest, "invalid_request"},
			{"enabled missing", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `"}`,
				http.StatusBadRequest, "invalid_request"},
			{"enabled null", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `","enabled":null}`,
				http.StatusBadRequest, "invalid_request"},
			{"a slug", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `","enabled":true,"slug":"` +
				slugA + `"}`, http.StatusBadRequest, "invalid_request"},
			{"a hostname", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf +
				`","enabled":true,"hostname":"` + labelB + `.localhost"}`, http.StatusBadRequest, "invalid_request"},
			{"an id", "application/json", `{"origin":"` + originA + `","csrf_token":"` + ownerA.csrf + `","enabled":true,"id":"` + idB + `"}`,
				http.StatusBadRequest, "invalid_request"},
		} {
			expect(t, c.what, e.send(http.MethodPost, ffRoute, ownerA.cred, c.contentType, c.raw), c.code, ffErr(c.err))
		}
		expect(t, "read without origin", e.send(http.MethodGet, ffRoute, ownerA.cred, "", ""), http.StatusBadRequest,
			ffErr("ambiguous_parameter"))
		expect(t, "read with two origins", e.send(http.MethodGet, ffRoute+"?origin="+url.QueryEscape(originA)+"&origin="+
			url.QueryEscape(originA), ownerA.cred, "", ""), http.StatusBadRequest, ffErr("ambiguous_parameter"))
		unchanged(t, "a refused body", a, b)
		quiet(t)
	})
}

// --- namespace race ----------------------------------------------------------------------------------------------------

// ffRandomBlock is one label block from crypto/rand, so deterministic label sequences never collide across runs.
func ffRandomBlock(t *testing.T) []byte {
	t.Helper()
	b := make([]byte, signup.LabelBytes)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return b
}

// ffLabelOf is the generated label one block draws.
func ffLabelOf(t *testing.T, b []byte) string {
	t.Helper()
	l, err := signup.GenerateLabel(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	return l
}

// signupService is the root signup service over the signup identity service, with labels from r (nil: crypto/rand).
func (e *ffEnv) signupService(r io.Reader) *signup.Service {
	return signup.NewService(signup.Config{Identity: e.signup, RootOrigin: ffRootOrigin, LabelRand: r,
		Hostname: hostname.Config{BaseDomain: "localhost", Port: "543", AuthHost: "auth.localhost"}})
}

// credential runs the root signup-intent login and T1 for a new subject and returns the resolved signup credential.
func (e *ffEnv) credential(t *testing.T) identity.SignupCredentialInfo {
	t.Helper()
	ctx := e.ctx
	sub := "user_01FNSR" + ffHex(t, 8)
	lo, err := e.signup.Login(ctx, identity.LoginInput{Origin: ffRootOrigin, SignupIntent: true})
	if err != nil {
		t.Fatalf("signup login start: %v", err)
	}
	u, err := url.Parse(lo.AuthorizationURL)
	if err != nil {
		t.Fatal(err)
	}
	code := e.fake.IssueCode(u.Query().Get("code_challenge"), identitytest.Grant{UserID: sub, FirstName: "Synthetic", LastName: "User",
		SID: "session_01FNSR" + ffHex(t, 6)})
	cb, err := e.signup.Callback(ctx, identity.CallbackInput{Origin: ffRootOrigin, RawQuery: "code=" + url.QueryEscape(code) +
		"&state=" + url.QueryEscape(u.Query().Get("state")), Binding: lo.Binding})
	if err != nil || cb.Signup == nil || cb.Outcome != identity.OutcomeSignup {
		t.Fatalf("signup callback: outcome %s, signup answer %t, %v", cb.Outcome, cb.Signup != nil, err)
	}
	info, err := e.signupService(nil).Resolve(ctx, cb.Signup.Credential, ffRootOrigin)
	if err != nil {
		t.Fatalf("signup resolve: %v", err)
	}
	return info
}

// provisionBody issues the unchanged provisioning statement with a chosen label in the IDENTITY shape of info's user,
// exactly as signup's provisionOnce does, and returns the raw SQLSTATE ("" on success) and outcome. It calls no t method,
// so it may run in a goroutine.
func (e *ffEnv) provisionBody(info identity.SignupCredentialInfo, name, slug, label string) (string, string, error) {
	ctx := e.ctx
	stored, err := signup.ValidateName(name)
	if err != nil {
		return "", "", err
	}
	ref := make([]byte, 32)
	if _, err := rand.Read(ref); err != nil {
		return "", "", err
	}
	refDigest := sha256.Sum256(ref)
	var outcome string
	var raw error
	_ = e.signup.SignupIdentityTx(ctx, info.Handle, func(tx pgx.Tx) error {
		var org, sl, origin *string
		var gen *int32
		raw = tx.QueryRow(ctx, ffProvision, info.Handle.Digest(), stored, slug, label, signup.Intent(stored, slug), refDigest[:],
			e.signupService(nil).TargetOrigin(label), time.Now().UTC()).Scan(&outcome, &org, &sl, &gen, &origin)
		return raw
	})
	var pg *pgconn.PgError
	switch {
	case errors.As(raw, &pg):
		return pg.Code, "", nil
	case raw != nil:
		return "", "", raw
	}
	return "", outcome, nil
}

// orgsWithSlug counts the Organizations holding slug (superuser setup read).
func (e *ffEnv) orgsWithSlug(t *testing.T, slug string) int {
	t.Helper()
	var n int
	if err := e.setup.QueryRow(e.ctx, `SELECT count(*) FROM app.organizations WHERE slug = $1`, slug).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// answer is what a platform name resolves to under the runtime role: "platform:<organization>" when the routing reader
// (app.hostname_state) routes it, "friendly:<label>" when the address shortcut reader returns a row, "none" otherwise. A
// name answered by both is an error. The registered resolve route must give the same answer.
func (e *ffEnv) answer(t *testing.T, name string) string {
	t.Helper()
	ctx := e.ctx
	var org *string
	var routing, issuance bool
	platform := ""
	err := e.pool.QueryRow(ctx, `SELECT organization_id::text, routing, issuance FROM app.hostname_state('platform', $1)`, name).
		Scan(&org, &routing, &issuance)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		t.Fatalf("hostname_state: %v", err)
	case org != nil && routing:
		platform = *org
	}
	var l *string
	friendly := ""
	err = e.pool.QueryRow(ctx, db.FriendlyAddressTarget, name).Scan(&l)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
	case err != nil:
		t.Fatalf("friendly_address_target: %v", err)
	case l != nil:
		friendly = *l
	}
	got := "none"
	switch {
	case platform != "" && friendly != "":
		t.Errorf("%s is both a platform label (%s) and an address shortcut (%s)", name, platform, friendly)
		return "both"
	case platform != "":
		got = "platform:" + platform
	case friendly != "":
		got = "friendly:" + friendly
	}
	// The route: platform {kind, organization_id}; friendly {kind, canonical_origin}; none 404 unknown_host.
	w := e.resolve(name)
	var body map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	route := fmt.Sprintf("status %d %v", w.Code, body)
	switch {
	case w.Code == http.StatusNotFound && body["error"] == "unknown_host":
		route = "none"
	case w.Code == http.StatusOK && body["kind"] == "platform":
		route = fmt.Sprintf("platform:%v", body["organization_id"])
	case w.Code == http.StatusOK && body["kind"] == "friendly":
		if l, ok := strings.CutSuffix(strings.TrimPrefix(fmt.Sprint(body["canonical_origin"]), "https://"), ".localhost:543"); ok {
			route = "friendly:" + l
		}
	}
	if route != got {
		t.Errorf("%s: the resolve route answers %s, the readers %s", name, route, got)
	}
	return got
}

// TestFriendlyAddressNamespaceRace (Plan r3 §6.1, G123 §9 I1/I2): N is a generated label (shape G); S is an eligible slug
// (outside G). X is an Organization with an owner session at its platform label host; Y is the Organization being
// provisioned through root signup.
func TestFriendlyAddressNamespaceRace(t *testing.T) {
	e := ffSetup(t)
	ctx := e.ctx
	xLabel := "fnx" + ffHex(t, 4)
	xOrg := e.agency(t, "Friendly Namespace X", xLabel)
	x := e.signIn(t, "OwnerX", xOrg, tenancy.OrgOwner, ffOrigin(xLabel))
	unique := func(t *testing.T, prefix string) string { t.Helper(); return prefix + ffHex(t, 5) }
	release := unique(t, "fnr-")
	t.Cleanup(func() {
		// Leave X off with a released slug.
		_ = e.toggle(x, false)
		_ = e.send(http.MethodPost, "/internal/v1/organization/slug", x.cred, "application/json",
			fmt.Sprintf(`{"origin":%q,"csrf_token":%q,"slug":%q}`, x.origin, x.csrf, release))
	})
	// unavailable reports whether a toggle answer is the one generic refusal; enabled whether it is on and routable.
	unavailable := func(w *httptest.ResponseRecorder) bool {
		return w.Code == http.StatusConflict && w.Body.String() == ffErr("friendly_address_unavailable")
	}
	enabled := func(w *httptest.ResponseRecorder) bool {
		var v map[string]any
		return w.Code == http.StatusOK && json.Unmarshal(w.Body.Bytes(), &v) == nil && v["enabled"] == true && v["routable"] == true
	}
	disableX := func(t *testing.T) {
		t.Helper()
		if w := e.toggle(x, false); w.Code != http.StatusOK {
			t.Fatalf("X disable: %d %q", w.Code, w.Body.String())
		}
	}
	// storedLabel is the platform label of the Organization holding slug (superuser setup read).
	storedLabel := func(t *testing.T, slug string) string {
		t.Helper()
		var l *string
		if err := e.setup.QueryRow(ctx, `SELECT platform_label FROM app.organizations WHERE slug = $1`, slug).Scan(&l); err != nil {
			t.Fatalf("stored label: %v", err)
		}
		if l == nil {
			return ""
		}
		return *l
	}
	// provisionN provisions Y whose first label draw is N and checks it is issued on that draw.
	provisionN := func(t *testing.T, nb []byte) signup.Provisioned {
		t.Helper()
		r := &ffLabelSeq{blocks: [][]byte{nb, ffRandomBlock(t)}}
		info := e.credential(t)
		slug := unique(t, "fny-")
		p, err := e.signupService(r).Provision(ctx, info, "Friendly Y", slug)
		if err != nil || p.Outcome != signup.OutcomeCreated || r.draws != 1 {
			t.Fatalf("provision Y: outcome %q %v after %d draws", p.Outcome, err, r.draws)
		}
		if l := storedLabel(t, slug); l != ffLabelOf(t, nb) {
			t.Fatalf("Y's label %q, want the first draw %q", l, ffLabelOf(t, nb))
		}
		return p
	}
	// gLabel draws a fresh N and checks it is in shape G.
	gLabel := func(t *testing.T) ([]byte, string) {
		t.Helper()
		nb := ffRandomBlock(t)
		n := ffLabelOf(t, nb)
		if !hostname.GeneratedLabelShape(n) {
			t.Fatalf("generated label %q is not in shape G", n)
		}
		return nb, n
	}

	t.Run("label_then_claim", func(t *testing.T) {
		nb, n := gLabel(t)
		y := provisionN(t, nb)
		e.setSlug(t, x, n) // the slug write answers as today: slugs and labels are separate namespaces
		if w := e.toggle(x, true); !unavailable(w) {
			t.Errorf("enable a slug equal to a generated label: %d %q, want friendly_address_unavailable", w.Code, w.Body.String())
		}
		if got := e.answer(t, n); got != "platform:"+y.OrganizationID {
			t.Errorf("N answers %s, want Y's platform label", got)
		}
		e.setSlug(t, x, unique(t, "fnx-"))
	})

	t.Run("claim_then_label", func(t *testing.T) {
		nb, n := gLabel(t)
		e.setSlug(t, x, n)
		if w := e.toggle(x, true); !unavailable(w) {
			t.Errorf("enable a slug in shape G before Y exists: %d %q, want friendly_address_unavailable", w.Code, w.Body.String())
		}
		if got := e.answer(t, n); got != "none" {
			t.Errorf("before Y, N answers %s, want none", got)
		}
		y := provisionN(t, nb)
		if got := e.answer(t, n); got != "platform:"+y.OrganizationID {
			t.Errorf("N answers %s, want Y's platform label (never friendly)", got)
		}
		e.setSlug(t, x, unique(t, "fnx-"))
	})

	// advertised runs the S pair in the given order and checks the common end state: the body refused 42501 with no row
	// for Y, X's address shortcut on, and S redirecting to X's label only.
	advertised := func(t *testing.T, bodyFirst bool) {
		t.Helper()
		s := unique(t, "fns-")
		e.setSlug(t, x, s)
		info := e.credential(t)
		slugY := unique(t, "fny-")
		body := func() {
			t.Helper()
			state, outcome, err := e.provisionBody(info, "Friendly Y", slugY, s)
			if err != nil || state != "42501" {
				t.Errorf("the provisioning body with label S: SQLSTATE %q outcome %q %v, want 42501", state, outcome, err)
			}
		}
		enable := func() {
			t.Helper()
			if w := e.toggle(x, true); !enabled(w) {
				t.Errorf("X enables S: %d %q", w.Code, w.Body.String())
			}
		}
		if bodyFirst {
			body()
			enable()
		} else {
			enable()
			body()
		}
		if o := e.orgsWithSlug(t, slugY); o != 0 {
			t.Errorf("Y has %d Organizations, want none", o)
		}
		if got := e.answer(t, s); got != "friendly:"+xLabel {
			t.Errorf("S answers %s, want X's label only", got)
		}
		disableX(t)
	}
	t.Run("advertised_then_label", func(t *testing.T) { advertised(t, false) })
	t.Run("label_then_advertised", func(t *testing.T) { advertised(t, true) })

	t.Run("concurrent", func(t *testing.T) {
		const rounds = 4
		for i := 0; i < rounds; i++ {
			// The N pair: X's enable of the slug N in shape G against Y's provisioning whose first draw is N.
			nb, n := gLabel(t)
			e.setSlug(t, x, n)
			r := &ffLabelSeq{blocks: [][]byte{nb, ffRandomBlock(t)}}
			info := e.credential(t)
			slugY := unique(t, "fny-")
			svcY := e.signupService(r)
			var wg sync.WaitGroup
			start := make(chan struct{})
			var p signup.Provisioned
			var wEnable *httptest.ResponseRecorder
			var errProvision error
			wg.Add(2)
			go func() { defer wg.Done(); <-start; wEnable = e.toggle(x, true) }()
			go func() { defer wg.Done(); <-start; p, errProvision = svcY.Provision(ctx, info, "Friendly Y", slugY) }()
			close(start)
			wg.Wait()
			if !unavailable(wEnable) || errProvision != nil || p.Outcome != signup.OutcomeCreated || r.draws != 1 {
				t.Errorf("round %d N pair: enable %d %q; provision %q %v after %d draws", i, wEnable.Code, wEnable.Body.String(),
					p.Outcome, errProvision, r.draws)
			}
			if got := e.answer(t, n); got != "platform:"+p.OrganizationID {
				t.Errorf("round %d: N answers %s, want Y's platform label", i, got)
			}

			// The S pair: X's enable of its eligible slug S against the provisioning body with label S.
			s := unique(t, "fns-")
			e.setSlug(t, x, s)
			info2 := e.credential(t)
			slugY2 := unique(t, "fny-")
			var state, outcome string
			var errBody error
			start = make(chan struct{})
			wg.Add(2)
			go func() { defer wg.Done(); <-start; wEnable = e.toggle(x, true) }()
			go func() {
				defer wg.Done()
				<-start
				state, outcome, errBody = e.provisionBody(info2, "Friendly Y", slugY2, s)
			}()
			close(start)
			wg.Wait()
			if !enabled(wEnable) || state != "42501" || errBody != nil {
				t.Errorf("round %d S pair: enable %d %q; body SQLSTATE %q outcome %q %v", i, wEnable.Code, wEnable.Body.String(),
					state, outcome, errBody)
			}
			if o := e.orgsWithSlug(t, slugY2); o != 0 {
				t.Errorf("round %d: Y has %d Organizations, want none", i, o)
			}
			if got := e.answer(t, s); got != "friendly:"+xLabel {
				t.Errorf("round %d: S answers %s, want X's label only", i, got)
			}
			disableX(t)
		}
	})
}
