-- New Organizations open for enrollment (OS005 Plan; docs/foundation/TENANCY.md, DATABASE-ISOLATION.md).
--
-- One goose transaction, forward only (00001-00027 are unchanged):
--   - Precondition: the provision writer role, the 00021 8-argument app.signup_provision_organization body (md5(prosrc))
--     owned by the provision writer, and no INSERT or UPDATE of app.organizations.enrollment_mode for that writer.
--   - GRANT INSERT (enrollment_mode) ON app.organizations to the provision writer only: no SELECT or UPDATE of the column,
--     no other role, no policy change.
--   - app.signup_provision_organization (provision writer, replaced in place by its owner, the 00021 pattern): the one
--     changed statement inserts the new Organization with enrollment_mode 'open'. Every other provisioning statement,
--     the signature, the result shape, the definer flag and the search_path are unchanged. The readiness defaults
--     (created_after_ledger, resolved now) satisfy organizations_open_requires_resolved_history for the new row.
--   - The column default stays 'invite_only': every other insert path and every existing Organization is unchanged; no
--     row is updated.
--   - Postconditions: the INSERT-only grant, the unchanged default, the open body (md5(prosrc)) with its definer flag.
--
-- Down (development and test only; the runner refuses down/reapply with APP_ENV=production) requires the version-28
-- body, restores the 00021 body byte for byte (md5(prosrc)) and revokes the grant. It refuses on no data: Organizations
-- created open keep their enrollment_mode, which the version-27 schema already admits.

-- +goose Up
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  pw text := current_database() || '_provision_writer';
  fn regprocedure;
  -- md5(prosrc) of the version-28 provisioning body, read from the target catalog (upgrade and bootstrap states).
  pin_body constant text := '781dd51b5fe381141dcf01ea82dc6c00';  -- P1b′ derived from the exact Up literal (prosrc is stored verbatim)
  actual text;
BEGIN
  IF to_regrole(pw) IS NULL THEN
    RAISE EXCEPTION 'provision writer role for database % is missing', current_database();
  END IF;
  fn := to_regprocedure('app.signup_provision_organization(bytea, text, text, text, bytea, bytea, text, timestamptz)');
  IF fn IS NULL
     OR (SELECT proowner FROM pg_proc WHERE oid = fn) <> pw::regrole::oid
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = fn) IS DISTINCT FROM 'b92e32a8936f2b04b5b649a5a60613d9'  -- P1a′ re-derive on v27
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = fn)
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'INSERT')
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'UPDATE') THEN
    RAISE EXCEPTION 'version-27 precondition: the provisioning body or the provision writer''s enrollment_mode privileges differ';
  END IF;

  EXECUTE format('GRANT INSERT (enrollment_mode) ON app.organizations TO %I', pw);

  -- The provisioning body, replaced by its owner (the 00021 pattern): the Organization insert names enrollment_mode.
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', pw);
  EXECUTE format('SET LOCAL ROLE %I', pw);
  EXECUTE $r$
