-- Workspace invite directory privacy (OS009 Plan §3.1; port of Beginify G124 00056; docs/foundation/DATABASE-ISOLATION.md,
-- AUTHORIZATION.md). Browsing the Organization's members as Group invitation candidates, and inviting one into a Group by
-- user ID, need a current Organization owner or admin with G060 authority over the target Group (its own
-- group_owner/group_admin role, or the Organization's override). A Group owner or admin who is an ordinary Organization
-- member (a Workspace-only manager) is refused both, in the database as in the facade.
--
-- Forward only, one goose transaction; 00001-00025 are unchanged and no data is written:
--   - Precondition: the owner and the six roles, version 25, 97 relations in schema app, the helper inventories (policy
--     reader 12, claim writer 7, auth reader 11, provision writer 3), the version-25 candidate reader (the 00023 body,
--     md5-pinned, owned by the policy reader, SECURITY DEFINER, STABLE, fixed search_path) and invitations_insert equal to
--     the 00017 text (re-stated; the deparse must not change).
--   - app.rls_group_invitation_candidates(uuid, uuid, integer): replaced in place by its owner, the policy reader (the
--     00017/00023 SET LOCAL ROLE chain). Only the admission changes, from
--       (Organization owner/admin AND override) OR Group owner/admin
--     to
--       Organization owner/admin AND (Group owner/admin OR override);
--     the page query, its order, the cursor, least(p_limit, 101) and the profile rule are verbatim. Up verifies that the
--     new body equals the 00023 body with the one admission anchor exchanged, so nothing else can differ. Signature,
--     owner, definer flag, volatility, configuration and ACL unchanged.
--   - invitations_insert on app.invitations: the Group branch's authority term (GMGR OR (MGR AND OVR)) of 00017 becomes
--     MGR AND (GMGR OR OVR); every other conjunct and the Organization branch are unchanged. Roles and command unchanged.
--   - Postconditions: the exact version-26 state; relation, policy and helper counts and the other invitations policies
--     unchanged.
--
-- Locks: ACCESS EXCLUSIVE on app.invitations for the policy change; catalog-only body replacement.
--
-- Down (development and test only; the runner refuses down/reapply with APP_ENV=production) restores the 00023 body
-- (md5-pinned) and the 00017 policy text exactly. It has no refusal (no data depends on the narrowing) and re-opens the
-- directory to Workspace-only managers.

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
  U text := '(SELECT app.ctx_user())';
  O text := '(SELECT app.ctx_org())';
  G text := '(SELECT app.ctx_group())';
  MGR text := '(SELECT app.rls_org_role()) IN (''org_owner'', ''org_admin'')';
  GMGR text := 'app.rls_group_role(group_id) IN (''group_owner'', ''group_admin'')';
  OVR text := 'COALESCE((SELECT o.group_management_override FROM app.organizations o WHERE o.id = (SELECT app.ctx_org())), false)';
  -- The 00023 admission of the reader, exactly once in its body.
  a_old text := $a$  -- G060: the Organization path only with the override; the Group's owner/admin otherwise.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce((r IN ('org_owner', 'org_admin')
                      AND coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false))
                     OR app.rls_group_role(p_group) IN ('group_owner', 'group_admin'), false)$a$;
  a_new text := $a$  -- OS009 (G124): an Organization owner or admin only, with G060 authority over the Group (its own owner/admin
  -- role or the Organization's override); a Workspace-only manager (an ordinary Organization member) reads nothing.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce(r IN ('org_owner', 'org_admin')
                     AND (app.rls_group_role(p_group) IN ('group_owner', 'group_admin')
                          OR coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false)),
                     false)$a$;
  e17 text;
  e26 text;
  pol_before text;
  pol_v17 text;
  pol_after text;
  others_before text;
  acl_before text;
  rel_before bigint;
  pol_count_before bigint;
  n bigint;
  orig text;
  src text;
  actual text;
  sp text := current_setting('search_path');
