-- Group address invitations and the read-only Group roster (OS009 Plan §3.2, S3-S12; port of Beginify G120 00057 without
-- the personnel-eligibility role, table or step; docs/foundation/DATABASE-ISOLATION.md, AUDIT.md, AUTHORIZATION.md).
--
-- Additive, one goose transaction:
--   - Precondition: the owner and the six roles, version 26, 97 relations in schema app, no 00027 object, the helper
--     inventories (policy reader 12, claim writer 7, auth reader 11, provision writer 3), no helper with CREATE on app,
--     invitations_insert equal to the 00026 text and invitations_scope_consistent equal to the 00015 text (each re-stated
--     or probed; the deparse must not change), events_operation_valid equal to the 87-operation 00024 declaration (probed),
--     FORCE on app.invitations, app.enrollment_sessions and audit.events.
--   - app.invitations: invitations_scope_consistent gains the Group-scope address shape (intended_user_id NULL, address
--     set; S3: intended_user_id stays NULL after consumption and invitations_consumed_is_intended accepts the NULL left
--     side); invitations_insert gains a third disjunct inside the shared Organization and issuer predicate (exact Group
--     owner or admin, issuer a current Organization member; no MGR and no OVR term).
--   - app.enrollment_sessions.replay_invitation_id uuid (nullable, no foreign key): the status continuation written only
--     by the entry's verified replay; the claim writer gains UPDATE on that one column; the runtime gains nothing.
--   - Claim-writer definers, EXECUTE to the runtime and the owner only: app.rls_invitation_intent (the discriminator,
--     always one row, reads no context), app.rls_invitation_recovery (IDENTITY-context recovery reader) and
--     app.invitation_accept_group_address (the single acceptance entry, lock_timeout 500 ms, seven lock steps).
--     Claim-writer inventory 7 -> 10.
--   - Policy-reader definer app.rls_group_roster(p_group, p_after, p_limit) (STABLE, read-only): zero rows unless the
--     caller holds its own current membership binding of exactly p_group (the guard precedes the row source; Organization
--     owner/admin and the override do not qualify alone). Policy-reader inventory 12 -> 13.
--   - Audit: events_operation_valid gains membership.roster (87 -> 88), redeclared in full; written only by the facade on
--     access.denied rows. Actions 54, reasons 87 and resource types 14 unchanged; events_attribute unchanged.
--   - Postconditions: ownership, definer flags, search_path, EXECUTE and column privileges, policy and constraint
--     deparse, untouched bodies byte-equal, counts, no helper CREATE, FORCE kept.
--
-- Locks: ACCESS EXCLUSIVE on app.invitations (constraint and policy), app.enrollment_sessions (column) and audit.events
-- (operation constraint, one validating scan). Migrate, then deploy: version-26 code never names the new objects.
--
-- Down (development and test only; the runner refuses down/reapply with APP_ENV=production) refuses while any Group-scope
-- address invitation exists (address_invitations_present) or audit.events names membership.roster (history is never
-- discarded). Each existence read lifts FORCE on its own table, reads, and restores FORCE before anything else (the
-- 00024/00025 convention; a refusal rolls the lift back with the transaction). Otherwise it drops every object above,
-- revokes every grant above and restores the 00026 policy, the 00015 constraint and the 87-operation constraint.

-- +goose Up
-- +goose StatementBegin
DO $do$
DECLARE
  db text := current_database();
  ow regrole;
  rt regrole;
  pr regrole;
  ar regrole;
  cw regrole;
  pw regrole;
  n bigint;
  r record;
  sp text := current_setting('search_path');
  U    text := '(SELECT app.ctx_user())';
  O    text := '(SELECT app.ctx_org())';
  G    text := '(SELECT app.ctx_group())';
  MGR  text := '(SELECT app.rls_org_role()) IN (''org_owner'', ''org_admin'')';
  GMGR text := 'app.rls_group_role(group_id) IN (''group_owner'', ''group_admin'')';
  OVR  text := 'COALESCE((SELECT o.group_management_override FROM app.organizations o WHERE o.id = (SELECT app.ctx_org())), false)';
  e26 text;
  e27 text;
  before_dep text;
  after_dep text;
  probe_dep text;
  orig_dep text;
  untouched_before text;
  untouched_after text;
  app_policies bigint;
  app_classes bigint;
  scope_00015 text := '(scope_type = ''organization'' AND scope_id = organization_id AND group_id IS NULL '
    || 'AND role IN (''org_admin'', ''org_member'') AND intended_address IS NOT NULL) '
    || 'OR (scope_type = ''group'' AND group_id IS NOT NULL AND scope_id = group_id '
    || 'AND role IN (''group_admin'', ''group_member'') AND intended_user_id IS NOT NULL AND intended_address IS NULL)';
  scope_00027 text;
  -- The 87 operations of the 00024 declaration, in its order; 00027 appends membership.roster.
  ops87 text := '''access.resolve'', ''organization.get'', ''organization.get_policy'', ''organization.set_policy'', ''group.get'', '
    || '''group.rename'', ''group.change_slug'', ''business_profile.get'', ''business_profile.update'', ''object.put'', '
    || '''object.get'', ''object.metadata'', ''object.sign'', ''object.delete'', ''audit.read'', ''mcp.request'', '
    || '''domain.list'', ''domain.claim'', ''domain.rotate'', ''domain.verify'', ''domain.recheck'', ''domain.remove'', '
    || '''domain.retry_withdrawal'', ''organization.set_slug'', '
    || '''branding.get'', ''branding.update'', ''branding.reset'', ''branding.set_logo'', ''branding.remove_logo'', '
    || '''group.suggest_slug'', ''group.create'', ''group.list'', ''group.onboarding.get'', '
    || '''group.onboarding.complete_new'', ''group.onboarding.complete_existing'', ''business_profile.list'', '
    || '''membership.list'', ''membership.self'', ''membership.change_role'', ''membership.remove'', ''membership.leave'', '
    || '''ownership.promote'', ''ownership.demote'', ''ownership.transfer'', '
    || '''invitation.list'', ''invitation.mine'', ''invitation.candidates'', ''invitation.issue'', ''invitation.revoke'', '
    || '''invitation.get'', ''invitation.accept'', ''invitation.consume'', ''retirement.eligibility'', '
    || '''enrollment.start'', ''enrollment.public'', ''enrollment.status'', ''enrollment.request'', ''enrollment.admit'', '
    || '''enrollment.abandon'', ''enrollment.policy.get'', ''enrollment.policy.update'', ''enrollment.requests.list'', '
    || '''enrollment.requests.decide'', ''enrollment.requests.revoke'', ''organization.set_group_override'', '
    || '''signup.start'', ''signup.status'', ''signup.slug'', ''signup.create'', ''signup.challenge'', ''signup.prove'', '
    || '''signup.complete'', ''signup.abandon'', '
    || '''label.definition.list'', ''label.definition.create'', ''label.definition.update'', ''label.definition.delete'', '
    || '''label.assignment.list'', ''label.assign'', ''label.unassign'', '
    || '''profile.get'', ''profile.update'', ''profile.avatar.get'', ''profile.avatar.set'', ''profile.avatar.remove'', '
    || '''profile.groups.list'', ''profile.group_label.update''';
  ops88 text;
  untouched_fns regprocedure[];
