//go:build integration

package access

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"core/internal/identity"
	"core/internal/identity/identitytest"
	"core/internal/observability"
	"core/internal/tenancy"
)

// OS009 address-callback-it (Plan r3 §6.1): the facade, identity-callback and HTTP rows of the Group address invitation
// exits that need real PostgreSQL. Rows B-1 and B-3 (busy), R-1 (true dropped success), M-5..M-7c (existing recipient),
// R-2 (status across the deadline), P-1/M-7d (privacy), X-2 (concurrent Groups) and the Invite-only T1 gate. Ported from
// Beginify G120 invitations_address_callback_integration_test.go with personnel removed and Workspace/Agency renamed
// Group/Organization; DroppedSuccess and ExistingRecipient are destination-new.

const d1AcceptCall = "app.invitation_accept_group_address("

// d1FaultDB is the runtime pool whose address entry call fails as a connection error (errHookInjected), counting the
// calls (test-only seam, the enrFaultDB pattern).
type d1FaultDB struct {
	pool  *pgxpool.Pool
	calls *atomic.Int32
}

func (d d1FaultDB) BeginTx(ctx context.Context, o pgx.TxOptions) (pgx.Tx, error) {
	tx, err := d.pool.BeginTx(ctx, o)
	if err != nil {
		return nil, err
	}
	return d1FaultTx{Tx: tx, calls: d.calls}, nil
}

type d1FaultTx struct {
	pgx.Tx
	calls *atomic.Int32
}

func (t d1FaultTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if strings.Contains(sql, d1AcceptCall) {
		t.calls.Add(1)
		return errRow{errHookInjected}
	}
	return t.Tx.QueryRow(ctx, sql, args...)
}

func (t d1FaultTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if strings.Contains(sql, d1AcceptCall) {
		t.calls.Add(1)
		return nil, errHookInjected
	}
	return t.Tx.Query(ctx, sql, args...)
}

// d1Accepts counts the captured address entry calls (one per attempt).
func (e *itEnv) d1Accepts() int {
	n := 0
	for _, s := range e.hook.capturedStmts() {
		if strings.Contains(s.sql, d1AcceptCall) {
			n++
		}
	}
	return n
}

// d1Recoveries counts the captured recovery-reader statements.
func (e *itEnv) d1Recoveries() int {
	n := 0
	for _, s := range e.hook.capturedStmts() {
		if strings.Contains(s.sql, "rls_invitation_recovery") {
			n++
		}
	}
	return n
}

func mustInvitationID(t *testing.T, s string) tenancy.InvitationID {
	t.Helper()
	id, err := tenancy.ParseInvitationID(s)
	if err != nil {
		t.Fatalf("invitation id %q: %v", s, err)
	}
	return id
}

// d1Proofs counts u's credentials carrying an admission proof or a continuation.
func (e *itEnv) d1Proofs(t *testing.T, u tenancy.UserID) int {
	t.Helper()
	return e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE user_id = $1::text::uuid
  AND (admitted_at IS NOT NULL OR replay_invitation_id IS NOT NULL)`, u.String())
}

// d1CallbackReq runs the enrollment-intent login for inv on org's origin and builds the callback request
// (POST /internal/v1/auth/callback) for principal sub with address addr, forwarding the invitation and its token.
func (e *itEnv) d1CallbackReq(t *testing.T, org tenancy.OrganizationID, sub, addr, inv, token string) *http.Request {
	t.Helper()
	origin := itOriginOf(org)
	ref := identity.InvitationRef(mustInvitationID(t, inv))
	out, err := e.id.Login(context.Background(), identity.LoginInput{Origin: origin, EnrollmentIntent: true, Invitation: &ref})
	if err != nil {
		t.Fatalf("enrollment login: %v", err)
	}
	au, err := url.Parse(out.AuthorizationURL)
	if err != nil {
		t.Fatal(err)
	}
	code := e.fake.IssueCode(au.Query().Get("code_challenge"), identitytest.Grant{UserID: sub, FirstName: "Address", LastName: "Busy",
		Email: addr, SID: fmt.Sprintf("session_01ADB%08d", itSeq.Add(1))})
	body, err := json.Marshal(map[string]string{"origin": origin, "raw_query": "code=" + url.QueryEscape(code) + "&state=" +
		url.QueryEscape(au.Query().Get("state")), "invitation_id": inv, "invitation_token": token})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/internal/v1/auth/callback", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Login-Binding", out.Binding)
	return req
}

// cbGroupBindings counts u's role bindings on Group g.
func (e *itEnv) cbGroupBindings(t *testing.T, u tenancy.UserID, g tenancy.GroupID) int {
	t.Helper()
	return e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid AND scope_type = 'group'
  AND scope_id = $2::text::uuid`, u.String(), g.String())
}