BEGIN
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

  -- Version 25.
  IF (SELECT max(version_id) FROM app.goose_db_version) IS DISTINCT FROM 25 THEN
    RAISE EXCEPTION 'version-25 precondition: the current version is %', (SELECT max(version_id) FROM app.goose_db_version);
  END IF;
  SELECT count(*) INTO n FROM pg_class c
  WHERE c.relnamespace = 'app'::regnamespace AND c.oid <> 'app.goose_db_version'::regclass
    AND c.oid IS DISTINCT FROM pg_get_serial_sequence('app.goose_db_version', 'id')::regclass
    AND c.oid NOT IN (SELECT i.indexrelid FROM pg_index i WHERE i.indrelid = 'app.goose_db_version'::regclass);
  IF n <> 97 THEN
    RAISE EXCEPTION 'version-25 precondition: schema app holds % relations, expected 97', n;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION 'version-25 precondition: the helper inventories differ';
  END IF;

  -- Deparsed policy text is pinned under a fixed search_path (the 00025 pattern), restored at the end.
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);

  -- The 00017 invitations_insert text and its version-26 form (the Group branch's authority term only).
  e17 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND (%s OR (%s AND %s)) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, GMGR, MGR, OVR, O);
  e26 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s AND (%s OR %s) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, MGR, GMGR, OVR, O);

  -- The version-25 candidate reader: the 00023 body (md5 as pinned by the 00023/00024 postcondition inventories).
  SELECT p.prosrc, p.proacl::text INTO STRICT orig, acl_before FROM pg_proc p
   WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure;
  IF md5(orig) IS DISTINCT FROM '71d009452af524e1c92b78c7cb79ca9e'
     OR (length(orig) - length(replace(orig, a_old, ''))) / length(a_old) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-25 precondition: app.rls_group_invitation_candidates is not the reviewed 00023 body';
  END IF;
  -- The expected version-26 body: the 00023 body with the one admission anchor exchanged. The literal body created below
  -- must equal it exactly (checked in the postconditions).
  src := replace(orig, a_old, a_new);
  SELECT format('%s:%s:%s:%s:%s', CASE p.proowner WHEN pr::oid THEN 'pr' ELSE 'other' END, p.prosecdef::text,
                p.provolatile::text, p.proretset::text, coalesce(array_to_string(p.proconfig, '|'), '-'))
    INTO STRICT actual FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure;
  IF actual IS DISTINCT FROM 'pr:true:s:true:search_path=pg_catalog, pg_temp' OR has_schema_privilege(pr, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-25 precondition: app.rls_group_invitation_candidates is %', actual;
  END IF;

  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO pol_before FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert' AND p.polcmd = 'a' AND p.polpermissive
     AND p.polroles @> ARRAY[rt::oid, ow::oid] AND p.polroles <@ ARRAY[rt::oid, ow::oid];
  IF pol_before IS NULL THEN
    RAISE EXCEPTION 'version-25 precondition: invitations_insert is not the 00017 INSERT policy of the runtime and the owner';
  END IF;
  -- The current text must be the 00017 text: re-stating it (no change in meaning) must deparse to what is there.
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e17);
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO pol_v17 FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert';
  IF pol_v17 IS DISTINCT FROM pol_before THEN
    RAISE EXCEPTION 'version-25 precondition: invitations_insert is not the 00017 text';
  END IF;
  SELECT string_agg(p.polname::text || ':' || p.polcmd::text || ':' || coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || ':'
                    || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'), ';' ORDER BY p.polname COLLATE "C")
    INTO others_before FROM pg_policy p WHERE p.polrelid = 'app.invitations'::regclass AND p.polname <> 'invitations_insert';
  SELECT count(*) INTO pol_count_before FROM pg_policy;
  SELECT count(*) INTO rel_before FROM pg_class c WHERE c.relnamespace = 'app'::regnamespace;

  -- (1) The candidate reader, replaced explicitly by its owner, the policy reader, with the full function text: the 00023
  -- body with the admission anchor exchanged, nothing else. CREATE OR REPLACE keeps the owner and the ACL.
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', pr);
  EXECUTE format('SET LOCAL ROLE %I', pr);
  EXECUTE $r$
CREATE OR REPLACE FUNCTION app.rls_group_invitation_candidates(p_group uuid, p_after uuid, p_limit integer)
  RETURNS TABLE (user_id uuid, display_name text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  o uuid := app.ctx_org();
  g uuid := app.ctx_group();
  r text := app.rls_org_role();
BEGIN
  -- OS009 (G124): an Organization owner or admin only, with G060 authority over the Group (its own owner/admin
  -- role or the Organization's override); a Workspace-only manager (an ordinary Organization member) reads nothing.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce(r IN ('org_owner', 'org_admin')
                     AND (app.rls_group_role(p_group) IN ('group_owner', 'group_admin')
                          OR coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false)),
                     false)
     OR NOT EXISTS (SELECT 1 FROM app.role_bindings x WHERE x.organization_id = o AND x.scope_type = 'group'
                      AND x.scope_id = p_group AND x.source = 'membership') THEN
    RETURN;
  END IF;
  -- G074: the effective name only for a subject the relationship predicate admits (at most one call per emitted row);
  -- the page query below is the 00017 one, verbatim: candidate set, order and cursor are unchanged. No avatar field.
  RETURN QUERY
  SELECT c.id, CASE WHEN app.rls_profile_visible(c.id) THEN coalesce(ap.name, c.display_name) ELSE c.display_name END
  FROM (
  SELECT us.id, us.display_name FROM app.role_bindings rb JOIN app.users us ON us.id = rb.subject_user_id
  WHERE rb.organization_id = o AND rb.scope_type = 'organization' AND rb.scope_id = o AND rb.source = 'membership'
    AND us.status = 'active' AND (p_after IS NULL OR us.id > p_after)
    AND NOT EXISTS (SELECT 1 FROM app.role_bindings gb WHERE gb.subject_user_id = rb.subject_user_id
                      AND gb.organization_id = o AND gb.scope_type = 'group' AND gb.scope_id = p_group)
  ORDER BY us.id
  LIMIT least(p_limit, 101)
  ) c LEFT JOIN app.account_profiles ap ON ap.user_id = c.id
  ORDER BY c.id;
END $$
$r$;
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', pr);

  -- (2) invitations_insert: the Group branch requires an Organization owner or admin, then the Group's owner/admin role
  -- or the override; the Organization branch and every other conjunct unchanged.
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e26);

  -- (3) Postconditions: the exact version-26 state.
  SELECT format('%s:%s:%s:%s:%s', CASE p.proowner WHEN pr::oid THEN 'pr' ELSE 'other' END, p.prosecdef::text,
                p.provolatile::text, p.proretset::text, coalesce(array_to_string(p.proconfig, '|'), '-'))
    INTO STRICT actual FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure;
  IF actual IS DISTINCT FROM 'pr:true:s:true:search_path=pg_catalog, pg_temp'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure)
        IS DISTINCT FROM md5(src)
     OR md5(src) = '71d009452af524e1c92b78c7cb79ca9e'
     OR (SELECT p.proacl::text FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure)
        IS DISTINCT FROM acl_before
     OR has_function_privilege('public', 'app.rls_group_invitation_candidates(uuid, uuid, integer)', 'EXECUTE')
     OR has_schema_privilege(pr, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-26 postcondition: app.rls_group_invitation_candidates is %', actual;
  END IF;
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO pol_after FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert' AND p.polcmd = 'a' AND p.polpermissive
     AND p.polroles @> ARRAY[rt::oid, ow::oid] AND p.polroles <@ ARRAY[rt::oid, ow::oid];
  IF pol_after IS NULL OR pol_after = pol_before
     OR (SELECT string_agg(p.polname::text || ':' || p.polcmd::text || ':' || coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || ':'
                           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-'), ';' ORDER BY p.polname COLLATE "C")
           FROM pg_policy p WHERE p.polrelid = 'app.invitations'::regclass AND p.polname <> 'invitations_insert')
        IS DISTINCT FROM others_before
     OR (SELECT count(*) FROM pg_policy) IS DISTINCT FROM pol_count_before THEN
    RAISE EXCEPTION 'version-26 postcondition: the invitations policies are not the version-25 set with the narrowed insert';
  END IF;
  IF (SELECT count(*) FROM pg_class c WHERE c.relnamespace = 'app'::regnamespace) IS DISTINCT FROM rel_before
     OR (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION 'version-26 postcondition: the relation or helper counts changed';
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
  U text := '(SELECT app.ctx_user())';
  O text := '(SELECT app.ctx_org())';
  G text := '(SELECT app.ctx_group())';
  MGR text := '(SELECT app.rls_org_role()) IN (''org_owner'', ''org_admin'')';
  GMGR text := 'app.rls_group_role(group_id) IN (''group_owner'', ''group_admin'')';
  OVR text := 'COALESCE((SELECT o.group_management_override FROM app.organizations o WHERE o.id = (SELECT app.ctx_org())), false)';
  a_old text := $a$  -- G060: the Organization path only with the override; the Group's owner/admin otherwise.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce((r IN ('org_owner', 'org_admin')
                      AND coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false))
                     OR app.rls_group_role(p_group) IN ('group_owner', 'group_admin'), false)$a$;
  a_new text := $a$  -- OS009 (G124): an Organization owner or admin only, with G060 authority over the Group (its own owner/admin
  -- role or the Organization's override); a Workspace-only manager (an ordinary Organization member) reads nothing.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce(r IN ('org_owner', 'org_admin')
                     AND (app.rls_group_role(p_group) IN ('group_owner', 'group_admin')
                          OR coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false)),
                     false)$a$;
  e17 text;
  e26 text;
  pol_now text;
  pol_v26 text;
  roles_before oid[];
  acl_before text;
  orig text;
  sp text := current_setting('search_path');
