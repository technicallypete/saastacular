-- Group Business Profile replacement (OS005 Plan; docs/foundation/DATABASE-ISOLATION.md, AUDIT.md, AUTHORIZATION.md):
-- one reviewed post-onboarding action replaces an onboarded Group's Business Profile in place. The association row keeps
-- its id, organization_id, group_id and created_at; only business_profile_id changes, so an onboarded Group has exactly
-- one association at every instant.
--
-- Scope (forward only; 00001-00028 are unchanged):
--   - app.group_business_profiles_keys_immutable(): id, organization_id and group_id stay immutable for every role;
--     business_profile_id may change. Same constraint name and SQLSTATE.
--   - GRANT UPDATE (business_profile_id) ON app.group_business_profiles to the runtime role only. No DELETE.
--   - group_business_profiles_update (FOR UPDATE, runtime + owner): USING the 00017 insert shape without the profile
--     test (Organization, resolved role, selected-Group restriction, target-Group owner/admin or Organization
--     owner/admin with the override); WITH CHECK repeats it and adds app.rls_profile_eligible(business_profile_id) on the
--     non-override branch. The eligibility reader is STABLE (statement snapshot), so it sees the pre-update association:
--     the target Group alone never qualifies a candidate.
--   - audit.capture_group_business_profiles(): the INSERT (linked) and DELETE (unlinked) branches are unchanged; an UPDATE
--     writes business_profile.unlinked for the old profile, then business_profile.linked for the new one (same six
--     columns, plain rows, operation NULL). New trigger audit_capture_update AFTER UPDATE OF business_profile_id, only when
--     the value changes. No new action or resource type.
--   - audit.events_operation_valid gains group.business_profile.replace_existing and group.business_profile.replace_new
--     (88 -> 90, appended after membership.roster), written only by the core facade on access.denied and
--     access.override_used rows.
--   - audit.events_attribute (the 00025 body) is patched in place in its access.override_used branch only: resource
--     group admits both new operations (Group present, resource_id = group_id kept); resource business_profile admits
--     replace_existing beside complete_existing (Group present kept). Every other byte, the ovr statement and the
--     access.denied branch are unchanged.
-- Pins: Up refuses unless every touched object is in its exact version-28 state and verifies the version-29 state at the
-- end; Down requires the version-29 state and restores the version-28 state exactly (bodies by md5, ACL, policies,
-- triggers, operation constraint).
-- Down guard (inspected with FORCE lifted for the owner read only, inside this transaction): refuses while audit.events
-- holds a row naming either new operation, or a business_profile.unlinked row for a Group that still has an association
-- (before this version the runtime could not unlink, so for a still-attached Group that row is the trace of a
-- replacement). History is never discarded.

-- +goose Up
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  rt text := current_database() || '_runtime';
  pr text := current_database() || '_policy_reader';
  O text := '(SELECT app.ctx_org())';
  G text := '(SELECT app.ctx_group())';
  R text := '(SELECT app.rls_org_role())';
  MGR text := '(SELECT app.rls_org_role()) IN (''org_owner'', ''org_admin'')';
  OVR text := 'COALESCE((SELECT o.group_management_override FROM app.organizations o WHERE o.id = (SELECT app.ctx_org())), false)';
  GMGR text := 'app.rls_group_role(group_id) IN (''group_owner'', ''group_admin'')';
  -- events_attribute override allowlist patches (old, new), each applied exactly once.
  a1_old text := $a$'invitation.issue', 'invitation.revoke')
            WHEN 'business_profile' THEN$a$;
  a1_new text := $a$'invitation.issue', 'invitation.revoke', 'group.business_profile.replace_existing',
                                    'group.business_profile.replace_new')
            WHEN 'business_profile' THEN$a$;
  a2_old text := $a$OR (NEW.operation = 'group.onboarding.complete_existing' AND NEW.group_id IS NOT NULL)$a$;
  a2_new text := $a$OR (NEW.operation IN ('group.onboarding.complete_existing', 'group.business_profile.replace_existing')
                  AND NEW.group_id IS NOT NULL)$a$;
  -- The operation list tail (the deparsed constraint closes with further parentheses, which are preserved).
  c_old text := $c$'membership.roster'::text]))$c$;  -- P1a′ re-derive on v27
  c_new text := $c$'membership.roster'::text, 'group.business_profile.replace_existing'::text, 'group.business_profile.replace_new'::text]))$c$;
  -- Version-29 pins, read from the target catalog (upgrade and bootstrap states).
  pin_keys constant text := 'b25afcb19c9e5a396945e4f861cb92ba';  -- expected unchanged, attested in P1b′
  pin_capture constant text := '16aa9c7fbf54bbbb2259935ae3902f6f';  -- expected unchanged, attested in P1b′
  pin_attribute constant text := '06d7a9d6acac1cd4ba9b95b3b7aae409';  -- P1b′ derived: attested v27 body with a1/a2 applied
  pin_operation constant text := '66e14396e384aa4b53e675ed96a954e5';  -- P1b′ derived: attested v27 deparse with c_old -> c_new
  pin_update_policy constant text := 'ef1aa7487a15c63a4ef96c307341b94b';  -- expected unchanged, attested in P1b′
  orig text;
  def text;
  src text;
  actual text;
  sp text := current_setting('search_path');
