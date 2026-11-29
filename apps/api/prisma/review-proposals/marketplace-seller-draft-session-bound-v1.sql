BEGIN;

SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='3s';

DO $guard$
BEGIN
  IF current_database()<>'storvex_local' THEN
    RAISE EXCEPTION 'WRONG_DATABASE';
  END IF;

  IF to_regprocedure(
    'public."marketplaceSellerRegisterDraft"(text,text,text,text)'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'SESSION_BOUND_FUNCTION_ALREADY_EXISTS';
  END IF;
END
$guard$;

CREATE FUNCTION public."marketplaceSellerRegisterDraft"(
  p_account_id text,
  p_membership_id text,
  p_tenant_id text,
  p_session_token_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF p_session_token_id IS NULL
     OR p_session_token_id !~ '^[a-f0-9]{64}$'
  THEN
    RAISE EXCEPTION 'SELLER_DRAFT_SESSION_INVALID'
      USING ERRCODE='42501';
  END IF;

  -- Bind this operation to the exact authenticated
  -- session, not another active session of the account.
  PERFORM 1
  FROM public."StorvexAccountSession" s
  WHERE s."accountId"=p_account_id
    AND s."tokenId"=p_session_token_id
    AND s."isRevoked"=false
    AND s."expiresAt">transaction_timestamp()
  FOR SHARE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SELLER_DRAFT_SESSION_DENIED'
      USING ERRCODE='42501';
  END IF;

  -- Existing registration independently checks active
  -- account, OWNER membership, tenant and market.
  -- Both functions execute in the same transaction.
  v_result:=public."marketplaceSellerRegisterDraft"(
    p_account_id,
    p_membership_id,
    p_tenant_id
  );

  RETURN v_result;
END
$function$;

ALTER FUNCTION public."marketplaceSellerRegisterDraft"(
  text,text,text,text
)
OWNER TO storvex_marketplace_seller_draft_owner;

REVOKE ALL ON FUNCTION
  public."marketplaceSellerRegisterDraft"(text,text,text,text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public."marketplaceSellerRegisterDraft"(text,text,text,text)
TO storvex_marketplace_seller_draft_http;

REVOKE EXECUTE ON FUNCTION
  public."marketplaceSellerRegisterDraft"(text,text,text)
FROM storvex_marketplace_seller_draft_http;

DO $verify$
BEGIN
  IF NOT has_function_privilege(
    'storvex_marketplace_seller_draft_http',
    'public."marketplaceSellerRegisterDraft"(text,text,text,text)',
    'EXECUTE'
  ) OR has_function_privilege(
    'storvex_marketplace_seller_draft_http',
    'public."marketplaceSellerRegisterDraft"(text,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'SESSION_BOUND_PRIVILEGES_INVALID';
  END IF;

  RAISE NOTICE 'PASS: Session-bound function executable';
  RAISE NOTICE 'PASS: Old three-argument API access revoked';
END
$verify$;

COMMIT;
