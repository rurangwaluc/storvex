-- STAGED ONLY. NOT EXECUTED BY INSTALLER. Review with schema drift and migration order.
-- Adding a PostgreSQL enum value is not payment authorization.
ALTER TYPE "MarketplaceRequestPaymentMethod" ADD VALUE IF NOT EXISTS 'FLUTTERWAVE_ONLINE';
-- NO FINANCIAL FUNCTION CHANGES. A separate reviewed migration must implement
-- authoritative online eligibility in the actual restricted M6 writer/reader,
-- and must preserve the signed 3% policy and all isolation guards.
