-- Organization address shortcut (OS008 Plan r3 §3, S1-S8, S11, S12; port of Beginify G123; docs/foundation/DATABASE-ISOLATION.md,
-- AUDIT.md, AUTHORIZATION.md).
--
-- Additive, one goose transaction:
--   - Precondition: the owner and the six roles, version 24, 97 relations in schema app, no 00025 object, the 00011 slug
--     guard and the version-24 attribution body (owner, definer flag and md5(prosrc)), the reason constraint at 85 values
--     and the other catalog constraints at 54 actions / 87 operations / 14 resource types, the 00021 provisioning insert
--     policy, the app.organizations table ACL, FORCE on app.organizations and audit.events, and the helper inventories
--     (policy reader 12, claim writer 7, auth reader 10, provision writer 3).
--   - app.organizations.friendly_address boolean NOT NULL DEFAULT false (S1): whether the Organization's short name (its
--     existing slug) under the platform domain redirects to its generated host. No backfill; relations stay 97.
--   - Grants: the runtime may UPDATE (friendly_address); the auth reader may SELECT (friendly_address). The table ACL is
--     unchanged. The write runs under the existing organizations_update slug policies (owner or admin).
--   - The owner-owned SECURITY INVOKER slug guard is replaced so an org_admin context may change exactly slug and
--     friendly_address (the whole row minus those two keys is compared); same owner, language, search_path and text.
--   - I1: organizations_provision_insert also requires platform_label in the generated-label shape G
--     ('^[a-z]+-[a-z]+-[0-9]{4}$'), so no newly provisioned label can equal another Organization's short name in G.
--   - The auth-reader reader app.friendly_address_target(p_slug) (STABLE SECURITY DEFINER, EXECUTE for the runtime only):
--     nothing for NULL or a name in G (I2); otherwise the label of the Organization whose slug is exactly the name, with
--     the flag on and a label, unless any Organization holds the name as its platform_label (labels issued before I1 are
--     checked exactly). It names no Organization. Auth-reader inventory 10 -> 11.
--   - Audit (S7), trigger-only: the owner-owned SECURITY INVOKER capture audit.capture_organization_friendly_address()
--     appends one organization.policy_changed / success row per effective change with reason friendly_address_enabled or
--     friendly_address_disabled, under the runtime's own column INSERT and the events_insert policy (the local capture
--     convention; no definer in schema audit). Reasons 85 -> 87; actions, operations and resource types unchanged; the
--     reason constraint is redeclared in full and events_attribute admits the two reasons for policy_changed.
--   - Postconditions.
--
-- Locks: ACCESS EXCLUSIVE on app.organizations (the column, the trigger and the policy), catalog-only body replacement and
-- one validating scan of audit.events for the swapped reason constraint. Migrate, then deploy: version-24 code never
-- names the column; version-25 code against version 24 fails closed on its first friendly-address statement.
--
-- Down (development and test only; the runner refuses down/reapply with APP_ENV=production) refuses while audit.events
-- holds a row with either new reason (inspected with FORCE lifted inside the transaction; a refusal rolls the lift back),
-- then restores the 00021 policy, the 00011 slug guard, the version-24 attribution body and reason constraint, and drops
-- the reader, the capture, the grants and the column.