BEGIN
  IF to_regrole(rt) IS NULL OR to_regrole(pr) IS NULL THEN
    RAISE EXCEPTION 'roles for database % are missing', current_database();
  END IF;
  -- Deparsed policy and constraint text is pinned under a fixed search_path, restored below.
  PERFORM set_config('search_path', 'pg_catalog', true);

  -- Preconditions: the exact version-28 state of every object this version touches.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.group_business_profiles_keys_immutable()'::regprocedure)
       IS DISTINCT FROM 'b8986f17857b6ad9a0216b4775a0b05b'  -- P1a′ re-derive on v27
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.capture_group_business_profiles()'::regprocedure)
       IS DISTINCT FROM '57adad683961a1e335525c75f88f6d32'  -- P1a′ re-derive on v27
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure)
       IS DISTINCT FROM '18b71bdefeedc7b473a0e721567d2d64'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.rls_profile_eligible(uuid)'::regprocedure)
       IS DISTINCT FROM 'c254c7ed0cdae2bef224fc5eb9bed98d' THEN  -- P1a′ re-derive on v27
    RAISE EXCEPTION 'version-28 precondition: a touched function body is not the reviewed version-28 body';
  END IF;
  SELECT string_agg(p.polname || ':' || p.polcmd::text || ':' || md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || '|'
           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')), ';' ORDER BY p.polname) INTO actual
    FROM pg_policy p WHERE p.polrelid = 'app.group_business_profiles'::regclass;
  IF actual IS DISTINCT FROM 'group_business_profiles_insert:a:72e50c2af0b4c815cc66ec91474b0110;group_business_profiles_policy_reader:r:e953fe0b64f0ff0ed79d1dda04b42db5;group_business_profiles_select:r:f7a350940fa1662dec4ddfde9b719361' THEN  -- P1a′ re-derive on v27
    RAISE EXCEPTION 'version-28 precondition: association policies are %', actual;
  END IF;
  SELECT string_agg(t.k || ':' || t.g || ':' || t.privs, ';' ORDER BY t.k COLLATE "C", t.g COLLATE "C") INTO actual FROM (
    SELECT c.relname::text AS k, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END AS g,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass AND a.grantee <> c.relowner GROUP BY c.relname, a.grantee
    UNION ALL
    SELECT c.relname || '.' || at.attname, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
      FROM pg_class c JOIN pg_attribute at ON at.attrelid = c.oid AND at.attnum > 0 AND NOT at.attisdropped
      CROSS JOIN LATERAL aclexplode(at.attacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass GROUP BY c.relname, at.attname, a.grantee) t;
  IF actual IS DISTINCT FROM
       'group_business_profiles:rt:SELECT;group_business_profiles.business_profile_id:pr:SELECT;'
    || 'group_business_profiles.business_profile_id:rt:INSERT;group_business_profiles.group_id:pr:SELECT;'
    || 'group_business_profiles.group_id:rt:INSERT;group_business_profiles.organization_id:pr:SELECT;'
    || 'group_business_profiles.organization_id:rt:INSERT' THEN  -- P1a′ re-derive on v27
    RAISE EXCEPTION 'version-28 precondition: association ACL is %', actual;
  END IF;
  IF (SELECT string_agg(tgname || ':' || tgtype, ';' ORDER BY tgname) FROM pg_trigger
       WHERE tgrelid = 'app.group_business_profiles'::regclass AND NOT tgisinternal)
       IS DISTINCT FROM 'audit_capture_delete:9;audit_capture_insert:5;group_business_profiles_keys_immutable:19'
     OR (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint
          WHERE conrelid = 'app.group_business_profiles'::regclass)
       IS DISTINCT FROM 'group_business_profiles_business_profile_fkey,group_business_profiles_group_fkey,'
                     || 'group_business_profiles_group_key,group_business_profiles_id_nonzero,'
                     || 'group_business_profiles_organization_fkey,group_business_profiles_pkey'
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.group_business_profiles'::regclass) THEN  -- P1a′ re-derive on v27
    RAISE EXCEPTION 'version-28 precondition: association triggers, constraints or FORCE differ';
  END IF;
  SELECT pg_get_constraintdef(c.oid) INTO STRICT def FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  IF md5(def) IS DISTINCT FROM '9f93b0cb0ff9e9e024b717764d91b287'  -- P1a′ attested on v27
     OR (length(def) - length(replace(def, '::text', ''))) / length('::text') IS DISTINCT FROM 88
     OR (length(def) - length(replace(def, c_old, ''))) / length(c_old) IS DISTINCT FROM 1
     OR position('group.business_profile.replace_' IN def) > 0 THEN
    RAISE EXCEPTION 'version-28 precondition: events_operation_valid is not the reviewed 88-operation constraint';
  END IF;

  -- (2) The key trigger: business_profile_id may change; the other three keys stay immutable.
  CREATE OR REPLACE FUNCTION app.group_business_profiles_keys_immutable() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.organization_id, NEW.group_id) IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.group_id) THEN
    RAISE EXCEPTION 'group_business_profiles key columns are immutable'
      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'group_business_profiles_keys_immutable';
  END IF;
  RETURN NEW;