CREATE OR REPLACE FUNCTION app.signup_provision_organization(p_hash bytea, p_name text, p_slug text, p_label text, p_intent bytea,
                                                  p_ref bytea, p_target text, p_now timestamptz)
  RETURNS TABLE (outcome text, organization_id uuid, slug text, generation integer, target_origin text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  u uuid := app.ctx_user();
  st text;
  ss app.signup_sessions%ROWTYPE;
  oid_new uuid;
  cn text;
BEGIN
  IF u IS NULL OR app.ctx_org() IS NOT NULL OR app.ctx_group() IS NOT NULL OR app.ctx_login_binding() IS NOT NULL THEN
    RAISE EXCEPTION 'signup context refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'signup_context';
  END IF;
  IF p_hash IS NULL OR p_intent IS NULL OR p_ref IS NULL OR p_now IS NULL OR p_target IS NULL THEN
    RETURN QUERY SELECT 'signup_invalid'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (1) the creator, under a lock consistent with DisableUser (FOR UPDATE there, FOR SHARE here).
  PERFORM 1 FROM app.users us WHERE us.id = u FOR SHARE;
  SELECT us.status INTO st FROM app.users us WHERE us.id = u;
  IF st IS DISTINCT FROM 'active' THEN
    RETURN QUERY SELECT 'user_disabled'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (2) the caller's own live signup row, locked.
  SELECT s.* INTO ss FROM app.signup_sessions s
  WHERE s.credential_hash = p_hash AND s.user_id = u AND s.revoked_at IS NULL AND s.expires_at > p_now FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'signup_invalid'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (3) an already provisioned row: the same intent re-mints generation g+1 (every secret of g stops matching) and
  -- returns the stored target origin (the label of this call is discarded); a changed payload is intent_used.
  IF ss.provisioned_at IS NOT NULL THEN
    IF ss.intent_hash = p_intent THEN
      UPDATE app.signup_sessions s SET ref_hash = p_ref, continuation_expires_at = p_now + interval '120 seconds',
        ref_consumed_at = NULL, challenge_hash = NULL, nonce_hash = NULL, nonce_consumed_at = NULL, proof_hash = NULL,
        proof_consumed_at = NULL, completed_at = NULL, continuation_generation = s.continuation_generation + 1
      WHERE s.id = ss.id;
      RETURN QUERY SELECT 'already_created'::text, ss.organization_id, p_slug, ss.continuation_generation + 1, ss.target_origin;
      RETURN;
    END IF;
    RETURN QUERY SELECT 'intent_used'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (4) grammar and reserved labels are the 00011/00021 CHECKs; (5) the Organization with its platform label and open
  -- enrollment (00028; the readiness defaults are created_after_ledger, so open is admitted; override false); each
  -- unique index decides one winner, a loser retains no write.
  oid_new := gen_random_uuid();
  BEGIN
    INSERT INTO app.organizations (id, name, slug, platform_label, enrollment_mode)
    VALUES (oid_new, p_name, p_slug, p_label, 'open');
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS cn = CONSTRAINT_NAME;
    IF cn = 'organizations_platform_label_key' THEN
      RETURN QUERY SELECT 'label_taken'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    ELSE
      RETURN QUERY SELECT 'slug_taken'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    END IF;
    RETURN;
  END;
  -- (6) the creator's org_owner binding.
  INSERT INTO app.role_bindings (id, organization_id, subject_user_id, scope_type, scope_id, group_id, role, source)
  VALUES (gen_random_uuid(), oid_new, u, 'organization', oid_new, NULL, 'org_owner', 'membership');
  -- (7) the intent, result, target and generation 1 with its initial reference.
  UPDATE app.signup_sessions s SET intent_hash = p_intent, organization_id = oid_new, provisioned_at = p_now,
    target_origin = p_target, continuation_generation = 1, continuation_expires_at = p_now + interval '120 seconds',
    ref_hash = p_ref
  WHERE s.id = ss.id;
  RETURN QUERY SELECT 'created'::text, oid_new, p_slug, 1, p_target;
END $$
$r$;
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', pw);

  -- Postconditions: the version-28 state.
  IF NOT has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'INSERT')
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'UPDATE')
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'SELECT')
     OR has_schema_privilege(pw, 'app', 'CREATE')
     OR (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d
          JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
         WHERE d.adrelid = 'app.organizations'::regclass AND a.attname = 'enrollment_mode') IS DISTINCT FROM '''invite_only''::text'
     OR (SELECT proowner FROM pg_proc WHERE oid = fn) <> pw::regrole::oid
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = fn)
     OR position('platform_label, enrollment_mode)' IN (SELECT prosrc FROM pg_proc WHERE oid = fn)) = 0 THEN
    RAISE EXCEPTION 'version-28 postcondition: the enrollment_mode grant, default or provisioning body differs';
  END IF;
  actual := (SELECT md5(prosrc) FROM pg_proc WHERE oid = fn);
  IF actual IS DISTINCT FROM pin_body THEN
    RAISE EXCEPTION 'version-28 postcondition: the provisioning body is not the reviewed open form';
  END IF;
END
$do$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  pw text := current_database() || '_provision_writer';
  fn regprocedure := 'app.signup_provision_organization(bytea, text, text, text, bytea, bytea, text, timestamptz)'::regprocedure;
  -- md5(prosrc) of the version-28 provisioning body, read from the target catalog (upgrade and bootstrap states).
  pin_body constant text := '781dd51b5fe381141dcf01ea82dc6c00';  -- P1b′ derived from the exact Up literal (prosrc is stored verbatim)
  actual text := (SELECT md5(prosrc) FROM pg_proc WHERE oid = fn);
BEGIN
  IF actual IS DISTINCT FROM pin_body THEN
    RAISE EXCEPTION 'version-28 precondition: the provisioning body is not the reviewed open form';
  END IF;
  IF (SELECT proowner FROM pg_proc WHERE oid = fn) <> pw::regrole::oid
     OR NOT has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'INSERT') THEN
    RAISE EXCEPTION 'version-28 precondition: the provisioning owner or the enrollment_mode grant differs';
  END IF;

  -- The 00021 body, restored by its owner.
  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', pw);
  EXECUTE format('SET LOCAL ROLE %I', pw);
  EXECUTE $r$
CREATE OR REPLACE FUNCTION app.signup_provision_organization(p_hash bytea, p_name text, p_slug text, p_label text, p_intent bytea,
                                                  p_ref bytea, p_target text, p_now timestamptz)
  RETURNS TABLE (outcome text, organization_id uuid, slug text, generation integer, target_origin text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  u uuid := app.ctx_user();
  st text;
  ss app.signup_sessions%ROWTYPE;
  oid_new uuid;
  cn text;
BEGIN
  IF u IS NULL OR app.ctx_org() IS NOT NULL OR app.ctx_group() IS NOT NULL OR app.ctx_login_binding() IS NOT NULL THEN
    RAISE EXCEPTION 'signup context refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'signup_context';
  END IF;
  IF p_hash IS NULL OR p_intent IS NULL OR p_ref IS NULL OR p_now IS NULL OR p_target IS NULL THEN
    RETURN QUERY SELECT 'signup_invalid'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (1) the creator, under a lock consistent with DisableUser (FOR UPDATE there, FOR SHARE here).
  PERFORM 1 FROM app.users us WHERE us.id = u FOR SHARE;
  SELECT us.status INTO st FROM app.users us WHERE us.id = u;
  IF st IS DISTINCT FROM 'active' THEN
    RETURN QUERY SELECT 'user_disabled'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (2) the caller's own live signup row, locked.
  SELECT s.* INTO ss FROM app.signup_sessions s
  WHERE s.credential_hash = p_hash AND s.user_id = u AND s.revoked_at IS NULL AND s.expires_at > p_now FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'signup_invalid'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (3) an already provisioned row: the same intent re-mints generation g+1 (every secret of g stops matching) and
  -- returns the stored target origin (the label of this call is discarded); a changed payload is intent_used.
  IF ss.provisioned_at IS NOT NULL THEN
    IF ss.intent_hash = p_intent THEN
      UPDATE app.signup_sessions s SET ref_hash = p_ref, continuation_expires_at = p_now + interval '120 seconds',
        ref_consumed_at = NULL, challenge_hash = NULL, nonce_hash = NULL, nonce_consumed_at = NULL, proof_hash = NULL,
        proof_consumed_at = NULL, completed_at = NULL, continuation_generation = s.continuation_generation + 1
      WHERE s.id = ss.id;
      RETURN QUERY SELECT 'already_created'::text, ss.organization_id, p_slug, ss.continuation_generation + 1, ss.target_origin;
      RETURN;
    END IF;
    RETURN QUERY SELECT 'intent_used'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    RETURN;
  END IF;
  -- (4) grammar and reserved labels are the 00011/00021 CHECKs; (5) the Organization with its platform label (defaults:
  -- invite_only, created_after_ledger, override false); each unique index decides one winner, a loser retains no write.
  oid_new := gen_random_uuid();
  BEGIN
    INSERT INTO app.organizations (id, name, slug, platform_label) VALUES (oid_new, p_name, p_slug, p_label);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS cn = CONSTRAINT_NAME;
    IF cn = 'organizations_platform_label_key' THEN
      RETURN QUERY SELECT 'label_taken'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    ELSE
      RETURN QUERY SELECT 'slug_taken'::text, NULL::uuid, NULL::text, NULL::integer, NULL::text;
    END IF;
    RETURN;
  END;
  -- (6) the creator's org_owner binding.
  INSERT INTO app.role_bindings (id, organization_id, subject_user_id, scope_type, scope_id, group_id, role, source)
  VALUES (gen_random_uuid(), oid_new, u, 'organization', oid_new, NULL, 'org_owner', 'membership');
  -- (7) the intent, result, target and generation 1 with its initial reference.
  UPDATE app.signup_sessions s SET intent_hash = p_intent, organization_id = oid_new, provisioned_at = p_now,
    target_origin = p_target, continuation_generation = 1, continuation_expires_at = p_now + interval '120 seconds',
    ref_hash = p_ref
  WHERE s.id = ss.id;
  RETURN QUERY SELECT 'created'::text, oid_new, p_slug, 1, p_target;
END $$
$r$;
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', pw);
  EXECUTE format('REVOKE INSERT (enrollment_mode) ON app.organizations FROM %I', pw);

  -- Postconditions: the exact version-27 state.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = fn) IS DISTINCT FROM 'b92e32a8936f2b04b5b649a5a60613d9'  -- P1a′ re-derive on v27
     OR (SELECT proowner FROM pg_proc WHERE oid = fn) <> pw::regrole::oid
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = fn)
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'INSERT')
     OR has_column_privilege(pw, 'app.organizations', 'enrollment_mode', 'UPDATE')
     OR has_schema_privilege(pw, 'app', 'CREATE') THEN
    RAISE EXCEPTION 'version-27 postcondition: Down did not restore the version-27 provisioning state';
  END IF;
END
$do$;
-- +goose StatementEnd
