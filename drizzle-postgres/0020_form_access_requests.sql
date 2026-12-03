-- Additive only: registration by form (lib/access-request-model.ts). accessRequestIntake holds one row per workspace with the hash of the form key and whether answers are received (off by default); accessRequests keeps each form answer that reached Daybook and the administrator's decision. Both start empty and nothing reads them until the code that writes them is deployed.
CREATE TABLE "accessRequestIntake" (
 "ownerId" text PRIMARY KEY, "organizationId" text NOT NULL, mode text NOT NULL DEFAULT 'off', "keyHash" text, "keyHint" text,
 "keyCreatedAt" text, "connectedBy" text, "createdAt" text NOT NULL, "updatedAt" text NOT NULL,
 CONSTRAINT access_request_intake_mode CHECK (mode IN ('off', 'on'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX access_request_intake_key ON "accessRequestIntake" ("keyHash");
--> statement-breakpoint
CREATE TABLE "accessRequests" (
 id text PRIMARY KEY, "ownerId" text NOT NULL, "organizationId" text NOT NULL, source text NOT NULL, "externalId" text NOT NULL,
 name text NOT NULL, email text, phone text, "jobTitle" text, "workType" text, "companyName" text, "companyId" text, status text NOT NULL,
 "memberId" text, "submittedAt" text, "decidedBy" text, "decidedAt" text, version integer NOT NULL DEFAULT 0, "createdAt" text NOT NULL,
 "updatedAt" text NOT NULL,
 CONSTRAINT access_requests_status CHECK (status IN ('pending', 'approved', 'invited', 'not_ticket', 'already_member'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX access_requests_owner_external ON "accessRequests" ("ownerId", source, "externalId");
--> statement-breakpoint
CREATE INDEX access_requests_owner_status ON "accessRequests" ("ownerId", status, "createdAt");