END $$;

  -- (3) The runtime may change only the profile of an existing association.
  EXECUTE format('GRANT UPDATE (business_profile_id) ON app.group_business_profiles TO %I', rt);

  -- (4) The replace policy: the 00017 insert policy's authority on both sides of the update.
  EXECUTE format('CREATE POLICY group_business_profiles_update ON app.group_business_profiles FOR UPDATE TO %I, %I USING ('
    || 'organization_id = %s AND %s IS NOT NULL AND (%s IS NULL OR group_id = %s) AND ((%s AND %s) OR %s)) WITH CHECK ('
    || 'organization_id = %s AND %s IS NOT NULL AND (%s IS NULL OR group_id = %s) AND ((%s AND %s) OR ('
    || '%s AND app.rls_profile_eligible(business_profile_id))))',
    rt, ow, O, R, G, G, MGR, OVR, GMGR, O, R, G, G, MGR, OVR, GMGR);

  -- (5) The capture: an effective profile change is one unlinked (old) and one linked (new) plain row.
  CREATE OR REPLACE FUNCTION audit.capture_group_business_profiles() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.linked', 'success', NEW.organization_id, NEW.group_id, 'business_profile', NEW.business_profile_id);
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.unlinked', 'success', OLD.organization_id, OLD.group_id, 'business_profile', OLD.business_profile_id);
  ELSE
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.unlinked', 'success', OLD.organization_id, OLD.group_id, 'business_profile', OLD.business_profile_id);
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.linked', 'success', NEW.organization_id, NEW.group_id, 'business_profile', NEW.business_profile_id);
  END IF;
  RETURN NULL;
