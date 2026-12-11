-- Existing rows get 0. Current JWTs that omit the claim are treated as version 0
-- and stay valid until the next password or role change.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
