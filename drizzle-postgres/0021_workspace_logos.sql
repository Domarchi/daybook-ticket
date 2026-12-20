-- Additive only: the company's logo (marca por empresa, lib/brand-logo.ts). One row per workspace that uploaded one: a PNG, already resized in the browser, as base64 text with its size, dimensions and hash. A new empty table; nothing existing is touched and the code reads "no logo" until an administrator uploads it.
CREATE TABLE "workspaceLogos" (
 "ownerId" text PRIMARY KEY, data text NOT NULL, bytes integer NOT NULL, width integer NOT NULL, height integer NOT NULL,
 hash text NOT NULL, "updatedBy" text, "createdAt" text NOT NULL, "updatedAt" text NOT NULL
);