// cbConsumedEvents counts the invitation.consumed audit events of inv.
func (e *itEnv) cbConsumedEvents(t *testing.T, inv string) int {
	t.Helper()
	return e.memCount(t, `SELECT count(*) FROM audit.events WHERE action = 'invitation.consumed' AND resource_id::text = $1`, inv)
}

// cbHold holds inv's invitation row FOR UPDATE on an attested superuser transaction, so each entry attempt's NOWAIT
// invitation lock (Beginify 00057 order: bindings, then the invitation) fails 55P03. The returned release is idempotent
// and also runs at cleanup.
func (e *itEnv) cbHold(t *testing.T, inv string) func() {
	t.Helper()
	ctx := context.Background()
	tx, err := e.setupDB.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT 1 FROM app.invitations WHERE id = $1::text::uuid FOR UPDATE`, inv); err != nil {
		_ = tx.Rollback(ctx)
		t.Fatalf("hold the invitation lock: %v", err)
	}
	var once atomic.Bool
	release := func() {
		if once.CompareAndSwap(false, true) {
			_ = tx.Rollback(ctx)
		}
	}
	t.Cleanup(release)
	return release
}

// cbLogin starts an enrollment-intent login for inv on org's origin, presenting live (may be empty).
func (e *itEnv) cbLogin(t *testing.T, org tenancy.OrganizationID, inv, live string) (identity.LoginOutput, error) {
	t.Helper()
	ref := identity.InvitationRef(mustInvitationID(t, inv))
	return e.id.Login(context.Background(), identity.LoginInput{Origin: itOriginOf(org), Credential: live, EnrollmentIntent: true,
		Invitation: &ref})
}

// cbCallback runs the explicit-invitation login (presenting live) and its callback for principal sub with address addr,
// forwarding inv and tok and presenting live again.
func (e *itEnv) cbCallback(t *testing.T, org tenancy.OrganizationID, sub, addr, inv, tok, live string) (identity.CallbackOutput, error) {
	t.Helper()
	out, err := e.cbLogin(t, org, inv, live)
	if err != nil {
		t.Fatalf("enrollment login with the invitation: %v", err)
	}
	au, err := url.Parse(out.AuthorizationURL)
	if err != nil {
		t.Fatal(err)
	}
	code := e.fake.IssueCode(au.Query().Get("code_challenge"), identitytest.Grant{UserID: sub, FirstName: "Address", LastName: "Holder",
		Email: addr, SID: fmt.Sprintf("session_01ADC%08d", itSeq.Add(1))})
	ref := identity.InvitationRef(mustInvitationID(t, inv))
	return e.id.Callback(context.Background(), identity.CallbackInput{Origin: itOriginOf(org), RawQuery: "code=" +
		url.QueryEscape(code) + "&state=" + url.QueryEscape(au.Query().Get("state")), Binding: out.Binding, Credential: live,
		Invitation: &ref, InvitationToken: tok})
}

// cbAdmitted asserts the callback's confirmed admission: enrollment_status with status and next sign_in, no session and
// no enrollment credential.
func cbAdmitted(t *testing.T, what string, out identity.CallbackOutput, err error, status string) {
	t.Helper()
	if err != nil || out.Outcome != identity.OutcomeEnrollmentStatus || out.Enrollment == nil || out.Enrollment.Status != status ||
		out.Enrollment.Next != identity.NextSignIn || out.Enrollment.Credential != "" || out.Credential != "" {
		t.Fatalf("%s: %+v %v, want enrollment_status %s next sign_in without a credential", what, out, err, status)
	}
}

// cbOrdinary asserts the ordinary sign-in exit: no error, no enrollment answer.
func cbOrdinary(t *testing.T, what string, out identity.CallbackOutput, err error) {
	t.Helper()
	if err != nil || out.Outcome == "" || out.Outcome == identity.OutcomeEnrollmentStatus || out.Enrollment != nil {
		t.Fatalf("%s: %+v %v, want the ordinary sign-in answer", what, out, err)
	}
}

// cbLeaks returns the canaries found in hay.
func cbLeaks(hay string, canaries []string) []string {
	var found []string
	for _, s := range canaries {
		if s != "" && strings.Contains(hay, s) {
			found = append(found, s)
		}
	}
	return found
}

// cbJSON marshals v for a closed-body leak check.
func cbJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// TestAddressInvitationBusy (B-1, B-3): a retryable lock conflict is retried after a known rollback and then admits; four
// attempts against a held lock end acceptance_busy (503, no credential, nothing written); reopening the same link after
// busy succeeds once; a non-retryable failure is never retried and stays the existing unavailable.
func TestAddressInvitationBusy(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	e.adrMode(t, w.org, "invite_only")
	if err := e.id.BindAdmitter(e.svc); err != nil {
		t.Fatal(err)
	}

	t.Run("retry_then_success", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		ev := e.memAttest(t, r.sub, r.addr)
		id := mustInvitationID(t, inv)
		release := e.cbHold(t, inv)
		e.enrCapture()
		type result struct {
			out EnrollmentAdmission
			err error
		}
		done := make(chan result, 1)
		go func() {
			out, err := e.svc.AdmitInvitationAtCallback(context.Background(), ev, h, id, tok)
			done <- result{out, err}
		}()
		// Release once the second attempt has entered the entry (the first failed 55P03 and was rolled back).
		for i := 0; e.d1Accepts() < 2; i++ {
			if i == 400 {
				release()
				t.Fatalf("the second attempt never started (attempts %d)", e.d1Accepts())
			}
			time.Sleep(5 * time.Millisecond)
		}
		release()
		got := <-done
		if got.err != nil || got.out.Outcome != string(identity.AdmitAdmitted) {
			t.Fatalf("admission after the retry: %+v %v", got.out, got.err)
		}
		if n := e.d1Accepts(); n < 2 || n > 4 {
			t.Fatalf("attempts: %d, want 2..4 (at most 3 retries)", n)
		}
		if n := e.cbGroupBindings(t, r.id, g); n != 1 {
			t.Fatalf("Group bindings: %d, want 1", n)
		}
		if n := e.cbConsumedEvents(t, inv); n != 1 {
			t.Fatalf("invitation.consumed rows: %d, want 1", n)
		}
	})

	t.Run("exhausted_acceptance_busy", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		ev := e.memAttest(t, r.sub, r.addr)
		release := e.cbHold(t, inv)
		defer release()

		// Facade: four attempts, acceptance_busy, and an equal full snapshot before and after.
		before, full := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]), e.adrFull(t, w.org, r.id)
		e.enrCapture()
		_, err := e.d1AdmitWith(t, ev, h, inv, tok)
		memWantCode(t, "exhausted", err, CodeUnavailable, fieldAcceptanceBusy)
		if n := e.d1Accepts(); n != 4 {
			t.Fatalf("attempts: %d, want 4", n)
		}
		adrWant(t, "after acceptance_busy", e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]), before)
		adrWantFull(t, "after acceptance_busy", e.adrFull(t, w.org, r.id), full)

		// HTTP: 503 acceptance_busy with no credential and no Set-Cookie; the invitation stays pending. T1's own committed
		// enrollment credential is outside the zero-write claim (it carries no proof).
		proofs := e.d1Proofs(t, r.id)
		req := e.d1CallbackReq(t, w.org, r.sub, r.addr, inv, tok)
		e.enrCapture()
		rec := httptest.NewRecorder()
		identity.NewHandler(e.id).Callback(rec, req)
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusServiceUnavailable ||
			body["error"] != "acceptance_busy" || len(body) != 1 {
			t.Fatalf("callback: %d %s (%v), want 503 acceptance_busy only", rec.Code, rec.Body.String(), err)
		}
		if c := rec.Result().Header.Values("Set-Cookie"); len(c) != 0 {
			t.Fatalf("Set-Cookie on acceptance_busy: %v", c)
		}
		if n := e.d1Accepts(); n != 4 {
			t.Fatalf("callback attempts: %d, want 4", n)
		}
		if _, _, pending := e.memInvitation(t, mustInvitationID(t, inv)); !pending {
			t.Fatalf("the invitation must stay pending")
		}
		if n := e.cbGroupBindings(t, r.id, g); n != 0 {
			t.Fatalf("Group bindings: %d, want 0", n)
		}
		if n := e.cbConsumedEvents(t, inv); n != 0 {
			t.Fatalf("invitation.consumed rows: %d, want 0", n)
		}
		if n := e.d1Proofs(t, r.id); n != proofs {
			t.Fatalf("credentials with a proof or continuation: %d, want %d", n, proofs)
		}
	})

	t.Run("busy_then_reopen_succeeds", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		ev := e.memAttest(t, r.sub, r.addr)
		proofs := e.d1Proofs(t, r.id)
		release := e.cbHold(t, inv)
		_, err := e.d1AdmitWith(t, ev, e.enrHandle(t, r.id, w.org), inv, tok)
		memWantCode(t, "busy", err, CodeUnavailable, fieldAcceptanceBusy)
		release()
		// A new login transaction by the same subject (a fresh T1 credential) reopens the same link once.
		out, err := e.d1AdmitWith(t, ev, e.enrHandle(t, r.id, w.org), inv, tok)
		if err != nil || out.Outcome != string(identity.AdmitAdmitted) {
			t.Fatalf("reopen after busy: %+v %v", out, err)
		}
		if n := e.cbGroupBindings(t, r.id, g); n != 1 {
			t.Fatalf("Group bindings: %d, want 1", n)
		}
		if n := e.cbConsumedEvents(t, inv); n != 1 {
			t.Fatalf("invitation.consumed rows: %d, want 1", n)
		}
		if n := e.d1Proofs(t, r.id); n != proofs+1 {
			t.Fatalf("credentials with a proof or continuation: %d, want %d (only the reopened credential)", n, proofs+1)
		}
	})

	t.Run("non_retryable_never_retried", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		h := e.enrHandle(t, r.id, w.org)
		ev := e.memAttest(t, r.sub, r.addr)
		var calls atomic.Int32
		svc := NewService(d1FaultDB{pool: e.pool, calls: &calls}, e.id, observability.NewLogger(e.logs, slog.LevelInfo, nil))
		before, full := e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]), e.adrFull(t, w.org, r.id)
		_, err := svc.AdmitInvitationAtCallback(context.Background(), ev, h, mustInvitationID(t, inv), tok)
		memWantCode(t, "connection failure", err, CodeUnavailable, "")
		if n := calls.Load(); n != 1 {
			t.Fatalf("entry calls: %d, want 1 (never retried)", n)
		}
		adrWant(t, "after the connection failure", e.adrSnapOf(t, w, r.id, g, inv, h.Digest[:]), before)
		adrWantFull(t, "after the connection failure", e.adrFull(t, w.org, r.id), full)
	})
}

// TestAddressInvitationDroppedSuccess (R-1, destination-new): the callback admission runs through the Admitter seam and
// commits; its outcome is discarded unread (the lost first response), so the caller keeps only the join continuation (the
// enrollment handle) and no session or credential from that response. An owner read proves the commit real and single;
// recovery is the guarded status read on the same continuation, then the reopened link with a new login by the same
// subject (invitation_replayed, current, read through app.rls_invitation_recovery). Binding, consumption and audit counts
// are equal before and after recovery. The clock never moves.
func TestAddressInvitationDroppedSuccess(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	e.adrMode(t, w.org, "invite_only")
	g := e.adrGroup(t, w)
	r := e.adrNewcomer(t)
	inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
	h := e.enrHandle(t, r.id, w.org)
	committed := func(t *testing.T) [4]int {
		t.Helper()
		_, _, pending := e.memInvitation(t, mustInvitationID(t, inv))
		p := 0
		if pending {
			p = 1
		}
		return [4]int{e.memOrgBindings(t, w.org, r.id), e.cbGroupBindings(t, r.id, g), e.cbConsumedEvents(t, inv), p}
	}

	if !t.Run("commit_is_real_and_single", func(t *testing.T) {
		_, _ = e.d1Admit(t, r, h, inv, tok) // the first response is lost: discarded unread
		if got := committed(t); got != [4]int{1, 1, 1, 0} {
			t.Fatalf("owner read after the lost response (Organization bindings, Group bindings, consumed events, pending): %v, want [1 1 1 0]", got)
		}
		if n := e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE user_id = $1::text::uuid AND admitted_at IS NOT NULL`,
			r.id.String()); n != 1 {
			t.Fatalf("admitted credentials: %d, want 1", n)
		}
	}) {
		return
	}
	before := committed(t)

	if !t.Run("status_reports_committed_outcome", func(t *testing.T) {
		st, err := e.svc.EnrollmentStatus(context.Background(), h)
		if err != nil || st.Status != EnrollmentStatusAdmitted {
			t.Fatalf("status on the kept continuation: %+v %v, want admitted", st, err)
		}
		if got := committed(t); got != before {
			t.Fatalf("counts after the status read: %v, want %v", got, before)
		}
	}) {
		return
	}

	t.Run("reopen_replays_current", func(t *testing.T) {
		h2 := e.enrHandle(t, r.id, w.org)
		out, err := e.d1Admit(t, r, h2, inv, tok)
		if err != nil || out.Outcome != identity.AdmitInvitationReplayed {
			t.Fatalf("reopened link: %+v %v, want invitation_replayed", out, err)
		}
		e.enrCapture()
		st, err := e.svc.EnrollmentStatus(context.Background(), h2)
		want := EnrollmentInvitationStatus{Outcome: "accepted", Access: "current"}
		if err != nil || st.Invitation == nil || *st.Invitation != want {
			t.Fatalf("status on the replay continuation: %+v %v, want %+v", st.Invitation, err, want)
		}
		if n := e.d1Recoveries(); n != 1 {
			t.Fatalf("recovery reader calls: %d, want 1", n)
		}
		if got := committed(t); got != before {
			t.Fatalf("counts after recovery: %v, want %v (nothing written twice)", got, before)
		}
	})
}

