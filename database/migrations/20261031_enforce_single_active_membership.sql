-- Migration: Add partial unique index for single active membership per user per gym
-- Purpose: Protect against concurrent race conditions creating multiple active memberships.
-- Active membership condition: isExpired = false (with valid maxExpiryDate)

CREATE UNIQUE INDEX IF NOT EXISTS "uq_active_user_plan_per_gym"
ON "user_plans" ("userId", "gymId")
WHERE "isExpired" = false;