-- +goose Up
-- +goose StatementBegin
DO $$
DECLARE
  db text := current_database();
  ow regrole;
  rt regrole;
  pr regrole;
  ar regrole;
  cw regrole;
  pw regrole;
  r record;
  n bigint;
  actual text;
  sp text;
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

  -- Version 24: the migration history ends at 24 and no 00025 object exists.
  IF (SELECT max(version_id) FROM app.goose_db_version) IS DISTINCT FROM 24 THEN
    RAISE EXCEPTION 'version-24 precondition: the current version is %', (SELECT max(version_id) FROM app.goose_db_version);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app.organizations'::regclass AND attname = 'friendly_address'
               AND NOT attisdropped)
     OR to_regprocedure('app.friendly_address_target(text)') IS NOT NULL
     OR to_regprocedure('audit.capture_organization_friendly_address()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_capture_friendly_address') THEN
    RAISE EXCEPTION 'version-24 precondition: friendly address objects already exist';
  END IF;
  SELECT count(*) INTO n FROM pg_class c
  WHERE c.relnamespace = 'app'::regnamespace AND c.oid <> 'app.goose_db_version'::regclass
    AND c.oid IS DISTINCT FROM pg_get_serial_sequence('app.goose_db_version', 'id')::regclass
    AND c.oid NOT IN (SELECT i.indexrelid FROM pg_index i WHERE i.indrelid = 'app.goose_db_version'::regclass);
  IF n <> 97 THEN
    RAISE EXCEPTION 'version-24 precondition: schema app holds % relations, expected 97', n;
  END IF;
  -- The four catalog constraints name exactly the version-24 values (one '::text' per value) and no friendly address
  -- reason.
  n := 0;
  FOR r IN SELECT c.conname::text AS conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
           WHERE c.conrelid = 'audit.events'::regclass
             AND c.conname IN ('events_action_valid', 'events_reason_valid', 'events_operation_valid', 'events_resource_type_valid') LOOP
    n := n + 1;
    IF (length(r.def) - length(replace(r.def, '::text', ''))) / length('::text') IS DISTINCT FROM
         (CASE r.conname WHEN 'events_action_valid' THEN 54 WHEN 'events_reason_valid' THEN 85 WHEN 'events_operation_valid' THEN 87 ELSE 14 END)
       OR position('''friendly_address_' IN r.def) > 0 THEN
      RAISE EXCEPTION 'version-24 precondition: the catalog constraint % differs', r.conname;
    END IF;
  END LOOP;
  IF n <> 4 THEN
    RAISE EXCEPTION 'version-24 precondition: % of the four catalog constraints exist', n;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 10 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION 'version-24 precondition: the helper inventories differ';
  END IF;
  -- The bodies this migration replaces: the 00011 slug guard and the 00024 attribution, owner-owned invokers.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.organizations_slug_guard()'::regprocedure) IS DISTINCT FROM 'da36efd5c7636bd0ea41cdc87a075285'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure) IS DISTINCT FROM '95e69e5708a6d2ce36be3ae24c9a8744'
     OR EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('app.organizations_slug_guard()'::regprocedure, 'audit.events_attribute()'::regprocedure)
                  AND (prosecdef OR proowner <> ow)) THEN
    RAISE EXCEPTION 'version-24 precondition: the slug guard or the attribution body differs';
  END IF;
  -- The 00021 provisioning insert policy, exactly. pg_get_expr qualifies names by the search_path, so the policy is
  -- deparsed under pg_catalog, pg_temp (every app name qualified, whatever the migrating role's search_path is).
  sp := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);
  SELECT p.polcmd::text || ':' || (p.polroles = ARRAY[pw::oid])::text || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')
    INTO actual FROM pg_policy p WHERE p.polrelid = 'app.organizations'::regclass AND p.polname = 'organizations_provision_insert';
  PERFORM set_config('search_path', sp, true);
  IF actual IS DISTINCT FROM 'a:true:((pg_trigger_depth() = 0) AND (app.ctx_user() IS NOT NULL) AND (app.ctx_org() IS NULL) '
                          || 'AND (slug IS NOT NULL) AND (platform_label IS NOT NULL))' THEN
    RAISE EXCEPTION 'version-24 precondition: the provisioning insert policy is %', actual;
  END IF;
  -- The table ACL 00025 leaves unchanged: the runtime's SELECT besides the owner.
  SELECT string_agg(CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ar THEN 'ar' ELSE 'other' END || ':' || a.privilege_type,
                    ',' ORDER BY a.privilege_type) INTO actual
  FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid = 'app.organizations'::regclass AND a.grantee <> c.relowner;
  IF actual IS DISTINCT FROM 'rt:SELECT' THEN
    RAISE EXCEPTION 'version-24 precondition: the app.organizations table grants are %', actual;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.organizations'::regclass, 'audit.events'::regclass)
               AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION 'version-24 precondition: FORCE on app.organizations or audit.events differs';
  END IF;
END
$$;
-- +goose StatementEnd

-- The flag (S1): off by default, never NULL.
ALTER TABLE app.organizations ADD COLUMN friendly_address boolean NOT NULL DEFAULT false;

-- The slug guard (owner-owned SECURITY INVOKER, CREATE OR REPLACE keeps identity, owner, ACL and trigger): an update made
-- in an org_admin context may change the slug and the friendly address and nothing else; the whole row minus those two
-- keys is compared, so current and future Organization fields stay owner-only.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app.organizations_slug_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (SELECT app.rls_org_role()) = 'org_admin' AND (to_jsonb(NEW) - ARRAY['slug', 'friendly_address']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['slug', 'friendly_address']) THEN
    RAISE EXCEPTION 'organization admins may change only the slug' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- The capture (owner-owned SECURITY INVOKER, the 00016 enrollment capture form; an audit fault refuses the write): one
-- organization.policy_changed per effective change of the flag, the Organization as scope and resource, the new state as
-- reason. The trigger fires only on a change, so an idempotent write records nothing.
-- +goose StatementBegin
CREATE FUNCTION audit.capture_organization_friendly_address() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.friendly_address IS DISTINCT FROM OLD.friendly_address THEN
    INSERT INTO audit.events (action, outcome, reason, organization_id, resource_type, resource_id)
    VALUES ('organization.policy_changed', 'success',
            CASE WHEN NEW.friendly_address THEN 'friendly_address_enabled' ELSE 'friendly_address_disabled' END,
            NEW.id, 'organization', NEW.id);
  END IF;
  RETURN NULL;
END $$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION audit.capture_organization_friendly_address() FROM PUBLIC;
CREATE TRIGGER audit_capture_friendly_address AFTER UPDATE OF friendly_address ON app.organizations FOR EACH ROW
  WHEN (OLD.friendly_address IS DISTINCT FROM NEW.friendly_address)
  EXECUTE FUNCTION audit.capture_organization_friendly_address();

-- I1: a newly provisioned label is in the generated-label shape G.
ALTER POLICY organizations_provision_insert ON app.organizations WITH CHECK (
  pg_trigger_depth() = 0 AND app.ctx_user() IS NOT NULL AND app.ctx_org() IS NULL AND slug IS NOT NULL AND platform_label IS NOT NULL
  AND platform_label ~ '^[a-z]+-[a-z]+-[0-9]{4}$');

-- Grants and the reader (the 00021/00022 SET LOCAL ROLE pattern with the temporary CREATE).
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  rt text := current_database() || '_runtime';
  ar text := current_database() || '_auth_reader';
BEGIN
  EXECUTE format('GRANT UPDATE (friendly_address) ON app.organizations TO %I', rt);
  EXECUTE format('GRANT SELECT (friendly_address) ON app.organizations TO %I', ar);

  EXECUTE format('GRANT CREATE ON SCHEMA app TO %I', ar);
  EXECUTE format('SET LOCAL ROLE %I', ar);
  EXECUTE $r$
CREATE FUNCTION app.friendly_address_target(p_slug text)
  RETURNS TABLE (platform_label text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- No name, or a name in the generated-label shape G (I2): never a shortcut.
  IF p_slug IS NULL OR p_slug ~ '^[a-z]+-[a-z]+-[0-9]{4}$' THEN
    RETURN;
  END IF;
  -- The label of the Organization whose short name is exactly this name, with the shortcut on, unless any Organization
  -- holds the name as its platform label (labels issued before I1 are checked exactly).
  RETURN QUERY
  SELECT o.platform_label FROM app.organizations o
  WHERE o.slug = (p_slug COLLATE "C") AND o.friendly_address AND o.platform_label IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM app.organizations h WHERE h.platform_label = (p_slug COLLATE "C"));
END $$
$r$;
  REVOKE ALL ON FUNCTION app.friendly_address_target(text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION app.friendly_address_target(text) TO %I', rt);
  EXECUTE format('SET LOCAL ROLE %I', ow);
  EXECUTE format('REVOKE CREATE ON SCHEMA app FROM %I', ar);
END
$do$;
-- +goose StatementEnd

-- The widened reason catalog: + friendly_address_enabled and friendly_address_disabled (85 -> 87). One validating scan
-- of audit.events.
ALTER TABLE audit.events DROP CONSTRAINT events_reason_valid;
ALTER TABLE audit.events
  ADD CONSTRAINT events_reason_valid CHECK (reason IS NULL OR reason IN (
                    'group_admin_profile_edit_enabled', 'group_admin_profile_edit_disabled',
                    'logout', 'logout_all', 'provider_logout', 'disabled', 'superseded',
                    'signed_in', 'session_rotated', 'transaction_expired', 'login_canceled', 'code_rejected',
                    'impersonation_refused', 'mfa_unverified', 'stale_authentication', 'identity_conflict', 'user_disabled',
                    'provider_error', 'provider_timeout', 'identity_namespace_mismatch', 'identity_unavailable',
                    'organization_not_permitted', 'group_not_selectable', 'target_not_found', 'target_kind_mismatch',
                    'target_outside_context', 'role_not_permitted', 'no_linked_path', 'edit_policy_disabled', 'not_creator',
                    'object_not_ready', 'capability_unknown', 'fact_inconsistent', 'resource_mismatch',
                    'compensated', 'compensation_failed', 'not_compensated',
                    'provider_unavailable', 'tombstone_failed', 'tombstone_unknown',
                    'verified', 'active', 'suspended', 'removed', 'ok', 'mismatch', 'nxdomain', 'transient', 'tls_error',
                    'withdrawn', 'withdraw_error', 'withdraw_unknown', 'organization_not_member', 'host_changed',
                    'updated', 'reset', 'logo_set', 'logo_removed',
                    'enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch',
                    'recipient_proof_unavailable', 'recipient_ineligible', 'session_invalid',
                    'operator_verified_absent', 'operator_backfilled', 'history_unresolved',
                    'group_management_override_enabled', 'group_management_override_disabled',
                    'friendly_address_enabled', 'friendly_address_disabled',
                    'signup_authenticated', 'tenant_created', 'signup_origin_rejected', 'signup_user_mismatch',
                    'signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid', 'signup_context_mismatch',
                    'renamed', 'visibility_changed',
                    'name_changed', 'avatar_set', 'avatar_removed',
                    'role_label_changed'));

-- The attribution and shape rules (the 00024 body with friendly_address_enabled and friendly_address_disabled added to the
-- organization.policy_changed reasons; CREATE OR REPLACE keeps identity, owner, ACL and trigger).
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION audit.events_attribute() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d integer := pg_trigger_depth();
  u uuid := app.ctx_user();
  o uuid := app.ctx_org();
  rid text := coalesce(current_setting('audit.request_id', true), '');
  tid text := coalesce(current_setting('audit.trace_id', true), '');
  trig boolean;
  lifecycle boolean;
  plain boolean;
  ovr boolean;
  ok boolean;
BEGIN
  NEW.id := gen_random_uuid();
  NEW.schema_version := 1;
  NEW.occurred_at := clock_timestamp();
  NEW.request_id := CASE WHEN rid ~ '^[A-Za-z0-9._-]{8,64}$' THEN rid END;
  NEW.trace_id := CASE WHEN tid ~ '^[0-9a-f]{32}$' THEN tid END;

  trig := NEW.action IN ('organization.created', 'organization.renamed', 'organization.policy_changed',
    'group.created', 'group.renamed', 'group.slug_changed', 'membership.granted', 'membership.role_changed',
    'membership.removed', 'business_profile.created', 'business_profile.updated', 'business_profile.linked',
    'business_profile.unlinked', 'user.created', 'user.disabled', 'user.enabled', 'session.issued', 'session.revoked',
    'session.provider_revocation_recorded', 'object.upload_started', 'object.ready', 'object.delete_started',
    'object.deleted', 'mcp.connection_established', 'mcp.context_changed', 'mcp.connection_renamed', 'organization.slug_changed',
    'domain.claimed',
    'domain.state_changed', 'domain.checked', 'organization.branding_changed',
    'invitation.issued', 'invitation.revoked', 'invitation.consumed',
    'enrollment.policy_changed', 'enrollment.readiness_changed', 'enrollment.restriction_backfilled',
    'enrollment.requested', 'enrollment.decided', 'enrollment.revoked',
    'label.created', 'label.updated', 'label.deleted', 'label.assigned', 'label.unassigned',
    'profile.updated', 'group_member_profile.updated');
  IF (d >= 2) IS DISTINCT FROM coalesce(trig, false) THEN
    RAISE EXCEPTION 'audit event source refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_source';
  END IF;

  -- Actor: never supplied. Lifecycle actions are system only inside the lifecycle producer (the target's IDENTITY
  -- shape); otherwise the context user, or unknown without one.
  lifecycle := NEW.action IN ('user.disabled', 'user.enabled')
    OR (NEW.action IN ('session.revoked', 'revocation.unaudited') AND NEW.reason IS NOT DISTINCT FROM 'disabled');
  IF lifecycle AND u IS NOT NULL AND u = NEW.subject_user_id THEN
    NEW.actor_kind := 'system'; NEW.actor_user_id := NULL;
  ELSIF u IS NOT NULL THEN
    NEW.actor_kind := 'user'; NEW.actor_user_id := u;
  ELSE
    NEW.actor_kind := 'unknown'; NEW.actor_user_id := NULL;
  END IF;

  -- A direct append names an Organization only when it is the established context (the context Organization, with a
  -- current Organization role now), and a Group only when that Group belongs to the Organization and is visible to the
  -- appender under row-level security. With a Group, the groups_select policy itself requires the context
  -- Organization and a non-NULL app.rls_org_role(), so the separate reader call is made only without a Group.
  IF d = 1 THEN
    IF NEW.organization_id IS NOT NULL AND (o IS NULL OR NEW.organization_id <> o) THEN
      RAISE EXCEPTION 'audit event scope refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_scope';
    END IF;
    IF NEW.group_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM app.groups g WHERE g.id = NEW.group_id AND g.organization_id = NEW.organization_id) THEN
        RAISE EXCEPTION 'audit event group refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_group';
      END IF;
    ELSIF NEW.organization_id IS NOT NULL AND app.rls_org_role() IS NULL THEN
      RAISE EXCEPTION 'audit event scope refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_scope';
    END IF;
  END IF;

  -- The access.override_used authority (G060: the appender's current Organization role and the Organization's Group-
  -- management override) is read only for that action, in its own statement. Inside the CASE below, a generic plan
  -- (always used for a PL/pgSQL simple expression) checks the table and function privileges of every branch, taken or
  -- not, and the provision writer's captures hold neither app.organizations.group_management_override nor
  -- app.rls_org_role().
  ovr := false;
  IF NEW.action = 'access.override_used' THEN
    ovr := app.rls_org_role() IN ('org_owner', 'org_admin')
      AND coalesce((SELECT og.group_management_override FROM app.organizations og WHERE og.id = NEW.organization_id), false);
  END IF;

  plain := NEW.operation IS NULL AND NEW.ttl_seconds IS NULL;
  ok := CASE
    WHEN NEW.action IN ('organization.created', 'organization.renamed', 'organization.policy_changed',
                        'organization.slug_changed') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization'
      AND NEW.resource_id = NEW.organization_id
      AND CASE WHEN NEW.action = 'organization.policy_changed'
               THEN NEW.reason IN ('group_admin_profile_edit_enabled', 'group_admin_profile_edit_disabled',
                                   'group_management_override_enabled', 'group_management_override_disabled', 'friendly_address_enabled', 'friendly_address_disabled')
               ELSE NEW.reason IS NULL END
    WHEN NEW.action IN ('group.created', 'group.renamed', 'group.slug_changed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.group_id IS NOT NULL
      AND NEW.resource_type = 'group' AND NEW.resource_id = NEW.group_id
    WHEN NEW.action IN ('membership.granted', 'membership.role_changed', 'membership.removed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.organization_id IS NOT NULL
      AND NEW.resource_type = 'role_binding' AND NEW.subject_user_id IS NOT NULL
      AND CASE WHEN NEW.group_id IS NULL THEN NEW.role IN ('org_owner', 'org_admin', 'org_member')
               ELSE NEW.role IN ('group_owner', 'group_admin', 'group_member') END
      AND CASE WHEN NEW.action <> 'membership.role_changed' THEN NEW.previous_role IS NULL
               WHEN NEW.group_id IS NULL THEN NEW.previous_role IN ('org_owner', 'org_admin', 'org_member')
               ELSE NEW.previous_role IN ('group_owner', 'group_admin', 'group_member') END
    WHEN NEW.action IN ('business_profile.created', 'business_profile.updated', 'business_profile.linked',
                        'business_profile.unlinked') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'business_profile'
      AND (NEW.group_id IS NULL) = (NEW.action IN ('business_profile.created', 'business_profile.updated'))
    WHEN NEW.action IN ('user.created', 'user.disabled', 'user.enabled') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'user' AND NEW.resource_id = NEW.subject_user_id
    WHEN NEW.action IN ('session.issued', 'session.revoked', 'session.provider_revocation_recorded') THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL AND NEW.group_id IS NULL
      AND NEW.subject_user_id IS NOT NULL AND NEW.resource_type = 'session'
      AND CASE NEW.action
            WHEN 'session.issued' THEN NEW.outcome = 'success' AND NEW.reason IS NULL
            WHEN 'session.revoked' THEN NEW.outcome = 'success'
              AND NEW.reason IN ('logout', 'logout_all', 'provider_logout', 'disabled', 'superseded')
            ELSE NEW.outcome IN ('success', 'failed') AND NEW.reason IS NULL END
    WHEN NEW.action IN ('object.upload_started', 'object.ready', 'object.delete_started', 'object.deleted') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'stored_object'
    WHEN NEW.action IN ('mcp.connection_established', 'mcp.context_changed', 'mcp.connection_renamed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'mcp_connection' AND NEW.resource_id IS NOT NULL
      AND (NEW.action = 'mcp.context_changed' OR NEW.group_id IS NULL)
    WHEN NEW.action IN ('domain.claimed', 'domain.state_changed', 'domain.checked') THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL AND NEW.group_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization_domain' AND NEW.resource_id IS NOT NULL
      AND CASE NEW.action
            WHEN 'domain.claimed' THEN NEW.outcome = 'success' AND NEW.reason IS NULL
            WHEN 'domain.state_changed' THEN NEW.outcome = 'success' AND NEW.reason IN ('verified', 'active', 'suspended', 'removed')
            ELSE (NEW.outcome = 'success' AND NEW.reason IN ('ok', 'withdrawn'))
              OR (NEW.outcome = 'failed' AND NEW.reason IN ('mismatch', 'nxdomain', 'transient', 'tls_error', 'withdraw_error',
                                                           'withdraw_unknown')) END
    WHEN NEW.action = 'organization.branding_changed' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization'
      AND NEW.resource_id = NEW.organization_id AND NEW.reason IN ('updated', 'reset', 'logo_set', 'logo_removed')
    WHEN NEW.action IN ('invitation.issued', 'invitation.revoked', 'invitation.consumed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'invitation' AND NEW.resource_id IS NOT NULL
      AND CASE WHEN NEW.group_id IS NULL THEN NEW.role IN ('org_admin', 'org_member')
               ELSE NEW.role IN ('group_admin', 'group_member') END
      AND (NEW.action <> 'invitation.consumed' OR NEW.subject_user_id IS NOT NULL)
    WHEN NEW.action IN ('enrollment.policy_changed', 'enrollment.readiness_changed', 'enrollment.restriction_backfilled') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.group_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization' AND NEW.resource_id = NEW.organization_id
      AND CASE NEW.action
            WHEN 'enrollment.policy_changed' THEN NEW.reason IS NULL AND NEW.subject_user_id IS NULL
            WHEN 'enrollment.readiness_changed' THEN NEW.actor_kind = 'unknown' AND NEW.subject_user_id IS NULL
              AND NEW.reason IN ('operator_verified_absent', 'operator_backfilled', 'history_unresolved')
            ELSE NEW.actor_kind = 'unknown' AND NEW.subject_user_id IS NOT NULL AND NEW.reason = 'operator_backfilled' END
    WHEN NEW.action IN ('enrollment.requested', 'enrollment.decided', 'enrollment.revoked') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'enrollment_request' AND NEW.resource_id IS NOT NULL AND NEW.actor_kind = 'user'
      AND (NEW.action <> 'enrollment.requested' OR NEW.actor_user_id = NEW.subject_user_id)
    WHEN NEW.action IN ('label.created', 'label.updated', 'label.deleted', 'label.assigned', 'label.unassigned') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'label' AND NEW.resource_id IS NOT NULL
      AND CASE WHEN NEW.action = 'label.updated' THEN NEW.reason IN ('renamed', 'visibility_changed')
               ELSE NEW.reason IS NULL END
      AND (NEW.action NOT IN ('label.assigned', 'label.unassigned') OR NEW.group_id IS NOT NULL)
    WHEN NEW.action = 'profile.updated' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL
      AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL AND NEW.resource_type = 'account_profile'
      AND NEW.resource_id = NEW.subject_user_id AND NEW.actor_kind = 'user' AND NEW.actor_user_id = NEW.subject_user_id
      AND NEW.reason IN ('name_changed', 'avatar_set', 'avatar_removed')
    WHEN NEW.action = 'group_member_profile.updated' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NOT NULL
      AND NEW.organization_id = o AND NEW.group_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'group_member_profile' AND NEW.resource_id IS NOT NULL AND NEW.actor_kind = 'user'
      AND NEW.reason = 'role_label_changed'
    WHEN NEW.action = 'auth.sign_in' THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL AND NEW.group_id IS NULL
      AND NEW.resource_type IS NULL
      AND ((NEW.outcome = 'success' AND NEW.reason IN ('signed_in', 'session_rotated', 'signup_authenticated', 'tenant_created')
            AND NEW.subject_user_id IS NOT NULL AND NEW.subject_user_id = NEW.actor_user_id)
        OR (NEW.outcome = 'denied' AND NEW.reason IN ('transaction_expired', 'login_canceled', 'code_rejected',
            'impersonation_refused', 'mfa_unverified', 'stale_authentication', 'identity_conflict', 'user_disabled',
            'organization_not_member', 'host_changed', 'recipient_proof_unavailable', 'signup_origin_rejected',
            'signup_user_mismatch'))
        OR (NEW.outcome = 'failed' AND NEW.reason IN ('provider_error', 'provider_timeout', 'identity_namespace_mismatch',
            'identity_unavailable')))
    WHEN NEW.action = 'access.denied' THEN
      NEW.outcome = 'denied' AND NEW.reason IN ('organization_not_permitted', 'group_not_selectable', 'target_not_found',
        'target_kind_mismatch', 'target_outside_context', 'role_not_permitted', 'no_linked_path', 'edit_policy_disabled',
        'not_creator', 'object_not_ready', 'capability_unknown', 'fact_inconsistent', 'resource_mismatch',
        'enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch', 'recipient_ineligible',
        'session_invalid', 'host_changed', 'signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid',
        'signup_context_mismatch')
      AND NEW.operation IS NOT NULL AND NEW.ttl_seconds IS NULL AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL
      AND (NEW.resource_type IS NULL OR (NEW.organization_id IS NOT NULL
           AND NEW.resource_type IN ('organization', 'group', 'business_profile', 'stored_object', 'organization_domain', 'label')))
      AND (NEW.reason IS DISTINCT FROM 'resource_mismatch'
           OR (NEW.operation = 'mcp.request' AND NEW.organization_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.reason NOT IN ('enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch',
                              'recipient_ineligible', 'session_invalid', 'host_changed')
           OR (NEW.operation IN ('enrollment.start', 'enrollment.public', 'enrollment.status', 'enrollment.request',
                                 'enrollment.admit', 'enrollment.abandon', 'enrollment.policy.get', 'enrollment.policy.update',
                                 'enrollment.requests.list', 'enrollment.requests.decide', 'enrollment.requests.revoke')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL)
           OR (NEW.reason = 'host_changed' AND NEW.operation IN ('signup.challenge', 'signup.complete')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.reason NOT IN ('signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid', 'signup_context_mismatch')
           OR (NEW.operation IN ('signup.start', 'signup.status', 'signup.slug', 'signup.create', 'signup.challenge', 'signup.prove',
                                 'signup.complete', 'signup.abandon')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.operation NOT IN ('signup.start', 'signup.status', 'signup.slug', 'signup.create', 'signup.challenge', 'signup.prove',
                                 'signup.complete', 'signup.abandon')
           OR (NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL
               AND NEW.reason IN ('signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid',
                                  'signup_context_mismatch', 'host_changed')))
      AND (NEW.operation NOT IN ('enrollment.start', 'enrollment.admit')
           OR (NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL
               AND CASE WHEN NEW.operation = 'enrollment.start'
                        THEN NEW.reason IN ('enrollment_closed', 'invitation_mismatch')
                        ELSE NEW.actor_user_id IS NOT NULL AND NEW.reason IN ('target_not_found', 'enrollment_closed',
                             'enrollment_restricted', 'approval_revoked', 'recipient_ineligible', 'session_invalid',
                             'host_changed') END))
    WHEN NEW.action = 'access.override_used' THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND NEW.operation IS NOT NULL AND NEW.ttl_seconds IS NULL
      AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL AND NEW.actor_kind = 'user'
      AND NEW.organization_id IS NOT NULL AND NEW.resource_id IS NOT NULL
      AND ovr
      AND CASE NEW.resource_type
            WHEN 'group' THEN NEW.group_id IS NOT NULL AND NEW.resource_id = NEW.group_id
              AND NEW.operation IN ('group.rename', 'group.change_slug', 'group.onboarding.complete_new',
                                    'group.onboarding.complete_existing', 'membership.change_role', 'membership.remove',
                                    'invitation.issue', 'invitation.revoke')
            WHEN 'business_profile' THEN
              (NEW.operation = 'business_profile.update' AND NEW.group_id IS NULL)
              OR (NEW.operation = 'group.onboarding.complete_existing' AND NEW.group_id IS NOT NULL)
            ELSE false END
    WHEN NEW.action = 'object.url_issued' THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND NEW.operation IS NULL AND NEW.ttl_seconds IS NOT NULL
      AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'stored_object'
    WHEN NEW.action IN ('object.upload_failed', 'object.deletion_pending') THEN
      NEW.outcome IN ('failed', 'unknown') AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.resource_type = 'stored_object'
      AND CASE WHEN NEW.action = 'object.upload_failed'
               THEN NEW.reason IN ('compensated', 'compensation_failed', 'not_compensated')
               ELSE NEW.reason IN ('provider_unavailable', 'tombstone_failed', 'tombstone_unknown') END
    WHEN NEW.action = 'revocation.unaudited' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL
      AND ((NEW.reason IN ('logout', 'provider_logout') AND NEW.resource_type = 'session')
        OR (NEW.reason IN ('logout_all', 'disabled') AND NEW.resource_type = 'user' AND NEW.resource_id = NEW.subject_user_id))
    ELSE false
  END;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'audit event shape refused' USING ERRCODE = 'check_violation', CONSTRAINT = 'audit_event_shape';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- Postconditions.
-- +goose StatementBegin
DO $$
DECLARE
  db text := current_database();
  ow regrole := current_user::regrole;
  rt regrole := (db || '_runtime')::regrole;
  pr regrole := (db || '_policy_reader')::regrole;
  ar regrole := (db || '_auth_reader')::regrole;
  cw regrole := (db || '_claim_writer')::regrole;
  pw regrole := (db || '_provision_writer')::regrole;
  actual text;
  sp text;
  n bigint;
  r record;
BEGIN
  SELECT format('%s:%s:%s', format_type(a.atttypid, a.atttypmod), a.attnotnull, coalesce(pg_get_expr(d.adbin, d.adrelid), '-'))
    INTO actual FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = 'app.organizations'::regclass AND a.attname = 'friendly_address' AND NOT a.attisdropped;
  IF actual IS DISTINCT FROM 'boolean:t:false' THEN
    RAISE EXCEPTION '00025 postcondition: app.organizations.friendly_address is %', actual;
  END IF;
  -- The column's grants (the runtime's UPDATE, the auth reader's SELECT) and the unchanged table ACL.
  SELECT string_agg(CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ar THEN 'ar' WHEN pr THEN 'pr' ELSE 'other' END
                    || ':' || a.privilege_type, ';' ORDER BY a.privilege_type) INTO actual
  FROM pg_attribute at CROSS JOIN LATERAL aclexplode(at.attacl) a
  WHERE at.attrelid = 'app.organizations'::regclass AND at.attname = 'friendly_address';
  IF actual IS DISTINCT FROM 'ar:SELECT;rt:UPDATE' THEN
    RAISE EXCEPTION '00025 postcondition: the friendly_address grants are %', actual;
  END IF;
  SELECT string_agg(CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ar THEN 'ar' ELSE 'other' END || ':' || a.privilege_type,
                    ',' ORDER BY a.privilege_type) INTO actual
  FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid = 'app.organizations'::regclass AND a.grantee <> c.relowner;
  IF actual IS DISTINCT FROM 'rt:SELECT' THEN
    RAISE EXCEPTION '00025 postcondition: the app.organizations table grants are %', actual;
  END IF;
  SELECT count(*) INTO n FROM pg_class c
  WHERE c.relnamespace = 'app'::regnamespace AND c.oid <> 'app.goose_db_version'::regclass
    AND c.oid IS DISTINCT FROM pg_get_serial_sequence('app.goose_db_version', 'id')::regclass
    AND c.oid NOT IN (SELECT i.indexrelid FROM pg_index i WHERE i.indrelid = 'app.goose_db_version'::regclass);
  IF n <> 97 THEN
    RAISE EXCEPTION '00025 postcondition: schema app holds % relations, expected 97', n;
  END IF;
  -- The owner-owned invoker bodies: the slug guard, the capture and the attribution, with their reviewed text.
  FOR r IN SELECT p.oid, p.prosecdef, p.proowner, p.proconfig FROM pg_proc p
           WHERE p.oid IN ('app.organizations_slug_guard()'::regprocedure, 'audit.capture_organization_friendly_address()'::regprocedure,
                           'audit.events_attribute()'::regprocedure) LOOP
    IF r.prosecdef OR r.proowner <> ow OR r.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']
       OR has_function_privilege('public', r.oid, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc q, aclexplode(q.proacl) a WHERE q.oid = r.oid AND a.grantee <> q.proowner) THEN
      RAISE EXCEPTION '00025 postcondition: function % is not an owner-only invoker body', r.oid::regprocedure;
    END IF;
  END LOOP;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.organizations_slug_guard()'::regprocedure) IS DISTINCT FROM 'c39a1c8e8a854f16ff51ada29d59b9b3'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.capture_organization_friendly_address()'::regprocedure) IS DISTINCT FROM 'c6f557fbd6f6d9d71c73c0630dd2c053'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure) IS DISTINCT FROM '18b71bdefeedc7b473a0e721567d2d64' THEN
    RAISE EXCEPTION '00025 postcondition: the slug guard, the capture or the attribution body differs';
  END IF;
  -- The reader: owner, definer flag, volatility, set-returning, configuration, EXECUTE holders, text and result columns.
  SELECT format('%s:%s:%s:%s:%s:%s:%s:%s', p.proname, CASE p.proowner WHEN ar THEN 'ar' WHEN pr THEN 'pr' ELSE 'other' END,
           p.prosecdef::text, p.provolatile, p.proretset::text, coalesce(array_to_string(p.proconfig, '|'), '-'),
           coalesce((SELECT string_agg(l.v, '+' ORDER BY l.v COLLATE "C") FROM (
                       SELECT CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ow THEN 'ow' ELSE 'other' END
                              || '=' || a.privilege_type AS v
                       FROM aclexplode(p.proacl) a WHERE a.grantee <> p.proowner) l), '-'), md5(p.prosrc))
    INTO actual FROM pg_proc p WHERE p.oid = 'app.friendly_address_target(text)'::regprocedure;
  IF actual IS DISTINCT FROM 'friendly_address_target:ar:true:s:true:search_path=pg_catalog, pg_temp:rt=EXECUTE:3af66f48fc4698d559f95171e388131d' THEN
    RAISE EXCEPTION '00025 postcondition: the reader is %', actual;
  END IF;
  IF (SELECT pg_get_function_result('app.friendly_address_target(text)'::regprocedure)) IS DISTINCT FROM 'TABLE(platform_label text)' THEN
    RAISE EXCEPTION '00025 postcondition: the reader result columns differ';
  END IF;
  -- The capture trigger: AFTER UPDATE OF friendly_address, per row, with its WHEN, calling the capture.
  SELECT format('%s:%s:%s:%s:%s', t.tgname, t.tgtype, (t.tgqual IS NOT NULL)::text,
           (SELECT string_agg(a.attname::text, ',' ORDER BY a.attnum) FROM pg_attribute a
            WHERE a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr::int2[])),
           (t.tgfoid = 'audit.capture_organization_friendly_address()'::regprocedure)::text)
    INTO actual FROM pg_trigger t WHERE t.tgrelid = 'app.organizations'::regclass AND t.tgname = 'audit_capture_friendly_address'
      AND t.tgenabled = 'O';
  IF actual IS DISTINCT FROM 'audit_capture_friendly_address:17:true:friendly_address:true' THEN
    RAISE EXCEPTION '00025 postcondition: the capture trigger is %', actual;
  END IF;
  SELECT string_agg(t.tgname::text, ',' ORDER BY t.tgname::text COLLATE "C") INTO actual FROM pg_trigger t
  WHERE t.tgrelid = 'app.organizations'::regclass AND NOT t.tgisinternal AND t.tgenabled = 'O';
  IF actual IS DISTINCT FROM 'audit_capture_enrollment,audit_capture_friendly_address,audit_capture_insert,audit_capture_update,'
                          || 'organizations_enrollment_guard,organizations_group_override_guard,organizations_keys_immutable,'
                          || 'organizations_slug_guard' THEN
    RAISE EXCEPTION '00025 postcondition: the app.organizations triggers are %', actual;
  END IF;
  -- I1, deparsed under a fixed search_path (see the precondition).
  sp := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);
  SELECT p.polcmd::text || ':' || (p.polroles = ARRAY[pw::oid])::text || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')
    INTO actual FROM pg_policy p WHERE p.polrelid = 'app.organizations'::regclass AND p.polname = 'organizations_provision_insert';
  PERFORM set_config('search_path', sp, true);
  IF actual IS DISTINCT FROM 'a:true:((pg_trigger_depth() = 0) AND (app.ctx_user() IS NOT NULL) AND (app.ctx_org() IS NULL) '
                          || 'AND (slug IS NOT NULL) AND (platform_label IS NOT NULL) '
                          || 'AND (platform_label ~ ''^[a-z]+-[a-z]+-[0-9]{4}$''::text))' THEN
    RAISE EXCEPTION '00025 postcondition: the provisioning insert policy is %', actual;
  END IF;
  IF has_schema_privilege(ar, 'app', 'CREATE') THEN
    RAISE EXCEPTION '00025 postcondition: the auth reader kept CREATE on schema app';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = pr) <> 12 OR (SELECT count(*) FROM pg_proc WHERE proowner = cw) <> 7
     OR (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 11 OR (SELECT count(*) FROM pg_proc WHERE proowner = pw) <> 3 THEN
    RAISE EXCEPTION '00025 postcondition: the helper inventories differ';
  END IF;
  n := 0;
  FOR r IN SELECT c.conname::text AS conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
           WHERE c.conrelid = 'audit.events'::regclass
             AND c.conname IN ('events_action_valid', 'events_reason_valid', 'events_operation_valid', 'events_resource_type_valid') LOOP
    n := n + 1;
    IF (length(r.def) - length(replace(r.def, '::text', ''))) / length('::text') IS DISTINCT FROM
         (CASE r.conname WHEN 'events_action_valid' THEN 54 WHEN 'events_reason_valid' THEN 87 WHEN 'events_operation_valid' THEN 87 ELSE 14 END)
       OR (r.conname = 'events_reason_valid' AND (position('''friendly_address_enabled''' IN r.def) = 0
                                                  OR position('''friendly_address_disabled''' IN r.def) = 0)) THEN
      RAISE EXCEPTION '00025 postcondition: the catalog constraint % differs', r.conname;
    END IF;
  END LOOP;
  IF n <> 4 OR EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.organizations'::regclass, 'audit.events'::regclass)
                         AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION '00025 postcondition: the catalog constraints or FORCE on app.organizations or audit.events differ';
  END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $do$
DECLARE
  ow text := current_user;
  ar text := current_database() || '_auth_reader';
  n_aud bigint;
BEGIN
  -- The friendly address history is never silently discarded: refuse while any audit row carries either reason. FORCE is
  -- lifted only inside this transaction; a refusal rolls the lift back.
  ALTER TABLE audit.events NO FORCE ROW LEVEL SECURITY;
  SELECT count(*) INTO n_aud FROM audit.events WHERE reason IN ('friendly_address_enabled', 'friendly_address_disabled');
  IF n_aud > 0 THEN
    RAISE EXCEPTION 'refusing to roll back 00025: % friendly address audit rows (their history is never discarded)', n_aud;
  END IF;
  ALTER TABLE audit.events FORCE ROW LEVEL SECURITY;

  -- The reader as its owner, then the trigger and the capture.
  EXECUTE format('SET LOCAL ROLE %I', ar);
  DROP FUNCTION app.friendly_address_target(text);
  EXECUTE format('SET LOCAL ROLE %I', ow);
  DROP TRIGGER audit_capture_friendly_address ON app.organizations;
  DROP FUNCTION audit.capture_organization_friendly_address();
END
$do$;
-- +goose StatementEnd

-- The 00021 provisioning insert policy, restored.
ALTER POLICY organizations_provision_insert ON app.organizations WITH CHECK (
  pg_trigger_depth() = 0 AND app.ctx_user() IS NOT NULL AND app.ctx_org() IS NULL AND slug IS NOT NULL AND platform_label IS NOT NULL);

-- The 00011 slug guard, restored.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app.organizations_slug_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (SELECT app.rls_org_role()) = 'org_admin' AND (to_jsonb(NEW) - 'slug') IS DISTINCT FROM (to_jsonb(OLD) - 'slug') THEN
    RAISE EXCEPTION 'organization admins may change only the slug' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- The version-24 attribution body (00024), restored.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION audit.events_attribute() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d integer := pg_trigger_depth();
  u uuid := app.ctx_user();
  o uuid := app.ctx_org();
  rid text := coalesce(current_setting('audit.request_id', true), '');
  tid text := coalesce(current_setting('audit.trace_id', true), '');
  trig boolean;
  lifecycle boolean;
  plain boolean;
  ovr boolean;
  ok boolean;
BEGIN
  NEW.id := gen_random_uuid();
  NEW.schema_version := 1;
  NEW.occurred_at := clock_timestamp();
  NEW.request_id := CASE WHEN rid ~ '^[A-Za-z0-9._-]{8,64}$' THEN rid END;
  NEW.trace_id := CASE WHEN tid ~ '^[0-9a-f]{32}$' THEN tid END;

  trig := NEW.action IN ('organization.created', 'organization.renamed', 'organization.policy_changed',
    'group.created', 'group.renamed', 'group.slug_changed', 'membership.granted', 'membership.role_changed',
    'membership.removed', 'business_profile.created', 'business_profile.updated', 'business_profile.linked',
    'business_profile.unlinked', 'user.created', 'user.disabled', 'user.enabled', 'session.issued', 'session.revoked',
    'session.provider_revocation_recorded', 'object.upload_started', 'object.ready', 'object.delete_started',
    'object.deleted', 'mcp.connection_established', 'mcp.context_changed', 'mcp.connection_renamed', 'organization.slug_changed',
    'domain.claimed',
    'domain.state_changed', 'domain.checked', 'organization.branding_changed',
    'invitation.issued', 'invitation.revoked', 'invitation.consumed',
    'enrollment.policy_changed', 'enrollment.readiness_changed', 'enrollment.restriction_backfilled',
    'enrollment.requested', 'enrollment.decided', 'enrollment.revoked',
    'label.created', 'label.updated', 'label.deleted', 'label.assigned', 'label.unassigned',
    'profile.updated', 'group_member_profile.updated');
  IF (d >= 2) IS DISTINCT FROM coalesce(trig, false) THEN
    RAISE EXCEPTION 'audit event source refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_source';
  END IF;

  -- Actor: never supplied. Lifecycle actions are system only inside the lifecycle producer (the target's IDENTITY
  -- shape); otherwise the context user, or unknown without one.
  lifecycle := NEW.action IN ('user.disabled', 'user.enabled')
    OR (NEW.action IN ('session.revoked', 'revocation.unaudited') AND NEW.reason IS NOT DISTINCT FROM 'disabled');
  IF lifecycle AND u IS NOT NULL AND u = NEW.subject_user_id THEN
    NEW.actor_kind := 'system'; NEW.actor_user_id := NULL;
  ELSIF u IS NOT NULL THEN
    NEW.actor_kind := 'user'; NEW.actor_user_id := u;
  ELSE
    NEW.actor_kind := 'unknown'; NEW.actor_user_id := NULL;
  END IF;

  -- A direct append names an Organization only when it is the established context (the context Organization, with a
  -- current Organization role now), and a Group only when that Group belongs to the Organization and is visible to the
  -- appender under row-level security. With a Group, the groups_select policy itself requires the context
  -- Organization and a non-NULL app.rls_org_role(), so the separate reader call is made only without a Group.
  IF d = 1 THEN
    IF NEW.organization_id IS NOT NULL AND (o IS NULL OR NEW.organization_id <> o) THEN
      RAISE EXCEPTION 'audit event scope refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_scope';
    END IF;
    IF NEW.group_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM app.groups g WHERE g.id = NEW.group_id AND g.organization_id = NEW.organization_id) THEN
        RAISE EXCEPTION 'audit event group refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_group';
      END IF;
    ELSIF NEW.organization_id IS NOT NULL AND app.rls_org_role() IS NULL THEN
      RAISE EXCEPTION 'audit event scope refused' USING ERRCODE = 'insufficient_privilege', CONSTRAINT = 'audit_event_scope';
    END IF;
  END IF;

  -- The access.override_used authority (G060: the appender's current Organization role and the Organization's Group-
  -- management override) is read only for that action, in its own statement. Inside the CASE below, a generic plan
  -- (always used for a PL/pgSQL simple expression) checks the table and function privileges of every branch, taken or
  -- not, and the provision writer's captures hold neither app.organizations.group_management_override nor
  -- app.rls_org_role().
  ovr := false;
  IF NEW.action = 'access.override_used' THEN
    ovr := app.rls_org_role() IN ('org_owner', 'org_admin')
      AND coalesce((SELECT og.group_management_override FROM app.organizations og WHERE og.id = NEW.organization_id), false);
  END IF;

  plain := NEW.operation IS NULL AND NEW.ttl_seconds IS NULL;
  ok := CASE
    WHEN NEW.action IN ('organization.created', 'organization.renamed', 'organization.policy_changed',
                        'organization.slug_changed') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization'
      AND NEW.resource_id = NEW.organization_id
      AND CASE WHEN NEW.action = 'organization.policy_changed'
               THEN NEW.reason IN ('group_admin_profile_edit_enabled', 'group_admin_profile_edit_disabled',
                                   'group_management_override_enabled', 'group_management_override_disabled')
               ELSE NEW.reason IS NULL END
    WHEN NEW.action IN ('group.created', 'group.renamed', 'group.slug_changed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.group_id IS NOT NULL
      AND NEW.resource_type = 'group' AND NEW.resource_id = NEW.group_id
    WHEN NEW.action IN ('membership.granted', 'membership.role_changed', 'membership.removed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.organization_id IS NOT NULL
      AND NEW.resource_type = 'role_binding' AND NEW.subject_user_id IS NOT NULL
      AND CASE WHEN NEW.group_id IS NULL THEN NEW.role IN ('org_owner', 'org_admin', 'org_member')
               ELSE NEW.role IN ('group_owner', 'group_admin', 'group_member') END
      AND CASE WHEN NEW.action <> 'membership.role_changed' THEN NEW.previous_role IS NULL
               WHEN NEW.group_id IS NULL THEN NEW.previous_role IN ('org_owner', 'org_admin', 'org_member')
               ELSE NEW.previous_role IN ('group_owner', 'group_admin', 'group_member') END
    WHEN NEW.action IN ('business_profile.created', 'business_profile.updated', 'business_profile.linked',
                        'business_profile.unlinked') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'business_profile'
      AND (NEW.group_id IS NULL) = (NEW.action IN ('business_profile.created', 'business_profile.updated'))
    WHEN NEW.action IN ('user.created', 'user.disabled', 'user.enabled') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'user' AND NEW.resource_id = NEW.subject_user_id
    WHEN NEW.action IN ('session.issued', 'session.revoked', 'session.provider_revocation_recorded') THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL AND NEW.group_id IS NULL
      AND NEW.subject_user_id IS NOT NULL AND NEW.resource_type = 'session'
      AND CASE NEW.action
            WHEN 'session.issued' THEN NEW.outcome = 'success' AND NEW.reason IS NULL
            WHEN 'session.revoked' THEN NEW.outcome = 'success'
              AND NEW.reason IN ('logout', 'logout_all', 'provider_logout', 'disabled', 'superseded')
            ELSE NEW.outcome IN ('success', 'failed') AND NEW.reason IS NULL END
    WHEN NEW.action IN ('object.upload_started', 'object.ready', 'object.delete_started', 'object.deleted') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'stored_object'
    WHEN NEW.action IN ('mcp.connection_established', 'mcp.context_changed', 'mcp.connection_renamed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'mcp_connection' AND NEW.resource_id IS NOT NULL
      AND (NEW.action = 'mcp.context_changed' OR NEW.group_id IS NULL)
    WHEN NEW.action IN ('domain.claimed', 'domain.state_changed', 'domain.checked') THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL AND NEW.group_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization_domain' AND NEW.resource_id IS NOT NULL
      AND CASE NEW.action
            WHEN 'domain.claimed' THEN NEW.outcome = 'success' AND NEW.reason IS NULL
            WHEN 'domain.state_changed' THEN NEW.outcome = 'success' AND NEW.reason IN ('verified', 'active', 'suspended', 'removed')
            ELSE (NEW.outcome = 'success' AND NEW.reason IN ('ok', 'withdrawn'))
              OR (NEW.outcome = 'failed' AND NEW.reason IN ('mismatch', 'nxdomain', 'transient', 'tls_error', 'withdraw_error',
                                                           'withdraw_unknown')) END
    WHEN NEW.action = 'organization.branding_changed' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization'
      AND NEW.resource_id = NEW.organization_id AND NEW.reason IN ('updated', 'reset', 'logo_set', 'logo_removed')
    WHEN NEW.action IN ('invitation.issued', 'invitation.revoked', 'invitation.consumed') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'invitation' AND NEW.resource_id IS NOT NULL
      AND CASE WHEN NEW.group_id IS NULL THEN NEW.role IN ('org_admin', 'org_member')
               ELSE NEW.role IN ('group_admin', 'group_member') END
      AND (NEW.action <> 'invitation.consumed' OR NEW.subject_user_id IS NOT NULL)
    WHEN NEW.action IN ('enrollment.policy_changed', 'enrollment.readiness_changed', 'enrollment.restriction_backfilled') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.group_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'organization' AND NEW.resource_id = NEW.organization_id
      AND CASE NEW.action
            WHEN 'enrollment.policy_changed' THEN NEW.reason IS NULL AND NEW.subject_user_id IS NULL
            WHEN 'enrollment.readiness_changed' THEN NEW.actor_kind = 'unknown' AND NEW.subject_user_id IS NULL
              AND NEW.reason IN ('operator_verified_absent', 'operator_backfilled', 'history_unresolved')
            ELSE NEW.actor_kind = 'unknown' AND NEW.subject_user_id IS NOT NULL AND NEW.reason = 'operator_backfilled' END
    WHEN NEW.action IN ('enrollment.requested', 'enrollment.decided', 'enrollment.revoked') THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.group_id IS NULL AND NEW.organization_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'enrollment_request' AND NEW.resource_id IS NOT NULL AND NEW.actor_kind = 'user'
      AND (NEW.action <> 'enrollment.requested' OR NEW.actor_user_id = NEW.subject_user_id)
    WHEN NEW.action IN ('label.created', 'label.updated', 'label.deleted', 'label.assigned', 'label.unassigned') THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'label' AND NEW.resource_id IS NOT NULL
      AND CASE WHEN NEW.action = 'label.updated' THEN NEW.reason IN ('renamed', 'visibility_changed')
               ELSE NEW.reason IS NULL END
      AND (NEW.action NOT IN ('label.assigned', 'label.unassigned') OR NEW.group_id IS NOT NULL)
    WHEN NEW.action = 'profile.updated' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL
      AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL AND NEW.resource_type = 'account_profile'
      AND NEW.resource_id = NEW.subject_user_id AND NEW.actor_kind = 'user' AND NEW.actor_user_id = NEW.subject_user_id
      AND NEW.reason IN ('name_changed', 'avatar_set', 'avatar_removed')
    WHEN NEW.action = 'group_member_profile.updated' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NOT NULL
      AND NEW.organization_id = o AND NEW.group_id IS NOT NULL AND NEW.subject_user_id IS NOT NULL
      AND NEW.resource_type = 'group_member_profile' AND NEW.resource_id IS NOT NULL AND NEW.actor_kind = 'user'
      AND NEW.reason = 'role_label_changed'
    WHEN NEW.action = 'auth.sign_in' THEN
      plain AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.organization_id IS NULL AND NEW.group_id IS NULL
      AND NEW.resource_type IS NULL
      AND ((NEW.outcome = 'success' AND NEW.reason IN ('signed_in', 'session_rotated', 'signup_authenticated', 'tenant_created')
            AND NEW.subject_user_id IS NOT NULL AND NEW.subject_user_id = NEW.actor_user_id)
        OR (NEW.outcome = 'denied' AND NEW.reason IN ('transaction_expired', 'login_canceled', 'code_rejected',
            'impersonation_refused', 'mfa_unverified', 'stale_authentication', 'identity_conflict', 'user_disabled',
            'organization_not_member', 'host_changed', 'recipient_proof_unavailable', 'signup_origin_rejected',
            'signup_user_mismatch'))
        OR (NEW.outcome = 'failed' AND NEW.reason IN ('provider_error', 'provider_timeout', 'identity_namespace_mismatch',
            'identity_unavailable')))
    WHEN NEW.action = 'access.denied' THEN
      NEW.outcome = 'denied' AND NEW.reason IN ('organization_not_permitted', 'group_not_selectable', 'target_not_found',
        'target_kind_mismatch', 'target_outside_context', 'role_not_permitted', 'no_linked_path', 'edit_policy_disabled',
        'not_creator', 'object_not_ready', 'capability_unknown', 'fact_inconsistent', 'resource_mismatch',
        'enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch', 'recipient_ineligible',
        'session_invalid', 'host_changed', 'signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid',
        'signup_context_mismatch')
      AND NEW.operation IS NOT NULL AND NEW.ttl_seconds IS NULL AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL
      AND (NEW.resource_type IS NULL OR (NEW.organization_id IS NOT NULL
           AND NEW.resource_type IN ('organization', 'group', 'business_profile', 'stored_object', 'organization_domain', 'label')))
      AND (NEW.reason IS DISTINCT FROM 'resource_mismatch'
           OR (NEW.operation = 'mcp.request' AND NEW.organization_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.reason NOT IN ('enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch',
                              'recipient_ineligible', 'session_invalid', 'host_changed')
           OR (NEW.operation IN ('enrollment.start', 'enrollment.public', 'enrollment.status', 'enrollment.request',
                                 'enrollment.admit', 'enrollment.abandon', 'enrollment.policy.get', 'enrollment.policy.update',
                                 'enrollment.requests.list', 'enrollment.requests.decide', 'enrollment.requests.revoke')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL)
           OR (NEW.reason = 'host_changed' AND NEW.operation IN ('signup.challenge', 'signup.complete')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.reason NOT IN ('signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid', 'signup_context_mismatch')
           OR (NEW.operation IN ('signup.start', 'signup.status', 'signup.slug', 'signup.create', 'signup.challenge', 'signup.prove',
                                 'signup.complete', 'signup.abandon')
               AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL))
      AND (NEW.operation NOT IN ('signup.start', 'signup.status', 'signup.slug', 'signup.create', 'signup.challenge', 'signup.prove',
                                 'signup.complete', 'signup.abandon')
           OR (NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL
               AND NEW.reason IN ('signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid',
                                  'signup_context_mismatch', 'host_changed')))
      AND (NEW.operation NOT IN ('enrollment.start', 'enrollment.admit')
           OR (NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.resource_type IS NULL
               AND CASE WHEN NEW.operation = 'enrollment.start'
                        THEN NEW.reason IN ('enrollment_closed', 'invitation_mismatch')
                        ELSE NEW.actor_user_id IS NOT NULL AND NEW.reason IN ('target_not_found', 'enrollment_closed',
                             'enrollment_restricted', 'approval_revoked', 'recipient_ineligible', 'session_invalid',
                             'host_changed') END))
    WHEN NEW.action = 'access.override_used' THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND NEW.operation IS NOT NULL AND NEW.ttl_seconds IS NULL
      AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL AND NEW.actor_kind = 'user'
      AND NEW.organization_id IS NOT NULL AND NEW.resource_id IS NOT NULL
      AND ovr
      AND CASE NEW.resource_type
            WHEN 'group' THEN NEW.group_id IS NOT NULL AND NEW.resource_id = NEW.group_id
              AND NEW.operation IN ('group.rename', 'group.change_slug', 'group.onboarding.complete_new',
                                    'group.onboarding.complete_existing', 'membership.change_role', 'membership.remove',
                                    'invitation.issue', 'invitation.revoke')
            WHEN 'business_profile' THEN
              (NEW.operation = 'business_profile.update' AND NEW.group_id IS NULL)
              OR (NEW.operation = 'group.onboarding.complete_existing' AND NEW.group_id IS NOT NULL)
            ELSE false END
    WHEN NEW.action = 'object.url_issued' THEN
      NEW.outcome = 'success' AND NEW.reason IS NULL AND NEW.operation IS NULL AND NEW.ttl_seconds IS NOT NULL
      AND NEW.role IS NULL AND NEW.previous_role IS NULL AND NEW.subject_user_id IS NULL
      AND NEW.organization_id IS NOT NULL AND NEW.resource_type = 'stored_object'
    WHEN NEW.action IN ('object.upload_failed', 'object.deletion_pending') THEN
      NEW.outcome IN ('failed', 'unknown') AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.subject_user_id IS NULL AND NEW.resource_type = 'stored_object'
      AND CASE WHEN NEW.action = 'object.upload_failed'
               THEN NEW.reason IN ('compensated', 'compensation_failed', 'not_compensated')
               ELSE NEW.reason IN ('provider_unavailable', 'tombstone_failed', 'tombstone_unknown') END
    WHEN NEW.action = 'revocation.unaudited' THEN
      NEW.outcome = 'success' AND plain AND NEW.role IS NULL AND NEW.previous_role IS NULL
      AND NEW.organization_id IS NULL AND NEW.group_id IS NULL AND NEW.subject_user_id IS NOT NULL
      AND ((NEW.reason IN ('logout', 'provider_logout') AND NEW.resource_type = 'session')
        OR (NEW.reason IN ('logout_all', 'disabled') AND NEW.resource_type = 'user' AND NEW.resource_id = NEW.subject_user_id))
    ELSE false
  END;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'audit event shape refused' USING ERRCODE = 'check_violation', CONSTRAINT = 'audit_event_shape';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- The version-24 reason catalog (00024), restored.
ALTER TABLE audit.events DROP CONSTRAINT events_reason_valid;
ALTER TABLE audit.events
  ADD CONSTRAINT events_reason_valid CHECK (reason IS NULL OR reason IN (
                    'group_admin_profile_edit_enabled', 'group_admin_profile_edit_disabled',
                    'logout', 'logout_all', 'provider_logout', 'disabled', 'superseded',
                    'signed_in', 'session_rotated', 'transaction_expired', 'login_canceled', 'code_rejected',
                    'impersonation_refused', 'mfa_unverified', 'stale_authentication', 'identity_conflict', 'user_disabled',
                    'provider_error', 'provider_timeout', 'identity_namespace_mismatch', 'identity_unavailable',
                    'organization_not_permitted', 'group_not_selectable', 'target_not_found', 'target_kind_mismatch',
                    'target_outside_context', 'role_not_permitted', 'no_linked_path', 'edit_policy_disabled', 'not_creator',
                    'object_not_ready', 'capability_unknown', 'fact_inconsistent', 'resource_mismatch',
                    'compensated', 'compensation_failed', 'not_compensated',
                    'provider_unavailable', 'tombstone_failed', 'tombstone_unknown',
                    'verified', 'active', 'suspended', 'removed', 'ok', 'mismatch', 'nxdomain', 'transient', 'tls_error',
                    'withdrawn', 'withdraw_error', 'withdraw_unknown', 'organization_not_member', 'host_changed',
                    'updated', 'reset', 'logo_set', 'logo_removed',
                    'enrollment_closed', 'enrollment_restricted', 'approval_revoked', 'invitation_mismatch',
                    'recipient_proof_unavailable', 'recipient_ineligible', 'session_invalid',
                    'operator_verified_absent', 'operator_backfilled', 'history_unresolved',
                    'group_management_override_enabled', 'group_management_override_disabled',
                    'signup_authenticated', 'tenant_created', 'signup_origin_rejected', 'signup_user_mismatch',
                    'signup_invalid', 'intent_used', 'slug_taken', 'continuation_invalid', 'signup_context_mismatch',
                    'renamed', 'visibility_changed',
                    'name_changed', 'avatar_set', 'avatar_removed',
                    'role_label_changed'));

-- The grants and the column (the column's ACL goes with it; the explicit revokes keep the order reviewable).
-- +goose StatementBegin
DO $do$
DECLARE
  rt text := current_database() || '_runtime';
  ar text := current_database() || '_auth_reader';
BEGIN
  EXECUTE format('REVOKE UPDATE (friendly_address) ON app.organizations FROM %I', rt);
  EXECUTE format('REVOKE SELECT (friendly_address) ON app.organizations FROM %I', ar);
END
$do$;
-- +goose StatementEnd
ALTER TABLE app.organizations DROP COLUMN friendly_address;

-- Version-24 postconditions.
-- +goose StatementBegin
DO $$
DECLARE
  db text := current_database();
  rt regrole := (db || '_runtime')::regrole;
  ar regrole := (db || '_auth_reader')::regrole;
  pw regrole := (db || '_provision_writer')::regrole;
  actual text;
  sp text;
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app.organizations'::regclass AND attname = 'friendly_address'
               AND NOT attisdropped)
     OR to_regprocedure('app.friendly_address_target(text)') IS NOT NULL
     OR to_regprocedure('audit.capture_organization_friendly_address()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_capture_friendly_address') THEN
    RAISE EXCEPTION '00025 down postcondition: a friendly address object remains';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'app.organizations_slug_guard()'::regprocedure) IS DISTINCT FROM 'da36efd5c7636bd0ea41cdc87a075285'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'audit.events_attribute()'::regprocedure) IS DISTINCT FROM '95e69e5708a6d2ce36be3ae24c9a8744' THEN
    RAISE EXCEPTION '00025 down postcondition: the slug guard or the attribution body differs from version 24';
  END IF;
  sp := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog, pg_temp', true);
  SELECT p.polcmd::text || ':' || (p.polroles = ARRAY[pw::oid])::text || ':' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '-')
    INTO actual FROM pg_policy p WHERE p.polrelid = 'app.organizations'::regclass AND p.polname = 'organizations_provision_insert';
  PERFORM set_config('search_path', sp, true);
  IF actual IS DISTINCT FROM 'a:true:((pg_trigger_depth() = 0) AND (app.ctx_user() IS NOT NULL) AND (app.ctx_org() IS NULL) '
                          || 'AND (slug IS NOT NULL) AND (platform_label IS NOT NULL))' THEN
    RAISE EXCEPTION '00025 down postcondition: the provisioning insert policy is %', actual;
  END IF;
  SELECT string_agg(CASE a.grantee WHEN 0 THEN 'public' WHEN rt THEN 'rt' WHEN ar THEN 'ar' ELSE 'other' END || ':' || a.privilege_type,
                    ',' ORDER BY a.privilege_type) INTO actual
  FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid = 'app.organizations'::regclass AND a.grantee <> c.relowner;
  IF actual IS DISTINCT FROM 'rt:SELECT' THEN
    RAISE EXCEPTION '00025 down postcondition: the app.organizations table grants are %', actual;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE proowner = ar) <> 10 OR has_schema_privilege(ar, 'app', 'CREATE') THEN
    RAISE EXCEPTION '00025 down postcondition: the auth reader inventory or schema privilege differs';
  END IF;
  FOR r IN SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
           WHERE c.conrelid = 'audit.events'::regclass AND c.conname = 'events_reason_valid' LOOP
    IF (length(r.def) - length(replace(r.def, '::text', ''))) / length('::text') <> 85 OR position('''friendly_address_' IN r.def) > 0 THEN
      RAISE EXCEPTION '00025 down postcondition: the reason constraint differs from version 24';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('app.organizations'::regclass, 'audit.events'::regclass)
               AND NOT (relrowsecurity AND relforcerowsecurity)) THEN
    RAISE EXCEPTION '00025 down postcondition: FORCE on app.organizations or audit.events differs';
  END IF;
END
$$;
-- +goose StatementEnd