// TestAddressInvitationExistingRecipient (M-5..M-7c, destination-new): the stored group_address intent bypasses the two
// fast sign-in exits for a current member, with or without a live same-subject session, and grants the Group role once.
// An Organization invitation and an unknown or foreign id keep both exits exactly as ordinary sign-in and write nothing.
func TestAddressInvitationExistingRecipient(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	e.adrMode(t, w.org, "invite_only")
	if err := e.id.BindAdmitter(e.svc); err != nil {
		t.Fatal(err)
	}
	e.bind(t, w.dave, w.org)
	live := w.dave.in(t, w.org)
	creds := func(t *testing.T, u tenancy.UserID) int {
		t.Helper()
		return e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE user_id = $1::text::uuid`, u.String())
	}
	bindings := func(t *testing.T, u tenancy.UserID) int {
		t.Helper()
		return e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid`, u.String())
	}

	t.Run("without_session", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, "")
		cbAdmitted(t, "member without a session", out, err, string(identity.AdmitAdmitted))
		if n := e.cbGroupBindings(t, r.id, g); n != 1 {
			t.Fatalf("Group bindings: %d, want 1", n)
		}
		if _, _, pending := e.memInvitation(t, mustInvitationID(t, inv)); pending {
			t.Fatal("the invitation must be consumed")
		}
	})

	t.Run("with_same_subject_session", func(t *testing.T) {
		g := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr)
		// M-7a: the explicit-invitation start with a live session is not already_authenticated.
		if _, err := e.cbLogin(t, w.org, inv, live); err != nil {
			t.Fatalf("explicit-invitation start with a live session: %v, want a started login", err)
		}
		out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, live)
		cbAdmitted(t, "member with a same-subject session", out, err, string(identity.AdmitAdmitted))
		// The same link again: the consumed replay, never a second grant.
		out, err = e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, live)
		if err != nil || out.Outcome != identity.OutcomeEnrollmentStatus || out.Enrollment == nil ||
			out.Enrollment.Status != identity.AdmitInvitationReplayed || out.Credential != "" {
			t.Fatalf("second callback: %+v %v, want enrollment_status invitation_replayed", out, err)
		}
		if n := e.cbGroupBindings(t, r.id, g); n != 1 {
			t.Fatalf("Group bindings: %d, want exactly 1 (granted once)", n)
		}
		if n := e.cbConsumedEvents(t, inv); n != 1 {
			t.Fatalf("invitation.consumed rows: %d, want 1", n)
		}
	})

	t.Run("organization_invitation_signed_in_round_trip", func(t *testing.T) {
		iss := e.memIssueOrg(t, w.carol, w.org, memAddr("cbo"))
		inv, tok := iss.Invitation.ID.String(), iss.Token
		other := w.carol.in(t, w.org) // bound by adrNewWorld
		r := adrMemberOf(w.dave)
		check := func(t *testing.T, c0, b0 int) {
			t.Helper()
			if _, _, pending := e.memInvitation(t, iss.Invitation.ID); !pending {
				t.Fatal("the Organization invitation must stay pending")
			}
			if n := creds(t, r.id); n != c0 {
				t.Fatalf("enrollment credentials: %d, want %d", n, c0)
			}
			if n := bindings(t, r.id); n != b0 {
				t.Fatalf("role bindings: %d, want %d", n, b0)
			}
		}
		t.Run("same_subject_session_signs_in", func(t *testing.T) {
			c0, b0 := creds(t, r.id), bindings(t, r.id)
			out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, live)
			cbOrdinary(t, "same-subject session at (a)", out, err)
			check(t, c0, b0)
		})
		t.Run("member_without_session_signs_in", func(t *testing.T) {
			c0, b0 := creds(t, r.id), bindings(t, r.id)
			out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, "")
			cbOrdinary(t, "current member at (f)", out, err)
			if out.Outcome != identity.OutcomeSignedIn || out.Credential == "" {
				t.Fatalf("current member at (f): %+v, want signed_in with a session", out)
			}
			check(t, c0, b0)
		})
		t.Run("other_principal_conflict", func(t *testing.T) {
			c0, b0 := creds(t, r.id), bindings(t, r.id)
			out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, other)
			if !errors.Is(err, identity.ErrIdentityConflict) || out.Enrollment != nil || out.Credential != "" {
				t.Fatalf("another principal's session: %+v %v, want identity_conflict", out, err)
			}
			check(t, c0, b0)
		})
	})

	t.Run("unknown_invitation_id_signed_in", func(t *testing.T) {
		r := adrMemberOf(w.dave)
		w2 := e.adrNewWorld(t)
		g2 := e.adrGroup(t, w2)
		foreign, ftok := e.adrMustIssue(t, w2.bob, w2.org, g2, "group_member", r.addr)
		var outcomes []string
		for _, c := range []struct{ name, inv, tok string }{
			// A well-formed unknown token: a malformed one is refused as invalid_request before any read.
			{"random_id", rlsUUID(t), base64.RawURLEncoding.EncodeToString(make([]byte, 32))},
			{"foreign_organization_id", foreign, ftok},
		} {
			t.Run(c.name, func(t *testing.T) {
				// A fresh same-subject session per case: the shared live credential was rotated (revoked) by the
				// earlier same-subject sign-in, and each ordinary sign-in here rotates its own.
				fresh := e.signInAt(t, e.id, w.org, w.dave.sub, w.dave.first, nil, "", "")
				c0, b0 := creds(t, r.id), bindings(t, r.id)
				out, err := e.cbCallback(t, w.org, r.sub, r.addr, c.inv, c.tok, fresh)
				cbOrdinary(t, c.name, out, err)
				outcomes = append(outcomes, out.Outcome)
				if n := creds(t, r.id); n != c0 {
					t.Fatalf("enrollment credentials: %d, want %d", n, c0)
				}
				if n := bindings(t, r.id); n != b0 {
					t.Fatalf("role bindings: %d, want %d", n, b0)
				}
			})
		}
		if len(outcomes) == 2 && outcomes[0] != outcomes[1] {
			t.Fatalf("unknown and foreign ids answer differently: %v", outcomes)
		}
		if _, _, pending := e.memInvitation(t, mustInvitationID(t, foreign)); !pending {
			t.Fatal("the foreign invitation must stay pending")
		}
	})
}

