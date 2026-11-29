BEGIN;

DO $patch$
DECLARE
  v_oid oid;
  v_definition text;
  v_old text :=
    'WHERE id=p_commission_id AND "tenantId"=p_tenant_id FOR SHARE;';
  v_new text :=
    'WHERE id=p_commission_id AND "tenantId"=p_tenant_id;';
BEGIN
  IF current_database() <> 'storvex_local' THEN
    RAISE EXCEPTION 'LOCAL_DATABASE_REQUIRED';
  END IF;

  SELECT to_regprocedure(
    'public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text)'
  ) INTO v_oid;

  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'SELLER_FEE_FUNCTION_MISSING';
  END IF;

  IF (
    SELECT pg_get_userbyid(proowner)
    FROM pg_proc WHERE oid = v_oid
  ) <> 'storvex_marketplace_policy_owner' THEN
    RAISE EXCEPTION 'UNEXPECTED_FUNCTION_OWNER';
  END IF;

  IF NOT (
    SELECT prosecdef FROM pg_proc WHERE oid = v_oid
  ) THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_REQUIRED';
  END IF;

  SELECT pg_get_functiondef(v_oid) INTO v_definition;

  IF position(v_old IN v_definition) > 0 THEN
    v_definition := replace(v_definition, v_old, v_new);
    EXECUTE v_definition;
    RAISE NOTICE 'PASS: Removed incompatible FOR SHARE';
  ELSIF position(v_new IN v_definition) > 0
    AND position('FOR SHARE' IN v_definition) = 0 THEN
    RAISE NOTICE 'PASS: Fix already applied';
  ELSE
    RAISE EXCEPTION 'UNEXPECTED_FUNCTION_DEFINITION';
  END IF;
END
$patch$;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = to_regprocedure(
      'public."marketplaceWeb05ApproveSellerFeeWithProof"(text,text,text,text,text,bigint,text)'
    )
    AND prosecdef
    AND pg_get_userbyid(proowner) =
      'storvex_marketplace_policy_owner'
    AND position('FOR SHARE' IN pg_get_functiondef(oid)) = 0
    AND has_function_privilege(
      'storvex_marketplace_approval_http',
      oid, 'EXECUTE'
    )
  ) THEN
    RAISE EXCEPTION 'POST_PATCH_SECURITY_VERIFICATION_FAILED';
  END IF;
END
$verify$;

COMMIT;