END $$;
  CREATE TRIGGER audit_capture_update AFTER UPDATE OF business_profile_id ON app.group_business_profiles FOR EACH ROW
    WHEN (OLD.business_profile_id IS DISTINCT FROM NEW.business_profile_id)
    EXECUTE FUNCTION audit.capture_group_business_profiles();

  -- (6a) The operation constraint: the version-28 list with the two replace operations appended.
  ALTER TABLE audit.events DROP CONSTRAINT events_operation_valid;
  EXECUTE 'ALTER TABLE audit.events ADD CONSTRAINT events_operation_valid ' || replace(def, c_old, c_new);

  -- (6b) events_attribute: the access.override_used allowlist only, patched in place by its owner.
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT orig, def FROM pg_proc p
   WHERE p.oid = 'audit.events_attribute()'::regprocedure;
  IF (length(orig) - length(replace(orig, a1_old, ''))) / length(a1_old) IS DISTINCT FROM 1
     OR (length(orig) - length(replace(orig, a2_old, ''))) / length(a2_old) IS DISTINCT FROM 1
     OR position('group.business_profile.replace_' IN orig) > 0
     OR (length(def) - length(replace(def, orig, ''))) / length(orig) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-28 precondition: events_attribute anchors are not exactly once';
  END IF;
  src := replace(replace(orig, a1_old, a1_new), a2_old, a2_new);
  EXECUTE replace(def, orig, src);

  -- (7) Postconditions: the exact version-29 state.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.rls_profile_eligible(uuid)'::regprocedure)
       IS DISTINCT FROM 'c254c7ed0cdae2bef224fc5eb9bed98d'  -- P1a′ re-derive on v27
     OR (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'audit.events_attribute()'::regprocedure)
     OR (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'audit.capture_group_business_profiles()'::regprocedure)
     OR (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'app.group_business_profiles_keys_immutable()'::regprocedure)
     OR (SELECT (length(d) - length(replace(d, '::text', ''))) / length('::text')
           FROM (SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c
                  WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid') x) IS DISTINCT FROM 90
     OR (SELECT (length(d) - length(replace(d, c_new, ''))) / length(c_new)
           FROM (SELECT pg_get_constraintdef(c.oid) AS d FROM pg_constraint c
                  WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid') x) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-29 postcondition: a replaced body, a definer flag or the operation constraint is not the reviewed form';
  END IF;
  actual := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.group_business_profiles_keys_immutable()'::regprocedure);
  IF actual IS DISTINCT FROM pin_keys THEN
    RAISE EXCEPTION 'version-29 postcondition: keys_immutable is not the reviewed body';
  END IF;
  actual := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.capture_group_business_profiles()'::regprocedure);
  IF actual IS DISTINCT FROM pin_capture THEN
    RAISE EXCEPTION 'version-29 postcondition: the association capture is not the reviewed body';
  END IF;
  actual := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure);
  IF actual IS DISTINCT FROM pin_attribute THEN
    RAISE EXCEPTION 'version-29 postcondition: events_attribute is not the reviewed body';
  END IF;
  actual := (SELECT md5(pg_get_constraintdef(c.oid)) FROM pg_constraint c
              WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid');
  IF actual IS DISTINCT FROM pin_operation THEN
    RAISE EXCEPTION 'version-29 postcondition: events_operation_valid is not the reviewed 90-operation constraint';
  END IF;
  SELECT string_agg(p.polname || ':' || p.polcmd::text || ':' || md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || '|'
           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')), ';' ORDER BY p.polname) INTO actual
    FROM pg_policy p WHERE p.polrelid = 'app.group_business_profiles'::regclass;
  IF actual IS DISTINCT FROM 'group_business_profiles_insert:a:72e50c2af0b4c815cc66ec91474b0110;group_business_profiles_policy_reader:r:e953fe0b64f0ff0ed79d1dda04b42db5;group_business_profiles_select:r:f7a350940fa1662dec4ddfde9b719361;group_business_profiles_update:w:' || pin_update_policy THEN  -- P1a′ re-derive on v27 (insert/policy_reader/select)
    RAISE EXCEPTION 'version-29 postcondition: association policies are %', actual;
  END IF;
  IF (SELECT string_agg(polname || ':' || polcmd::text, ';' ORDER BY polname) FROM pg_policy
       WHERE polrelid = 'app.group_business_profiles'::regclass)
       IS DISTINCT FROM 'group_business_profiles_insert:a;group_business_profiles_policy_reader:r;group_business_profiles_select:r;group_business_profiles_update:w' THEN
    RAISE EXCEPTION 'version-29 postcondition: association policy inventory differs';
  END IF;
  SELECT string_agg(t.k || ':' || t.g || ':' || t.privs, ';' ORDER BY t.k COLLATE "C", t.g COLLATE "C") INTO actual FROM (
    SELECT c.relname::text AS k, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END AS g,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass AND a.grantee <> c.relowner GROUP BY c.relname, a.grantee
    UNION ALL
    SELECT c.relname || '.' || at.attname, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
      FROM pg_class c JOIN pg_attribute at ON at.attrelid = c.oid AND at.attnum > 0 AND NOT at.attisdropped
      CROSS JOIN LATERAL aclexplode(at.attacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass GROUP BY c.relname, at.attname, a.grantee) t;
  IF actual IS DISTINCT FROM
       'group_business_profiles:rt:SELECT;group_business_profiles.business_profile_id:pr:SELECT;'
    || 'group_business_profiles.business_profile_id:rt:INSERT,UPDATE;group_business_profiles.group_id:pr:SELECT;'
    || 'group_business_profiles.group_id:rt:INSERT;group_business_profiles.organization_id:pr:SELECT;'
    || 'group_business_profiles.organization_id:rt:INSERT' THEN
    RAISE EXCEPTION 'version-29 postcondition: association ACL is %', actual;
  END IF;
  IF (SELECT string_agg(tgname || ':' || tgtype, ';' ORDER BY tgname) FROM pg_trigger
       WHERE tgrelid = 'app.group_business_profiles'::regclass AND NOT tgisinternal)
       IS DISTINCT FROM 'audit_capture_delete:9;audit_capture_insert:5;audit_capture_update:17;group_business_profiles_keys_immutable:19'
     OR (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint
          WHERE conrelid = 'app.group_business_profiles'::regclass)
       IS DISTINCT FROM 'group_business_profiles_business_profile_fkey,group_business_profiles_group_fkey,'
                     || 'group_business_profiles_group_key,group_business_profiles_id_nonzero,'
                     || 'group_business_profiles_organization_fkey,group_business_profiles_pkey'
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.group_business_profiles'::regclass)
     OR has_table_privilege(rt, 'app.group_business_profiles', 'DELETE')
     OR has_column_privilege(rt, 'app.group_business_profiles', 'group_id', 'UPDATE')
     OR has_column_privilege(rt, 'app.group_business_profiles', 'organization_id', 'UPDATE')
     OR has_column_privilege(rt, 'app.group_business_profiles', 'id', 'UPDATE') THEN
    RAISE EXCEPTION 'version-29 postcondition: association triggers, constraints or runtime writes differ';
  END IF;
  PERFORM set_config('search_path', sp, true);
END
$do$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  rt text := current_database() || '_runtime';
  pr text := current_database() || '_policy_reader';
  a1_old text := $a$'invitation.issue', 'invitation.revoke')
            WHEN 'business_profile' THEN$a$;
  a1_new text := $a$'invitation.issue', 'invitation.revoke', 'group.business_profile.replace_existing',
                                    'group.business_profile.replace_new')
            WHEN 'business_profile' THEN$a$;
  a2_old text := $a$OR (NEW.operation = 'group.onboarding.complete_existing' AND NEW.group_id IS NOT NULL)$a$;
  a2_new text := $a$OR (NEW.operation IN ('group.onboarding.complete_existing', 'group.business_profile.replace_existing')
                  AND NEW.group_id IS NOT NULL)$a$;
  c_old text := $c$'membership.roster'::text]))$c$;  -- P1a′ re-derive on v27
  c_new text := $c$'membership.roster'::text, 'group.business_profile.replace_existing'::text, 'group.business_profile.replace_new'::text]))$c$;
  -- Version-29 pins, read from the target catalog (upgrade and bootstrap states).
  pin_keys constant text := 'b25afcb19c9e5a396945e4f861cb92ba';  -- expected unchanged, attested in P1b′
  pin_capture constant text := '16aa9c7fbf54bbbb2259935ae3902f6f';  -- expected unchanged, attested in P1b′
  pin_attribute constant text := '06d7a9d6acac1cd4ba9b95b3b7aae409';  -- P1b′ derived: attested v27 body with a1/a2 applied
  pin_operation constant text := '66e14396e384aa4b53e675ed96a954e5';  -- P1b′ derived: attested v27 deparse with c_old -> c_new
  pin_update_policy constant text := 'ef1aa7487a15c63a4ef96c307341b94b';  -- expected unchanged, attested in P1b′
  orig text;
  def text;
  src text;
  actual text;
  sp text := current_setting('search_path');
