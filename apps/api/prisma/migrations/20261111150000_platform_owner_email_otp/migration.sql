-- Platform owner login only; no public enrollment or modification to platform_users.
CREATE TABLE public."PlatformOwnerOtpChallenge" (
 "id" text PRIMARY KEY,
 "platformUserId" text NOT NULL REFERENCES public.platform_users(id) ON DELETE CASCADE,
 "email" text NOT NULL,
 "codeHash" text NOT NULL,
 "expiresAt" timestamptz NOT NULL,
 "resendAfter" timestamptz NOT NULL,
 "attempts" integer NOT NULL DEFAULT 0,
 "consumedAt" timestamptz,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT "PlatformOwnerOtpChallenge_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5)
);
CREATE INDEX "PlatformOwnerOtpChallenge_user_idx" ON public."PlatformOwnerOtpChallenge" ("platformUserId", "createdAt" DESC);
CREATE INDEX "PlatformOwnerOtpChallenge_expiry_idx" ON public."PlatformOwnerOtpChallenge" ("expiresAt");
CREATE TABLE public."PlatformOwnerOtpThrottle" (
 "keyHash" text PRIMARY KEY,
 "windowStart" timestamptz NOT NULL,
 "requests" integer NOT NULL DEFAULT 0
);
REVOKE ALL ON TABLE public."PlatformOwnerOtpChallenge", public."PlatformOwnerOtpThrottle" FROM PUBLIC;