BEGIN
  IF current_user::text IS DISTINCT FROM
     (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'app') THEN
    RAISE EXCEPTION 'migrations must run as the owner of schema app, not %', current_user;
  END IF;
  ow := current_user::regrole; rt := (db || '_runtime')::regrole; pr := (db || '_policy_reader')::regrole;
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);
  e17 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND (%s OR (%s AND %s)) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, GMGR, MGR, OVR, O);
  e26 := format('organization_id = %s AND issuer_user_id = %s AND ((scope_type = ''organization'' AND %s IS NULL AND %s) '
    || 'OR (scope_type = ''group'' AND (%s IS NULL OR group_id = %s) AND %s AND (%s OR %s) '
    || 'AND intended_user_id IS DISTINCT FROM issuer_user_id '
    || 'AND app.is_organization_member(intended_user_id, %s)))', O, U, G, MGR, G, G, MGR, GMGR, OVR, O);

  -- Preconditions: the version-26 forms of both objects.
  SELECT p.prosrc, p.proacl::text INTO STRICT orig, acl_before FROM pg_proc p
   WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure;
  IF (length(orig) - length(replace(orig, a_new, ''))) / length(a_new) IS DISTINCT FROM 1
     OR md5(replace(orig, a_new, a_old)) IS DISTINCT FROM '71d009452af524e1c92b78c7cb79ca9e'
     OR has_schema_privilege(pr, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-26 precondition: app.rls_group_invitation_candidates is not the reviewed version-26 body';
  END IF;
  SELECT pg_get_expr(p.polwithcheck, p.polrelid), p.polroles INTO pol_now, roles_before FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert';
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e26);
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO pol_v26 FROM pg_policy p
   WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert';
  IF pol_now IS NULL OR pol_v26 IS DISTINCT FROM pol_now THEN
    RAISE EXCEPTION 'version-26 precondition: invitations_insert is not the version-26 text';
  END IF;

  -- The 00023 reader, restored explicitly by its owner, the policy reader, with the full 00023 function text verbatim
  -- (md5-pinned below). CREATE OR REPLACE keeps the owner and the ACL.
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', pr);
  EXECUTE format('SET LOCAL ROLE %I', pr);
  EXECUTE $r$