BEGIN
  -- ---------------------------------------------------------------------------------------------------------------------
  -- Preconditions (each changes nothing; the re-statements and probes below are rolled back on any refusal).
  -- ---------------------------------------------------------------------------------------------------------------------
  IF current_user::text IS DISTINCT FROM
     (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'app') THEN
    RAISE EXCEPTION 'migrations must run as the owner of schema app, not %', current_user;
  END IF;
  IF to_regrole(db || '_runtime') IS NULL OR to_regrole(db || '_policy_reader') IS NULL OR to_regrole(db || '_auth_reader') IS NULL
     OR to_regrole(db || '_claim_writer') IS NULL OR to_regrole(db || '_provision_writer') IS NULL
     OR to_regrole(db || '_retention') IS NULL THEN
    RAISE EXCEPTION 'roles for database % are missing: run infra/postgres/provision-roles.sql (or a fresh 10-roles.sh) first', db;
  END IF;
  ow := current_user::regrole; rt := (db || '_runtime')::regrole; pr := (db || '_policy_reader')::regrole;
  ar := (db || '_auth_reader')::regrole; cw := (db || '_claim_writer')::regrole; pw := (db || '_provision_writer')::regrole;

  IF (SELECT max(version_id) FROM app.goose_db_version) IS DISTINCT FROM 26 THEN
    RAISE EXCEPTION 'version-26 precondition: the current version is %', (SELECT max(version_id) FROM app.goose_db_version);
  END IF;
  SELECT count(*) INTO n FROM pg_class c
  WHERE c.relnamespace = 'app'::regnamespace AND c.oid <> 'app.goose_db_version'::regclass
    AND c.oid IS DISTINCT FROM pg_get_serial_sequence('app.goose_db_version', 'id')::regclass
    AND c.oid NOT IN (SELECT i.indexrelid FROM pg_index i WHERE i.indrelid = 'app.goose_db_version'::regclass);
  IF n <> 97 THEN
    RAISE EXCEPTION 'version-26 precondition: schema app holds % relations, expected 97', n;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION 'version-26 precondition: the helper inventories differ';
  END IF;
  IF to_regprocedure('app.rls_invitation_intent(uuid, uuid)') IS NOT NULL
     OR to_regprocedure('app.rls_invitation_recovery(uuid, uuid)') IS NOT NULL
     OR to_regprocedure('app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text)') IS NOT NULL
     OR to_regprocedure('app.rls_group_roster(uuid, uuid, integer)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app.enrollment_sessions'::regclass
                  AND attname = 'replay_invitation_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'version-26 precondition: group address invitation objects already exist';
  END IF;
  IF has_schema_privilege(cw, 'app', 'CREATE') OR has_schema_privilege(pr, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-26 precondition: the claim writer or the policy reader holds CREATE on schema app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.invitations'::regclass, 'app.enrollment_sessions'::regclass,
                                                  'audit.events'::regclass)
               AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION 'version-26 precondition: FORCE on app.invitations, app.enrollment_sessions or audit.events differs';
  END IF;

  -- Deparsed text is pinned under a fixed search_path (the 00025 pattern), restored at the end.
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);

  -- The 00026 invitations_insert policy, re-stated: its deparse must not change.
  e26 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s AND (%s OR %s) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, MGR, GMGR, OVR, O);
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO before_dep FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert' AND p.polcmd = 'a' AND p.polpermissive
     AND p.polroles @> ARRAY[rt::oid, ow::oid] AND p.polroles <@ ARRAY[rt::oid, ow::oid];
  IF before_dep IS NULL THEN
    RAISE EXCEPTION 'version-26 precondition: invitations_insert is not the INSERT policy of the runtime and the owner';
  END IF;
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e26);
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO after_dep FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert';
  IF after_dep IS DISTINCT FROM before_dep THEN
    RAISE EXCEPTION 'version-26 precondition: invitations_insert differs from the 00026 text';
  END IF;

  -- The 00015 scope constraint, compared through a NOT VALID probe carrying the published text.
  SELECT pg_get_constraintdef(c.oid) INTO orig_dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_consistent';
  EXECUTE format('ALTER TABLE app.invitations ADD CONSTRAINT invitations_scope_00027_probe CHECK (%s) NOT VALID', scope_00015);
  SELECT pg_get_constraintdef(c.oid) INTO probe_dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_00027_probe';
  ALTER TABLE app.invitations DROP CONSTRAINT invitations_scope_00027_probe;
  IF orig_dep IS NULL OR orig_dep || ' NOT VALID' IS DISTINCT FROM probe_dep THEN
    RAISE EXCEPTION 'version-26 precondition: invitations_scope_consistent differs from the 00015 text';
  END IF;

  -- The operation constraint: exactly the 00024 87-operation declaration (00025 and 00026 do not touch it).
  SELECT pg_get_constraintdef(c.oid) INTO orig_dep FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  EXECUTE format('ALTER TABLE audit.events ADD CONSTRAINT events_operation_00027_probe CHECK (operation IS NULL OR operation IN (%s)) NOT VALID', ops87);
  SELECT pg_get_constraintdef(c.oid) INTO probe_dep FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_00027_probe';
  ALTER TABLE audit.events DROP CONSTRAINT events_operation_00027_probe;
  IF orig_dep IS NULL OR orig_dep || ' NOT VALID' IS DISTINCT FROM probe_dep
     OR (length(orig_dep) - length(replace(orig_dep, '::text', ''))) / length('::text') IS DISTINCT FROM 87
     OR position('membership.roster' IN orig_dep) > 0 THEN
    RAISE EXCEPTION 'version-26 precondition: events_operation_valid is not the 87-operation constraint';
  END IF;

  -- Untouched bodies: byte-equal (and identically owned and configured) before and after.
  untouched_fns := ARRAY['app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure,
                         'app.enrollment_admit(bytea, uuid, text, uuid)'::regprocedure,
                         'app.rls_user_enabled_lock(uuid, text, uuid)'::regprocedure,
                         'app.rls_invitation_pending(uuid, uuid)'::regprocedure,
                         'app.invitation_claim_group(uuid, bytea)'::regprocedure,
                         'app.invitation_claim_organization(uuid, bytea, text, text, text)'::regprocedure,
                         'app.enrollment_lock_organization(uuid)'::regprocedure];
  SELECT string_agg(p.oid::regprocedure::text || ':' || p.proowner::regrole::text || ':' || p.prosecdef::text || ':'
                    || coalesce(array_to_string(p.proconfig, '|'), '-') || ':' || coalesce(p.proacl::text, '-') || ':'
                    || md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text COLLATE "C")
    INTO untouched_before FROM pg_proc p WHERE p.oid = ANY (untouched_fns);
  SELECT count(*) INTO app_policies FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
   WHERE c.relnamespace IN ('app'::regnamespace, 'audit'::regnamespace);
  SELECT count(*) INTO app_classes FROM pg_class WHERE relnamespace = 'app'::regnamespace;

  -- ---------------------------------------------------------------------------------------------------------------------
  -- app.invitations: the Group-scope address shape and the third insert disjunct.
  -- ---------------------------------------------------------------------------------------------------------------------
  scope_00027 := scope_00015 || ' OR (scope_type = ''group'' AND group_id IS NOT NULL AND scope_id = group_id '
    || 'AND role IN (''group_admin'', ''group_member'') AND intended_user_id IS NULL AND intended_address IS NOT NULL)';
  EXECUTE format('ALTER TABLE app.invitations DROP CONSTRAINT invitations_scope_consistent, '
    || 'ADD CONSTRAINT invitations_scope_consistent CHECK (%s)', scope_00027);

  e27 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s AND (%s OR %s) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s '
    || 'AND intended_user_id IS NULL AND intended_address IS NOT NULL '
    || 'AND app.is_organization_member(issuer_user_id, %s)))', O, U, G, MGR, G, G, MGR, GMGR, OVR, O, G, G, GMGR, O);
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e27);

  -- ---------------------------------------------------------------------------------------------------------------------
  -- app.enrollment_sessions: the status continuation column (claim writer only).
  -- ---------------------------------------------------------------------------------------------------------------------
  ALTER TABLE app.enrollment_sessions ADD COLUMN replay_invitation_id uuid;
  EXECUTE format('GRANT UPDATE (replay_invitation_id) ON app.enrollment_sessions TO %I', cw);

  -- ---------------------------------------------------------------------------------------------------------------------
  -- Claim-writer definers: the discriminator, the recovery reader and the acceptance entry (created as the claim writer).
  -- ---------------------------------------------------------------------------------------------------------------------
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', cw);
  EXECUTE format('SET LOCAL ROLE %I', cw);

  EXECUTE $r$