BEGIN
  IF to_regrole(rt) IS NULL OR to_regrole(pr) IS NULL THEN
    RAISE EXCEPTION 'roles for database % are missing', current_database();
  END IF;
  PERFORM set_config('search_path', 'pg_catalog', true);
  SELECT md5(prosrc) INTO actual FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure;
  IF actual IS DISTINCT FROM pin_attribute THEN
    RAISE EXCEPTION 'version-29 precondition: events_attribute is not the reviewed version-29 body';
  END IF;
  SELECT md5(prosrc) INTO actual FROM pg_proc WHERE oid = 'audit.capture_group_business_profiles()'::regprocedure;
  IF actual IS DISTINCT FROM pin_capture THEN
    RAISE EXCEPTION 'version-29 precondition: the association capture is not the reviewed version-29 body';
  END IF;
  SELECT md5(prosrc) INTO actual FROM pg_proc WHERE oid = 'app.group_business_profiles_keys_immutable()'::regprocedure;
  IF actual IS DISTINCT FROM pin_keys THEN
    RAISE EXCEPTION 'version-29 precondition: keys_immutable is not the reviewed version-29 body';
  END IF;
  SELECT md5(pg_get_constraintdef(c.oid)) INTO actual FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  IF actual IS DISTINCT FROM pin_operation THEN
    RAISE EXCEPTION 'version-29 precondition: events_operation_valid is not the reviewed 90-operation constraint';
  END IF;
  -- The version-29 association policies (the Up postcondition query and value), each policy's roles and permissiveness,
  -- and the association ACL (the Up postcondition query and value), all read before any mutation below (the FORCE lift,
  -- the DROP POLICY and the REVOKE), so a drifted policy predicate, policy role or grant refuses with nothing changed.
  SELECT string_agg(p.polname || ':' || p.polcmd::text || ':' || md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || '|'
           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')), ';' ORDER BY p.polname) INTO actual
    FROM pg_policy p WHERE p.polrelid = 'app.group_business_profiles'::regclass;
  IF actual IS DISTINCT FROM 'group_business_profiles_insert:a:72e50c2af0b4c815cc66ec91474b0110;group_business_profiles_policy_reader:r:e953fe0b64f0ff0ed79d1dda04b42db5;group_business_profiles_select:r:f7a350940fa1662dec4ddfde9b719361;group_business_profiles_update:w:' || pin_update_policy THEN  -- P1a′ re-derive on v27 (insert/policy_reader/select)
    RAISE EXCEPTION 'version-29 precondition: association policies are %', actual;
  END IF;
  SELECT string_agg(q.k, ';' ORDER BY q.k COLLATE "C") INTO actual FROM (
    SELECT p.polname || ':' || CASE WHEN p.polpermissive THEN 'permissive' ELSE 'restrictive' END || ':'
             || string_agg(u.g, ',' ORDER BY u.g COLLATE "C") AS k
      FROM pg_policy p CROSS JOIN LATERAL (
             SELECT CASE ro.r WHEN 0 THEN 'public' ELSE CASE ro.r::regrole::text
                      WHEN rt THEN 'rt' WHEN pr THEN 'pr' WHEN ow THEN 'ow' ELSE ro.r::regrole::text END END AS g
               FROM unnest(p.polroles) AS ro(r)) u
     WHERE p.polrelid = 'app.group_business_profiles'::regclass GROUP BY p.oid, p.polname, p.polpermissive) q;
  IF actual IS DISTINCT FROM
       'group_business_profiles_insert:permissive:ow,rt;group_business_profiles_policy_reader:permissive:pr;'
    || 'group_business_profiles_select:permissive:ow,rt;group_business_profiles_update:permissive:ow,rt' THEN
    RAISE EXCEPTION 'version-29 precondition: association policy roles are %', actual;
  END IF;
  SELECT string_agg(t.k || ':' || t.g || ':' || t.privs, ';' ORDER BY t.k COLLATE "C", t.g COLLATE "C") INTO actual FROM (
    SELECT c.relname::text AS k, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END AS g,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type) AS privs
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass AND a.grantee <> c.relowner GROUP BY c.relname, a.grantee
    UNION ALL
    SELECT c.relname || '.' || at.attname, CASE a.grantee WHEN 0 THEN 'public' ELSE CASE a.grantee::regrole::text
             WHEN rt THEN 'rt' WHEN pr THEN 'pr' ELSE a.grantee::regrole::text END END,
           string_agg(a.privilege_type, ',' ORDER BY a.privilege_type)
      FROM pg_class c JOIN pg_attribute at ON at.attrelid = c.oid AND at.attnum > 0 AND NOT at.attisdropped
      CROSS JOIN LATERAL aclexplode(at.attacl) a
     WHERE c.oid = 'app.group_business_profiles'::regclass GROUP BY c.relname, at.attname, a.grantee) t;
  IF actual IS DISTINCT FROM
       'group_business_profiles:rt:SELECT;group_business_profiles.business_profile_id:pr:SELECT;'
    || 'group_business_profiles.business_profile_id:rt:INSERT,UPDATE;group_business_profiles.group_id:pr:SELECT;'
    || 'group_business_profiles.group_id:rt:INSERT;group_business_profiles.organization_id:pr:SELECT;'
    || 'group_business_profiles.organization_id:rt:INSERT' THEN
    RAISE EXCEPTION 'version-29 precondition: association ACL is %', actual;
  END IF;

  -- History is never discarded: refuse while a durable trace of this version exists (any tenant). FORCE is lifted only
  -- inside this transaction for the owner's read; a refusal rolls the lift back with everything else.
  ALTER TABLE audit.events NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE app.group_business_profiles NO FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM audit.events
              WHERE operation IN ('group.business_profile.replace_existing', 'group.business_profile.replace_new')) THEN
    RAISE EXCEPTION 'refusing to roll back 00029: audit.events holds Business Profile replace history (history is never discarded)';
  END IF;
  IF EXISTS (SELECT 1 FROM audit.events e JOIN app.group_business_profiles a
               ON a.organization_id = e.organization_id AND a.group_id = e.group_id
              WHERE e.action = 'business_profile.unlinked') THEN
    RAISE EXCEPTION 'refusing to roll back 00029: a still-attached Group has a replaced Business Profile association';
  END IF;
  ALTER TABLE app.group_business_profiles FORCE ROW LEVEL SECURITY;
  ALTER TABLE audit.events FORCE ROW LEVEL SECURITY;

  -- events_attribute: the version-28 body, restored in place.
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT orig, def FROM pg_proc p
   WHERE p.oid = 'audit.events_attribute()'::regprocedure;
  IF (length(orig) - length(replace(orig, a1_new, ''))) / length(a1_new) IS DISTINCT FROM 1
     OR (length(orig) - length(replace(orig, a2_new, ''))) / length(a2_new) IS DISTINCT FROM 1
     OR (length(def) - length(replace(def, orig, ''))) / length(orig) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-29 precondition: events_attribute patches are not exactly once';
  END IF;
  src := replace(replace(orig, a2_new, a2_old), a1_new, a1_old);
  EXECUTE replace(def, orig, src);

  -- The version-28 operation constraint.
  SELECT pg_get_constraintdef(c.oid) INTO STRICT def FROM pg_constraint c
   WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid';
  IF (length(def) - length(replace(def, c_new, ''))) / length(c_new) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'version-29 precondition: the events_operation_valid tail is not exactly once';
  END IF;
  ALTER TABLE audit.events DROP CONSTRAINT events_operation_valid;
  EXECUTE 'ALTER TABLE audit.events ADD CONSTRAINT events_operation_valid ' || replace(def, c_new, c_old);

  DROP TRIGGER audit_capture_update ON app.group_business_profiles;
  CREATE OR REPLACE FUNCTION audit.capture_group_business_profiles() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.linked', 'success', NEW.organization_id, NEW.group_id, 'business_profile', NEW.business_profile_id);
  ELSE
    INSERT INTO audit.events (action, outcome, organization_id, group_id, resource_type, resource_id)
    VALUES ('business_profile.unlinked', 'success', OLD.organization_id, OLD.group_id, 'business_profile', OLD.business_profile_id);
  END IF;
  RETURN NULL;