// TestAddressInvitationStatusAcrossDeadline (R-2): guarded status is read on the credential's own continuation. Without
// replay_invitation_id there is no invitation object and the recovery reader is never called; with it the object is
// {accepted, current|not_current}, current only from the reader, unchanged after the link's own deadline (status never
// re-checks invitation expiry) and after a Group-only removal it reads not_current.
func TestAddressInvitationStatusAcrossDeadline(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	g := e.adrGroup(t, w)
	status := func(t *testing.T, h identity.EnrollmentHandle) EnrollmentStatus {
		t.Helper()
		st, err := e.svc.EnrollmentStatus(context.Background(), h)
		if err != nil {
			t.Fatalf("status: %v", err)
		}
		return st
	}

	t.Run("without_continuation_never_calls_reader", func(t *testing.T) {
		r := e.adrNewcomer(t)
		e.adrMustIssue(t, w.bob, w.org, g, "group_member", r.addr) // pending, never replayed
		h := e.enrHandle(t, r.id, w.org)
		e.enrCapture()
		st := status(t, h)
		if st.Invitation != nil {
			t.Fatalf("invitation object without a continuation: %+v", st.Invitation)
		}
		if n := e.d1Recoveries(); n != 0 {
			t.Fatalf("recovery reader called %d times for a credential without a continuation", n)
		}
	})

	for _, current := range []bool{true, false} {
		name := "continuation_current"
		if !current {
			name = "continuation_not_current"
		}
		t.Run(name, func(t *testing.T) {
			r := e.adrNewcomer(t)
			inv, tok := e.d1Join(t, w, g, r, "group_member")
			if !current {
				e.d1RemoveGroup(t, w, r.id) // Group-only removal; the Organization binding survives
			}
			h := e.enrHandle(t, r.id, w.org)
			out, err := e.d1Admit(t, r, h, inv, tok)
			if err != nil || out.Outcome != identity.AdmitInvitationReplayed {
				t.Fatalf("replay on a fresh credential: %+v %v", out, err)
			}
			want := EnrollmentInvitationStatus{Outcome: "accepted", Access: "current"}
			if !current {
				want.Access = "not_current"
			}
			e.enrCapture()
			st := status(t, h)
			if st.Invitation == nil || *st.Invitation != want {
				t.Fatalf("status before the deadline: %+v, want %+v", st.Invitation, want)
			}
			if n := e.d1Recoveries(); n != 1 {
				t.Fatalf("recovery reader calls: %d, want 1", n)
			}
			e.adrExpire(t, inv)
			if st := status(t, h); st.Invitation == nil || *st.Invitation != want {
				t.Fatalf("status after the link's own deadline: %+v, want %+v (never re-checks expiry)", st.Invitation, want)
			}
		})
	}
}