CREATE OR REPLACE FUNCTION app.rls_group_invitation_candidates(p_group uuid, p_after uuid, p_limit integer)
  RETURNS TABLE (user_id uuid, display_name text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  o uuid := app.ctx_org();
  g uuid := app.ctx_group();
  r text := app.rls_org_role();
BEGIN
  -- G060: the Organization path only with the override; the Group's owner/admin otherwise.
  IF app.ctx_user() IS NULL OR o IS NULL OR r IS NULL OR p_group IS NULL OR p_limit IS NULL OR p_limit < 1
     OR (g IS NOT NULL AND g <> p_group)
     OR NOT coalesce((r IN ('org_owner', 'org_admin')
                      AND coalesce((SELECT org.group_management_override FROM app.organizations org WHERE org.id = o), false))
                     OR app.rls_group_role(p_group) IN ('group_owner', 'group_admin'), false)
     OR NOT EXISTS (SELECT 1 FROM app.role_bindings x WHERE x.organization_id = o AND x.scope_type = 'group'
                      AND x.scope_id = p_group AND x.source = 'membership') THEN
    RETURN;
  END IF;
  -- G074: the effective name only for a subject the relationship predicate admits (at most one call per emitted row);
  -- the page query below is the 00017 one, verbatim: candidate set, order and cursor are unchanged. No avatar field.
  RETURN QUERY
  SELECT c.id, CASE WHEN app.rls_profile_visible(c.id) THEN coalesce(ap.name, c.display_name) ELSE c.display_name END
  FROM (
  SELECT us.id, us.display_name FROM app.role_bindings rb JOIN app.users us ON us.id = rb.subject_user_id
  WHERE rb.organization_id = o AND rb.scope_type = 'organization' AND rb.scope_id = o AND rb.source = 'membership'
    AND us.status = 'active' AND (p_after IS NULL OR us.id > p_after)
    AND NOT EXISTS (SELECT 1 FROM app.role_bindings gb WHERE gb.subject_user_id = rb.subject_user_id
                      AND gb.organization_id = o AND gb.scope_type = 'group' AND gb.scope_id = p_group)
  ORDER BY us.id
  LIMIT least(p_limit, 101)
  ) c LEFT JOIN app.account_profiles ap ON ap.user_id = c.id
  ORDER BY c.id;
END $$
$r$;
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', pr);

  -- The 00017 invitations_insert text, exactly.
  EXECUTE format('ALTER POLICY invitations_insert ON app.invitations WITH CHECK (%s)', e17);

  -- Postconditions: the version-25 state.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure)
       IS DISTINCT FROM '71d009452af524e1c92b78c7cb79ca9e'
     OR (SELECT format('%s:%s:%s:%s', CASE p.proowner WHEN pr::oid THEN 'pr' ELSE 'other' END, p.prosecdef::text,
                       p.provolatile::text, coalesce(array_to_string(p.proconfig, '|'), '-'))
           FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure)
        IS DISTINCT FROM 'pr:true:s:search_path=pg_catalog, pg_temp'
     OR (SELECT p.proacl::text FROM pg_proc p WHERE p.oid = 'app.rls_group_invitation_candidates(uuid, uuid, integer)'::regprocedure)
        IS DISTINCT FROM acl_before
     OR has_schema_privilege(pr, 'app', 'CREATE')
     OR (SELECT pg_get_expr(p.polwithcheck, p.polrelid) FROM pg_policy p
          WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert') = pol_now
     OR (SELECT p.polroles FROM pg_policy p WHERE p.polrelid = 'app.invitations'::regclass AND p.polname = 'invitations_insert')
        IS DISTINCT FROM roles_before THEN
    RAISE EXCEPTION 'version-25 postcondition: Down did not restore the version-25 state';
  END IF;
  PERFORM set_config('search_path', sp, true);
END
$do$;
-- +goose StatementEnd