CREATE FUNCTION app.rls_invitation_intent(p_id uuid, p_org uuid)
RETURNS TABLE (kind text, pending boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $f$
-- OS009 (00027): the trusted pre-claim discriminator. Always exactly one row; reads no context. kind is 'organization'
-- for an Organization invitation of p_org, 'group_address' for a Group-scope address row of p_org, and NULL otherwise (a
-- picker Group row, a foreign or unknown id); pending is true only for a known kind that is not consumed, not revoked
-- and unexpired. No address, role, issuer, group or digest leaves the body.
DECLARE
  k text;
  p boolean;
BEGIN
  SELECT CASE WHEN i.scope_type = 'organization' THEN 'organization'
              WHEN i.scope_type = 'group' AND i.intended_user_id IS NULL AND i.intended_address IS NOT NULL
                THEN 'group_address' END,
         i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
    INTO k, p
    FROM app.invitations i WHERE i.id = p_id AND i.organization_id = p_org;
  IF k IS NULL THEN
    p := false;
  END IF;
  RETURN QUERY SELECT k, coalesce(p, false);
END
$f$
$r$;

  EXECUTE $r$
CREATE FUNCTION app.rls_invitation_recovery(p_id uuid, p_org uuid)
RETURNS TABLE (recoverable boolean, "current" boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $f$
-- OS009 (00027): IDENTITY context only, answers for the context user only. recoverable: the Group-scope address
-- invitation p_id of p_org was consumed by the caller and its own deadline has not passed. current: it was consumed by
-- the caller, who holds an Organization binding in p_org and a binding of that exact Group at or above the offered role;
-- current is not gated by the deadline. Always exactly one row.
DECLARE
  u uuid := app.ctx_user();
  inv record;
  rec boolean := false;
  cur boolean := false;
BEGIN
  IF u IS NOT NULL AND app.ctx_org() IS NULL THEN
    SELECT i.role AS offered, i.group_id AS gid, i.expires_at AS deadline INTO inv
      FROM app.invitations i
     WHERE i.id = p_id AND i.organization_id = p_org AND i.scope_type = 'group'
       AND i.intended_user_id IS NULL AND i.intended_address IS NOT NULL
       AND i.consumed_at IS NOT NULL AND i.consumed_by_user_id = u;
    IF FOUND THEN
      rec := clock_timestamp() < inv.deadline;
      cur := EXISTS (SELECT 1 FROM app.role_bindings ob
                      WHERE ob.subject_user_id = u AND ob.scope_type = 'organization' AND ob.scope_id = p_org)
         AND EXISTS (SELECT 1 FROM app.role_bindings gb
                      WHERE gb.subject_user_id = u AND gb.scope_type = 'group' AND gb.scope_id = inv.gid
                        AND array_position(ARRAY['group_member', 'group_admin', 'group_owner']::text[], gb.role)
                            >= array_position(ARRAY['group_member', 'group_admin', 'group_owner']::text[], inv.offered));
    END IF;
  END IF;
  RETURN QUERY SELECT rec, cur;
END
$f$
$r$;

  EXECUTE $r$
CREATE FUNCTION app.invitation_accept_group_address(p_hash bytea, p_org uuid, p_id uuid, p_digest bytea, p_issuer text,
  p_subject text, p_address text)
RETURNS TABLE (outcome text, organization_id uuid, group_id uuid, role text, organization_binding_id uuid,
  group_binding_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '500ms'
AS $f$
#variable_conflict use_column
-- OS009 (00027, Plan §3.2): the single acceptance entry for a Group-scope address invitation, in one IDENTITY-shape
-- transaction. Lock order: (1) unlocked pass-1 read; (2) the Organization, shared (bounded wait);
-- (3) app.rls_user_enabled_lock (unchanged body, bounded wait); (4) own Organization binding shared, own exact-Group
-- binding no-key-update (NOWAIT); (5) the issuer's Organization and Group bindings shared (NOWAIT); (6) the invitation
-- no-key-update (NOWAIT) and the re-check; (7) the own live credential update (NOWAIT, else enrollment_expired), then the
-- restriction rows in seq order (NOWAIT). Decisions: restrictions first; then the exact intent; then consumed replay or
-- pending acceptance. A NOWAIT conflict or a lock_timeout is 55P03; the caller's transaction then rolls back whole.
DECLARE
  u uuid := app.ctx_user();
  inv app.invitations%ROWTYPE;
  g uuid;
  pu uuid;
  enabled boolean;
  sess uuid;
  ob uuid;
  gb uuid;
  gr text;
  iob uuid;
  igr text;
  ins uuid;
  res text;
  ranks constant text[] := ARRAY['group_member', 'group_admin', 'group_owner'];
BEGIN
  IF u IS NULL OR app.ctx_org() IS NOT NULL OR p_org IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  -- (1) pass 1: which Group, if any, to lock.
  SELECT i.* INTO inv FROM app.invitations i WHERE i.id = p_id;
  IF FOUND AND inv.organization_id = p_org AND inv.scope_type = 'group' THEN
    g := inv.group_id;
  END IF;

  -- (2) the Organization, shared.
  PERFORM 1 FROM app.organizations o WHERE o.id = p_org FOR SHARE OF o;
  -- (3) the recipient's own user row (existing body).
  enabled := app.rls_user_enabled_lock(u, 'organization', p_org);
  IF g IS NOT NULL THEN
    -- (4) own bindings.
    SELECT b.id INTO ob FROM app.role_bindings b
     WHERE b.subject_user_id = u AND b.scope_type = 'organization' AND b.scope_id = p_org
     FOR SHARE OF b NOWAIT;
    SELECT b.id, b.role INTO gb, gr FROM app.role_bindings b
     WHERE b.subject_user_id = u AND b.scope_type = 'group' AND b.scope_id = g
     FOR NO KEY UPDATE OF b NOWAIT;
    -- (5) the issuer's bindings.
    SELECT b.id INTO iob FROM app.role_bindings b
     WHERE b.subject_user_id = inv.issuer_user_id AND b.scope_type = 'organization' AND b.scope_id = p_org
     FOR SHARE OF b NOWAIT;
    SELECT b.role INTO igr FROM app.role_bindings b
     WHERE b.subject_user_id = inv.issuer_user_id AND b.scope_type = 'group' AND b.scope_id = g
     FOR SHARE OF b NOWAIT;
    -- (6) the invitation, then the re-check below reads the locked row.
    SELECT i.* INTO inv FROM app.invitations i WHERE i.id = p_id FOR NO KEY UPDATE OF i NOWAIT;
  END IF;
  -- (7) the own live credential, then the restriction rows.
  SELECT s.id INTO sess FROM app.enrollment_sessions s
   WHERE s.credential_hash = p_hash AND s.organization_id = p_org AND s.user_id = u
     AND s.revoked_at IS NULL AND s.expires_at > now()
   FOR UPDATE OF s NOWAIT;
  IF sess IS NULL THEN
    RETURN QUERY SELECT 'enrollment_expired'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM app.enrollment_restrictions x WHERE x.organization_id = p_org AND x.user_id = u
   ORDER BY x.seq FOR UPDATE OF x NOWAIT;

  -- Decision 1: any unlifted restriction refuses; nothing is lifted.
  IF EXISTS (SELECT 1 FROM app.enrollment_restrictions x
              WHERE x.organization_id = p_org AND x.user_id = u AND x.lifted_at IS NULL) THEN
    RAISE EXCEPTION 'enrollment_restricted' USING ERRCODE = 'P0001';
  END IF;

  -- Decision 2: the exact intent. Any mismatch is the one closed not_found, with no write. p_address arrives normalized
  -- exactly as intended_address was stored (the callback boundary owns normalization, as for the Organization claim).
  SELECT ip.user_id INTO pu FROM app.identity_principals ip WHERE ip.issuer = p_issuer AND ip.subject = p_subject;
  IF g IS NULL OR inv.id IS NULL OR p_digest IS NULL OR inv.token_digest <> p_digest OR inv.organization_id <> p_org
     OR inv.scope_type <> 'group' OR inv.group_id IS DISTINCT FROM g OR inv.scope_id IS DISTINCT FROM g
     OR inv.intended_user_id IS NOT NULL OR inv.intended_address IS NULL
     OR p_address IS DISTINCT FROM inv.intended_address OR pu IS DISTINCT FROM u OR enabled IS NOT TRUE THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  -- Decision 3: a consumed row is a replay (never after the link's own deadline; never a membership or proof write).
  IF inv.consumed_at IS NOT NULL THEN
    IF clock_timestamp() >= inv.expires_at THEN
      RETURN QUERY SELECT 'enrollment_expired'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
      RETURN;
    END IF;
    IF inv.consumed_by_user_id IS DISTINCT FROM u THEN
      RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
      RETURN;
    END IF;
    UPDATE app.enrollment_sessions s SET replay_invitation_id = p_id WHERE s.id = sess;
    IF ob IS NOT NULL AND gb IS NOT NULL
       AND array_position(ranks, gr) >= array_position(ranks, inv.role) THEN
      RETURN QUERY SELECT 'replay_current'::text, p_org, g, gr, ob, gb;
    ELSE
      RETURN QUERY SELECT 'replay_not_current'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    END IF;
    RETURN;
  END IF;

  -- Decision 4: a pending row.
  IF inv.revoked_at IS NOT NULL OR inv.expires_at <= clock_timestamp() THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;
  IF iob IS NULL OR igr IS NULL OR igr NOT IN ('group_owner', 'group_admin') THEN
    RAISE EXCEPTION 'issuer_authority_lost' USING ERRCODE = 'integrity_constraint_violation',
      CONSTRAINT = 'issuer_authority_lost';
  END IF;
  IF inv.issuer_user_id = u THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::uuid, NULL::text, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  -- Writes. (a) The Organization binding: an existing one is kept under the share lock taken at step 4 (a member's
  -- acceptances in different Groups share it and never upgrade it: an upgrade of two share holders deadlocks); write
  -- strength is taken only when step 4 found none, on the insert/conflict path.
  IF ob IS NULL THEN
    INSERT INTO app.role_bindings (id, organization_id, subject_user_id, scope_type, scope_id, group_id, role, source)
    VALUES (gen_random_uuid(), p_org, u, 'organization', p_org, NULL, 'org_member', 'membership')
    ON CONFLICT (subject_user_id, scope_type, scope_id) DO NOTHING;
    SELECT b.id INTO ob FROM app.role_bindings b
     WHERE b.subject_user_id = u AND b.scope_type = 'organization' AND b.scope_id = p_org
     FOR NO KEY UPDATE OF b;
  END IF;
  -- (b) The exact-Group binding: insert, else lock and compare.
  INSERT INTO app.role_bindings (id, organization_id, subject_user_id, scope_type, scope_id, group_id, role, source)
  VALUES (gen_random_uuid(), p_org, u, 'group', g, g, inv.role, 'membership')
  ON CONFLICT (subject_user_id, scope_type, scope_id) DO NOTHING
  RETURNING id INTO ins;
  SELECT b.id, b.role INTO gb, gr FROM app.role_bindings b
   WHERE b.subject_user_id = u AND b.scope_type = 'group' AND b.scope_id = g
   FOR NO KEY UPDATE OF b;
  IF ins IS NOT NULL THEN
    res := 'joined';
  ELSIF array_position(ranks, gr) < array_position(ranks, inv.role) THEN
    UPDATE app.role_bindings b SET role = inv.role WHERE b.id = gb;
    gr := inv.role;
    res := 'upgraded';
  ELSE
    res := 'already_member';
  END IF;
  -- (c) Consumption, bound to the Group binding; intended_user_id stays NULL.
  UPDATE app.invitations i SET consumed_at = now(), consumed_by_user_id = u, consumed_binding_id = gb WHERE i.id = p_id;
  -- (d) The admission proof on the credential carries the Organization binding (set once).
  UPDATE app.enrollment_sessions s SET admitted_at = now(), admitted_binding_id = ob
   WHERE s.id = sess AND s.admitted_at IS NULL;

  RETURN QUERY SELECT res, p_org, g, gr, ob, gb;
END
$f$
$r$;

  REVOKE ALL ON FUNCTION app.rls_invitation_intent(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION app.rls_invitation_recovery(uuid, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.rls_invitation_intent(uuid, uuid) TO %I, %I', rt, ow);
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.rls_invitation_recovery(uuid, uuid) TO %I, %I', rt, ow);
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text) '
    || 'TO %I, %I', rt, ow);
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', cw);

  -- ---------------------------------------------------------------------------------------------------------------------
  -- The Group roster reader (S10): one read-only policy-reader-owned definer, created as the policy reader (the 00024
  -- rls_group_member_cards pattern). Existing privileges only: it reads app.role_bindings, app.users and
  -- app.account_profiles exactly as app.rls_group_invitation_candidates does. No new role, privilege or grant.
  -- ---------------------------------------------------------------------------------------------------------------------
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', pr);
  EXECUTE format('SET LOCAL ROLE %I', pr);
  EXECUTE $r$
CREATE FUNCTION app.rls_group_roster(p_group uuid, p_after uuid, p_limit integer)
RETURNS TABLE (user_id uuid, display_name text, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $f$
#variable_conflict use_column
DECLARE
  u uuid := app.ctx_user();
  o uuid := app.ctx_org();
  g uuid := app.ctx_group();
  r text := app.rls_org_role();
BEGIN
  -- OS009 (00027, S10): zero rows unless the context is valid (a context user with a current Organization role in the
  -- context Organization), the selected Group (if any) is p_group, and the caller holds its OWN current membership
  -- binding of exactly p_group there. This guard precedes the row source. The Organization owner/admin role and the
  -- Group-management override are not read: neither qualifies alone.
  IF u IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT EXISTS (SELECT 1 FROM app.role_bindings mine WHERE mine.organization_id = o AND mine.scope_type = 'group'
                      AND mine.scope_id = p_group AND mine.subject_user_id = u AND mine.source = 'membership') THEN
    RETURN;
  END IF;
  -- The members of that exact Group, name and Group role only, after the cursor (NULL: from the start), at most
  -- least(p_limit, 101) rows, ordered by user id. The effective name only for a subject the relationship predicate admits
  -- (the candidate convention), the provider name otherwise. No address, Organization role, status, avatar or hint.
  RETURN QUERY
  SELECT c.id, CASE WHEN app.rls_profile_visible(c.id) THEN coalesce(ap.name, c.display_name) ELSE c.display_name END,
         c.grole
  FROM (
  SELECT us.id, us.display_name, rb.role::text AS grole FROM app.role_bindings rb JOIN app.users us ON us.id = rb.subject_user_id
  WHERE rb.organization_id = o AND rb.scope_type = 'group' AND rb.scope_id = p_group AND rb.source = 'membership'
    AND (p_after IS NULL OR us.id > p_after)
  ORDER BY us.id
  LIMIT least(p_limit, 101)
  ) c LEFT JOIN app.account_profiles ap ON ap.user_id = c.id
  ORDER BY c.id;
END
$f$
$r$;
  REVOKE ALL ON FUNCTION app.rls_group_roster(uuid, uuid, integer) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.rls_group_roster(uuid, uuid, integer) TO %I, %I', rt, ow);
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', pr);

  -- ---------------------------------------------------------------------------------------------------------------------
  -- The roster's audit operation: the 87-operation constraint redeclared in full with membership.roster appended (88).
  -- ---------------------------------------------------------------------------------------------------------------------
  ops88 := ops87 || ', ''membership.roster''';
  ALTER TABLE audit.events DROP CONSTRAINT events_operation_valid;
  EXECUTE format('ALTER TABLE audit.events ADD CONSTRAINT events_operation_valid CHECK (operation IS NULL OR operation IN (%s))', ops88);

  -- ---------------------------------------------------------------------------------------------------------------------
  -- Postconditions.
  -- ---------------------------------------------------------------------------------------------------------------------
  -- The operation constraint: 88 values, membership.roster once, the actions/reasons/resource types unchanged.
  SELECT pg_get_constraintdef(c.oid) INTO STRICT orig_dep FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  IF (length(orig_dep) - length(replace(orig_dep, '::text', ''))) / length('::text') IS DISTINCT FROM 88
     OR (length(orig_dep) - length(replace(orig_dep, '''membership.roster''::text', ''))) / length('''membership.roster''::text')
        IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-27 postcondition: events_operation_valid is not the 88-operation constraint';
  END IF;
  n := 0;
  FOR r IN SELECT c.conname::text AS conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
           WHERE c.conrelid = 'audit.events'::regclass
             AND c.conname IN ('events_action_valid', 'events_reason_valid', 'events_resource_type_valid') LOOP
    n := n + 1;
    IF (length(r.def) - length(replace(r.def, '::text', ''))) / length('::text') IS DISTINCT FROM
         (CASE r.conname WHEN 'events_action_valid' THEN 54 WHEN 'events_reason_valid' THEN 87 ELSE 14 END) THEN
      RAISE EXCEPTION 'version-27 postcondition: the catalog constraint % changed', r.conname;
    END IF;
  END LOOP;
  IF n <> 3 THEN
    RAISE EXCEPTION 'version-27 postcondition: % of the three other catalog constraints exist', n;
  END IF;

  -- Ownership and inventories.
  IF (SELECT proowner FROM pg_proc WHERE oid = 'app.rls_invitation_intent(uuid, uuid)'::regprocedure) <> cw
     OR (SELECT proowner FROM pg_proc WHERE oid = 'app.rls_invitation_recovery(uuid, uuid)'::regprocedure) <> cw
     OR (SELECT proowner FROM pg_proc WHERE oid = 'app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text)'::regprocedure) <> cw
     OR (SELECT proowner FROM pg_proc WHERE oid = 'app.rls_group_roster(uuid, uuid, integer)'::regprocedure) <> pr
     OR (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 13 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 10
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION 'version-27 postcondition: function ownership or the helper inventories differ';
  END IF;
  -- Definer flag, volatility, fixed configuration and an EXECUTE grant to exactly the runtime and the owner.
  FOR r IN SELECT p.oid::regprocedure::text AS f,
                  p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(array_to_string(p.proconfig, '|'), '-') || ':'
                  || coalesce((SELECT string_agg(l.v, '+' ORDER BY l.v COLLATE "C") FROM (
                                 SELECT CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ow THEN 'ow' ELSE 'other' END
                                        || '=' || a.privilege_type AS v
                                 FROM aclexplode(p.proacl) a WHERE a.grantee <> p.proowner) l), '-') AS actual,
                  CASE WHEN p.oid = 'app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text)'::regprocedure
                       THEN 'true:v:search_path=pg_catalog, pg_temp|lock_timeout=500ms:ow=EXECUTE+rt=EXECUTE'
                       ELSE 'true:s:search_path=pg_catalog, pg_temp:ow=EXECUTE+rt=EXECUTE' END AS expected
           FROM pg_proc p
           WHERE p.oid IN ('app.rls_invitation_intent(uuid, uuid)'::regprocedure, 'app.rls_invitation_recovery(uuid, uuid)'::regprocedure,
                           'app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text)'::regprocedure,
                           'app.rls_group_roster(uuid, uuid, integer)'::regprocedure) LOOP
    IF r.actual IS DISTINCT FROM r.expected THEN
      RAISE EXCEPTION 'version-27 postcondition: % is %', r.f, r.actual;
    END IF;
  END LOOP;
  -- The continuation column: UPDATE for the claim writer only.
  IF NOT has_column_privilege(cw, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE')
     OR has_column_privilege(rt, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE')
     OR has_column_privilege(rt, 'app.enrollment_sessions', 'replay_invitation_id', 'INSERT')
     OR has_column_privilege(pr, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE')
     OR has_column_privilege(ar, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE')
     OR has_column_privilege(pw, 'app.enrollment_sessions', 'replay_invitation_id', 'UPDATE') THEN
    RAISE EXCEPTION 'version-27 postcondition: replay_invitation_id column privileges differ';
  END IF;
  -- The policy and relation counts (no policy added or removed; the column adds no relation).
  IF (SELECT count(*) FROM pg_policy pol JOIN pg_class c ON c.oid = pol.polrelid
       WHERE c.relnamespace IN ('app'::regnamespace, 'audit'::regnamespace)) <> app_policies
     OR (SELECT count(*) FROM pg_class WHERE relnamespace = 'app'::regnamespace) <> app_classes THEN
    RAISE EXCEPTION 'version-27 postcondition: policy or relation counts changed';
  END IF;
  -- invitations_insert: re-stating the version-27 text must not change its deparse; roles and command kept.
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO before_dep FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert' AND p.polcmd = 'a' AND p.polpermissive
     AND p.polroles @> ARRAY[rt::oid, ow::oid] AND p.polroles <@ ARRAY[rt::oid, ow::oid];
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e27);
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO after_dep FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert';
  IF before_dep IS NULL OR after_dep IS DISTINCT FROM before_dep
     OR position('(intended_user_id IS NULL)' IN after_dep) = 0 THEN
    RAISE EXCEPTION 'version-27 postcondition: invitations_insert deparse';
  END IF;
  -- invitations_scope_consistent: the version-27 text (probe).
  SELECT pg_get_constraintdef(c.oid) INTO orig_dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_consistent';
  EXECUTE format('ALTER TABLE app.invitations ADD CONSTRAINT invitations_scope_00027_probe CHECK (%s) NOT VALID', scope_00027);
  SELECT pg_get_constraintdef(c.oid) INTO probe_dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_00027_probe';
  ALTER TABLE app.invitations DROP CONSTRAINT invitations_scope_00027_probe;
  IF orig_dep IS NULL OR orig_dep || ' NOT VALID' IS DISTINCT FROM probe_dep THEN
    RAISE EXCEPTION 'version-27 postcondition: invitations_scope_consistent deparse';
  END IF;
  -- Untouched bodies.
  SELECT string_agg(p.oid::regprocedure::text || ':' || p.proowner::regrole::text || ':' || p.prosecdef::text || ':'
                    || coalesce(array_to_string(p.proconfig, '|'), '-') || ':' || coalesce(p.proacl::text, '-') || ':'
                    || md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text COLLATE "C")
    INTO untouched_after FROM pg_proc p WHERE p.oid = ANY (untouched_fns);
  IF untouched_after IS DISTINCT FROM untouched_before THEN
    RAISE EXCEPTION 'version-27 postcondition: an untouched body changed';
  END IF;
  IF has_schema_privilege(cw, 'app', 'CREATE') OR has_schema_privilege(pr, 'app', 'CREATE')
     OR has_schema_privilege(ar, 'app', 'CREATE') OR has_schema_privilege(pw, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-27 postcondition: a helper kept CREATE on schema app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.invitations'::regclass, 'app.enrollment_sessions'::regclass,
                                                  'audit.events'::regclass)
               AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION 'version-27 postcondition: FORCE on app.invitations, app.enrollment_sessions or audit.events differs';
  END IF;

  PERFORM set_config('search_path', sp, true);
END
$do$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $do$
DECLARE
  db text := current_database();
  ow regrole;
  rt regrole;
  pr regrole;
  ar regrole;
  cw regrole;
  pw regrole;
  sp text := current_setting('search_path');
  U    text := '(SELECT app.ctx_user())';
  O    text := '(SELECT app.ctx_org())';
  G    text := '(SELECT app.ctx_group())';
  MGR  text := '(SELECT app.rls_org_role()) IN (''org_owner'', ''org_admin'')';
  GMGR text := 'app.rls_group_role(group_id) IN (''group_owner'', ''group_admin'')';
  OVR  text := 'COALESCE((SELECT o.group_management_override FROM app.organizations o WHERE o.id = (SELECT app.ctx_org())), false)';
  e26 text;
  dep text;
  probe_dep text;
  scope_00015 text := '(scope_type = ''organization'' AND scope_id = organization_id AND group_id IS NULL '
    || 'AND role IN (''org_admin'', ''org_member'') AND intended_address IS NOT NULL) '
    || 'OR (scope_type = ''group'' AND group_id IS NOT NULL AND scope_id = group_id '
    || 'AND role IN (''group_admin'', ''group_member'') AND intended_user_id IS NOT NULL AND intended_address IS NULL)';
  ops87 text := '''access.resolve'', ''organization.get'', ''organization.get_policy'', ''organization.set_policy'', ''group.get'', '
    || '''group.rename'', ''group.change_slug'', ''business_profile.get'', ''business_profile.update'', ''object.put'', '
    || '''object.get'', ''object.metadata'', ''object.sign'', ''object.delete'', ''audit.read'', ''mcp.request'', '
    || '''domain.list'', ''domain.claim'', ''domain.rotate'', ''domain.verify'', ''domain.recheck'', ''domain.remove'', '
    || '''domain.retry_withdrawal'', ''organization.set_slug'', '
    || '''branding.get'', ''branding.update'', ''branding.reset'', ''branding.set_logo'', ''branding.remove_logo'', '
    || '''group.suggest_slug'', ''group.create'', ''group.list'', ''group.onboarding.get'', '
    || '''group.onboarding.complete_new'', ''group.onboarding.complete_existing'', ''business_profile.list'', '
    || '''membership.list'', ''membership.self'', ''membership.change_role'', ''membership.remove'', ''membership.leave'', '
    || '''ownership.promote'', ''ownership.demote'', ''ownership.transfer'', '
    || '''invitation.list'', ''invitation.mine'', ''invitation.candidates'', ''invitation.issue'', ''invitation.revoke'', '
    || '''invitation.get'', ''invitation.accept'', ''invitation.consume'', ''retirement.eligibility'', '
    || '''enrollment.start'', ''enrollment.public'', ''enrollment.status'', ''enrollment.request'', ''enrollment.admit'', '
    || '''enrollment.abandon'', ''enrollment.policy.get'', ''enrollment.policy.update'', ''enrollment.requests.list'', '
    || '''enrollment.requests.decide'', ''enrollment.requests.revoke'', ''organization.set_group_override'', '
    || '''signup.start'', ''signup.status'', ''signup.slug'', ''signup.create'', ''signup.challenge'', ''signup.prove'', '
    || '''signup.complete'', ''signup.abandon'', '
    || '''label.definition.list'', ''label.definition.create'', ''label.definition.update'', ''label.definition.delete'', '
    || '''label.assignment.list'', ''label.assign'', ''label.unassign'', '
    || '''profile.get'', ''profile.update'', ''profile.avatar.get'', ''profile.avatar.set'', ''profile.avatar.remove'', '
    || '''profile.groups.list'', ''profile.group_label.update''';
BEGIN
  IF current_user::text IS DISTINCT FROM
     (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'app') THEN
    RAISE EXCEPTION 'migrations must run as the owner of schema app, not %', current_user;
  END IF;
  ow := current_user::regrole; rt := (db || '_runtime')::regrole; pr := (db || '_policy_reader')::regrole;
  ar := (db || '_auth_reader')::regrole; cw := (db || '_claim_writer')::regrole; pw := (db || '_provision_writer')::regrole;

  -- Refusals. The owner is bound by FORCE ROW LEVEL SECURITY, so each existence read is blind unless FORCE is lifted;
  -- each table's FORCE is lifted only for its own read and restored before anything else (a refusal rolls the lift back
  -- with the transaction).
  ALTER TABLE app.invitations NO FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM app.invitations WHERE scope_type = 'group' AND intended_user_id IS NULL) THEN
    RAISE EXCEPTION 'address_invitations_present'
      USING DETAIL = 'refusing to roll back 00027: Group-scope address invitations exist; version 26 cannot represent them';
  END IF;
  ALTER TABLE app.invitations FORCE ROW LEVEL SECURITY;
  ALTER TABLE audit.events NO FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM audit.events WHERE operation = 'membership.roster') THEN
    RAISE EXCEPTION 'refusing to roll back 00027: audit.events holds Group roster history (history is never discarded)';
  END IF;
  ALTER TABLE audit.events FORCE ROW LEVEL SECURITY;

  -- The claim-writer definers, dropped as their owner.
  EXECUTE format('SET LOCAL ROLE %I', cw);
  DROP FUNCTION app.invitation_accept_group_address(bytea, uuid, uuid, bytea, text, text, text);
  DROP FUNCTION app.rls_invitation_recovery(uuid, uuid);
  DROP FUNCTION app.rls_invitation_intent(uuid, uuid);
  EXECUTE format('SET LOCAL ROLE %I', ow);
  -- The roster reader, dropped as its owner, the policy reader.
  EXECUTE format('SET LOCAL ROLE %I', pr);
  DROP FUNCTION app.rls_group_roster(uuid, uuid, integer);
  EXECUTE format('SET LOCAL ROLE %I', ow);

  EXECUTE format('REVOKE UPDATE (replay_invitation_id) ON app.enrollment_sessions FROM %I', cw);
  ALTER TABLE app.enrollment_sessions DROP COLUMN replay_invitation_id;

  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);
  e26 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s AND (%s OR %s) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, MGR, GMGR, OVR, O);
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e26);
  EXECUTE format('ALTER TABLE app.invitations DROP CONSTRAINT invitations_scope_consistent, '
    || 'ADD CONSTRAINT invitations_scope_consistent CHECK (%s)', scope_00015);

  -- The version-26 operation constraint: the 87-operation declaration, in full.
  ALTER TABLE audit.events DROP CONSTRAINT events_operation_valid;
  EXECUTE format('ALTER TABLE audit.events ADD CONSTRAINT events_operation_valid CHECK (operation IS NULL OR operation IN (%s))', ops87);

  -- Postconditions: the version-26 state.
  SELECT pg_get_constraintdef(c.oid) INTO dep FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  IF (length(dep) - length(replace(dep, '::text', ''))) / length('::text') IS DISTINCT FROM 87
     OR position('membership.roster' IN dep) > 0 THEN
    RAISE EXCEPTION 'version-26 postcondition: events_operation_valid is not the 87-operation constraint';
  END IF;
  SELECT pg_get_constraintdef(c.oid) INTO dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_consistent';
  EXECUTE format('ALTER TABLE app.invitations ADD CONSTRAINT invitations_scope_00027_probe CHECK (%s) NOT VALID', scope_00015);
  SELECT pg_get_constraintdef(c.oid) INTO probe_dep FROM pg_constraint c
   WHERE c.conrelid = 'app.invitations'::regclass AND c.conname = 'invitations_scope_00027_probe';
  ALTER TABLE app.invitations DROP CONSTRAINT invitations_scope_00027_probe;
  IF dep IS NULL OR dep || ' NOT VALID' IS DISTINCT FROM probe_dep THEN
    RAISE EXCEPTION 'version-26 postcondition: invitations_scope_consistent is not the 00015 text';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app.enrollment_sessions'::regclass
                  AND attname = 'replay_invitation_id' AND NOT attisdropped)
     OR has_schema_privilege(cw, 'app', 'CREATE') OR has_schema_privilege(pr, 'app', 'CREATE')
     OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert'
                      AND p.polcmd = 'a' AND p.polroles @> ARRAY[rt::oid, ow::oid] AND p.polroles <@ ARRAY[rt::oid, ow::oid])
     OR EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.invitations'::regclass, 'app.enrollment_sessions'::regclass,
                                                     'audit.events'::regclass)
                  AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION 'version-26 postcondition: Down did not restore the version-26 inventories, column, grants or FORCE';
  END IF;
  PERFORM set_config('search_path', sp, true);
END
$do$;
-- +goose StatementEnd