// TestAddressInvitationPrivacy (P-1, M-7d): across an issue, a claim success, a claim refusal and a replay, neither the
// synthetic recipient address nor the raw token of any of them appears in the access log records or in any audit event
// of the Organization or its recipients; a planted copy of each is detected by the same check (the positive control).
// The signed-in explicit-invitation start and its continuation carry no directory fact and write nothing before T2.
func TestAddressInvitationPrivacy(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	g := e.adrGroup(t, w)

	t.Run("log_and_audit_canaries", func(t *testing.T) {
		r, refused := e.adrNewcomer(t), e.adrNewcomer(t)
		secrets := []string{r.addr, refused.addr}
		inv, tok := e.d1Join(t, w, g, r, "group_member") // issue and claim success
		secrets = append(secrets, tok)
		rinv, rtok := e.adrMustIssue(t, w.bob, w.org, g, "group_member", refused.addr)
		secrets = append(secrets, rtok)
		// claim refusal: other address evidence against this invitation (closed not_found)
		hr := e.enrHandle(t, refused.id, w.org)
		if _, err := e.d1Admit(t, adrRecipient{sub: refused.sub, id: refused.id, addr: memAddr("d1p")}, hr, rinv, rtok); CodeOf(err) != CodeNotFound {
			t.Fatalf("claim refusal: %v, want not_found", err)
		}
		// replay of the consumed invitation on a fresh credential
		if out, err := e.d1Admit(t, r, e.enrHandle(t, r.id, w.org), inv, tok); err != nil || out.Outcome != identity.AdmitInvitationReplayed {
			t.Fatalf("replay: %+v %v", out, err)
		}
		if f := cbLeaks(e.logs.String(), secrets); len(f) != 0 {
			t.Fatalf("the access log records carry %d recipient addresses or raw tokens", len(f))
		}
		var audit string
		if err := e.setup.QueryRow(context.Background(), `SELECT coalesce(string_agg(a::text, E'\n'), '') FROM audit.events a
 WHERE a.organization_id = $1::text::uuid OR a.actor_user_id IN ($2::text::uuid, $3::text::uuid)`, w.org.String(), r.id.String(),
			refused.id.String()).Scan(&audit); err != nil {
			t.Fatalf("read the audit events: %v", err)
		}
		if audit == "" {
			t.Fatal("no audit events read: the scan would pass vacuously")
		}
		if f := cbLeaks(audit, secrets); len(f) != 0 {
			t.Fatalf("audit events carry %d recipient addresses or raw tokens", len(f))
		}
		for _, s := range secrets {
			if len(cbLeaks(e.logs.String()+"\n"+audit+"\nplanted "+s, []string{s})) == 0 {
				t.Fatalf("the control does not detect a planted value")
			}
		}
	})

	t.Run("signed_in_start_and_continuation", func(t *testing.T) {
		if err := e.id.BindAdmitter(e.svc); err != nil {
			t.Fatal(err)
		}
		e.bind(t, w.dave, w.org)
		live := w.dave.in(t, w.org)
		pg := e.adrGroup(t, w)
		r := adrMemberOf(w.dave)
		inv, tok := e.adrMustIssue(t, w.bob, w.org, pg, "group_member", r.addr)
		canaries := []string{r.addr, tok, inv, r.id.String(), pg.String(), "group_member", "group_address", w.dave.first}
		rows := func(t *testing.T) [5]int {
			t.Helper()
			return [5]int{
				e.memCount(t, `SELECT count(*) FROM app.sessions WHERE user_id = $1::text::uuid`, r.id.String()),
				e.memCount(t, `SELECT count(*) FROM app.sessions WHERE user_id = $1::text::uuid AND revoked_at IS NOT NULL`, r.id.String()),
				e.memCount(t, `SELECT count(*) FROM app.enrollment_sessions WHERE user_id = $1::text::uuid`, r.id.String()),
				e.memCount(t, `SELECT count(*) FROM app.role_bindings WHERE subject_user_id = $1::text::uuid`, r.id.String()),
				e.memCount(t, `SELECT count(*) FROM audit.events WHERE organization_id = $1::text::uuid`, w.org.String()),
			}
		}
		before := rows(t)
		start, err := e.cbLogin(t, w.org, inv, live)
		if err != nil {
			t.Fatalf("signed-in explicit-invitation start: %v", err)
		}
		if f := cbLeaks(cbJSON(t, start), canaries); len(f) != 0 {
			t.Fatalf("the start response carries %d directory facts", len(f))
		}
		if got := rows(t); got != before {
			t.Fatalf("rows after the start (sessions, revoked, enrollment credentials, bindings, audit): %v, want %v", got, before)
		}
		if _, _, pending := e.memInvitation(t, mustInvitationID(t, inv)); !pending {
			t.Fatal("the start consumed the invitation")
		}
		out, err := e.cbCallback(t, w.org, r.sub, r.addr, inv, tok, live)
		cbAdmitted(t, "signed-in continuation", out, err, string(identity.AdmitAdmitted))
		if f := cbLeaks(cbJSON(t, out), canaries); len(f) != 0 {
			t.Fatalf("the callback answer carries %d directory facts", len(f))
		}
	})
}