END $$;
  DROP POLICY group_business_profiles_update ON app.group_business_profiles;
  EXECUTE format('REVOKE UPDATE (business_profile_id) ON app.group_business_profiles FROM %I', rt);
  CREATE OR REPLACE FUNCTION app.group_business_profiles_keys_immutable() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.organization_id, NEW.group_id, NEW.business_profile_id)
     IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.group_id, OLD.business_profile_id) THEN
    RAISE EXCEPTION 'group_business_profiles key columns are immutable'
      USING ERRCODE = 'integrity_constraint_violation', CONSTRAINT = 'group_business_profiles_keys_immutable';
  END IF;
  RETURN NEW;
END $$;

  -- Postconditions: the exact version-28 state.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.group_business_profiles_keys_immutable()'::regprocedure)
       IS DISTINCT FROM 'b8986f17857b6ad9a0216b4775a0b05b'  -- P1a′ re-derive on v27
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.capture_group_business_profiles()'::regprocedure)
       IS DISTINCT FROM '57adad683961a1e335525c75f88f6d32'  -- P1a′ re-derive on v27
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure)
       IS DISTINCT FROM '18b71bdefeedc7b473a0e721567d2d64'
     OR (SELECT md5(pg_get_constraintdef(c.oid)) FROM pg_constraint c
          WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_operation_valid') IS DISTINCT FROM '9f93b0cb0ff9e9e024b717764d91b287'  -- P1a′ attested on v27
     OR (SELECT string_agg(p.polname || ':' || p.polcmd::text || ':' || md5(coalesce(pg_get_expr(p.polqual, p.polrelid), '-') || '|'
           || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')), ';' ORDER BY p.polname)
          FROM pg_policy p WHERE p.polrelid = 'app.group_business_profiles'::regclass) IS DISTINCT FROM 'group_business_profiles_insert:a:72e50c2af0b4c815cc66ec91474b0110;group_business_profiles_policy_reader:r:e953fe0b64f0ff0ed79d1dda04b42db5;group_business_profiles_select:r:f7a350940fa1662dec4ddfde9b719361'  -- P1a′ re-derive on v27
     OR has_column_privilege(rt, 'app.group_business_profiles', 'business_profile_id', 'UPDATE')
     OR (SELECT string_agg(tgname || ':' || tgtype, ';' ORDER BY tgname) FROM pg_trigger
          WHERE tgrelid = 'app.group_business_profiles'::regclass AND NOT tgisinternal)
       IS DISTINCT FROM 'audit_capture_delete:9;audit_capture_insert:5;group_business_profiles_keys_immutable:19'  -- P1a′ re-derive on v27
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'app.group_business_profiles'::regclass)
     OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'audit.events'::regclass) THEN
    RAISE EXCEPTION 'version-28 postcondition: Down did not restore the version-28 state';
  END IF;
  PERFORM set_config('search_path', sp, true);
END
$do$;
-- +goose StatementEnd
