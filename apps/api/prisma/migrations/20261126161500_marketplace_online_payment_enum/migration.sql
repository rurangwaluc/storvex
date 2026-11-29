-- Durable equivalent of the isolated M6 enum repair.
ALTER TYPE public."MarketplaceRequestPaymentMethod" ADD VALUE IF NOT EXISTS 'FLUTTERWAVE_ONLINE';