// TestAddressInvitationConcurrentGroups (X-2): two eligible Group invitations for the same current Organization member,
// run as two overlapping uncommitted entry transactions, both complete and commit with no lock-upgrade failure: the
// entry keeps the Organization binding under the shared lock it took and never upgrades it. Each entry is a single
// attempt (no retry), so a 55P03 or a deadlock here is a failure, not a retried success.
func TestAddressInvitationConcurrentGroups(t *testing.T) {
	e := setupIT(t)
	t.Run("two_overlapping_entries_commit", func(t *testing.T) {
		w := e.adrNewWorld(t)
		e.adrMode(t, w.org, "invite_only")
		u := e.newUser(t)
		e.grantOrg(t, w.org, u, tenancy.OrgMember)
		r := adrMemberOf(u)
		g1, g2 := e.adrGroup(t, w), e.adrGroup(t, w)
		inv1, tok1 := e.adrMustIssue(t, w.bob, w.org, g1, "group_member", r.addr)
		inv2, tok2 := e.adrMustIssue(t, w.bob, w.org, g2, "group_member", r.addr)
		h1, h2 := e.enrHandle(t, r.id, w.org), e.enrHandle(t, r.id, w.org)
		a := invHoldIdentity(t, e.rlsRuntime(t), r.id)
		b := invHoldIdentity(t, e.rlsRuntime(t), r.id)
		o1, err := e.adrAcceptIn(a, adrCall{hash: h1.Digest[:], org: w.org, inv: inv1, token: tok1, sub: r.sub, addr: r.addr})
		if err != nil || o1.outcome != "joined" {
			t.Fatalf("first entry: %+v %v (SQLSTATE %s)", o1, err, pgState(err))
		}
		// The second entry runs while the first is uncommitted; the function sets its own NOWAIT and 500 ms lock timeout.
		o2, err := e.adrAcceptIn(b, adrCall{hash: h2.Digest[:], org: w.org, inv: inv2, token: tok2, sub: r.sub, addr: r.addr})
		if err != nil || o2.outcome != "joined" {
			t.Fatalf("second entry beside the first uncommitted: %+v %v (SQLSTATE %s), want joined with no lock failure", o2, err, pgState(err))
		}
		if err := a.tx.Commit(a.ctx); err != nil {
			t.Fatalf("first commit: %v (SQLSTATE %s)", err, pgState(err))
		}
		if err := b.tx.Commit(b.ctx); err != nil {
			t.Fatalf("second commit: %v (SQLSTATE %s)", err, pgState(err))
		}
		if n := e.memOrgBindings(t, w.org, r.id); n != 1 {
			t.Fatalf("Organization bindings: %d, want the one existing binding", n)
		}
		for _, g := range []tenancy.GroupID{g1, g2} {
			if n := e.cbGroupBindings(t, r.id, g); n != 1 {
				t.Fatalf("Group bindings for %s: %d, want 1", g, n)
			}
		}
		for _, inv := range []string{inv1, inv2} {
			if _, _, pending := e.memInvitation(t, mustInvitationID(t, inv)); pending {
				t.Fatalf("invitation %s must be consumed", inv)
			}
		}
	})
}

// TestAddressInvitationInviteOnlyCallbackAfterExpiry (R-2, the T1 gate of the real callback): in an Invite-only
// Organization the consumer's callback with the used link is admitted through the recovery branch before the link's
// expiry (a continuation, 202 with the credential) and refused after it (403 enrollment_closed, no credential cookie, no
// new continuation). Both requests are logged in before expiry.
func TestAddressInvitationInviteOnlyCallbackAfterExpiry(t *testing.T) {
	e := setupIT(t)
	w := e.adrNewWorld(t)
	e.adrMode(t, w.org, "invite_only")
	if err := e.id.BindAdmitter(e.svc); err != nil {
		t.Fatal(err)
	}
	g := e.adrGroup(t, w)
	r := e.adrNewcomer(t)
	inv, tok := e.d1Join(t, w, g, r, "group_member")
	before, after := e.d1CallbackReq(t, w.org, r.sub, r.addr, inv, tok), e.d1CallbackReq(t, w.org, r.sub, r.addr, inv, tok)
	var proofs int

	if !t.Run("before_expiry_recovery_admits", func(t *testing.T) {
		rec := httptest.NewRecorder()
		identity.NewHandler(e.id).Callback(rec, before)
		if rec.Code != http.StatusAccepted || !strings.Contains(rec.Body.String(), `"credential"`) {
			t.Fatalf("callback before expiry: %d %s, want 202 with the credential", rec.Code, rec.Body.String())
		}
		proofs = e.d1Proofs(t, r.id)
		if proofs < 2 {
			t.Fatalf("credentials with a proof or continuation: %d, want the admission and the continuation", proofs)
		}
	}) {
		return
	}

	t.Run("after_expiry_enrollment_closed", func(t *testing.T) {
		e.adrExpire(t, inv)
		rec := httptest.NewRecorder()
		identity.NewHandler(e.id).Callback(rec, after)
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusForbidden ||
			body["error"] != "enrollment_closed" || len(body) != 1 {
			t.Fatalf("callback after expiry: %d %s (%v), want 403 enrollment_closed only", rec.Code, rec.Body.String(), err)
		}
		if c := rec.Result().Header.Values("Set-Cookie"); len(c) != 0 || strings.Contains(rec.Body.String(), "credential") {
			t.Fatalf("a credential after expiry: %v %s", c, rec.Body.String())
		}
		if n := e.d1Proofs(t, r.id); n != proofs {
			t.Fatalf("credentials with a proof or continuation after expiry: %d, want %d", n, proofs)
		}
	})
}
