-- Additive only (F1): the category (userTier), job title and area of a person, and the per-workspace area catalog. No backfill: every existing person stays «normal», without job title or area.
-- Safe on a large members table: ADD COLUMN with a constant default (and nullable columns) only changes the catalog (PostgreSQL 11+ keeps the default as the value of existing rows), so members is not rewritten; every constraint on members is NOT VALID, so it is enforced for new and changed rows without scanning the existing ones, which satisfy it by construction ('normal' and NULL). No index is built on members. memberAreas is new and empty.
CREATE TABLE "memberAreas" (
 id text PRIMARY KEY, "ownerId" text NOT NULL REFERENCES organizations("ownerId"), name text NOT NULL,
 archived boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 0, "createdAt" text NOT NULL, "updatedAt" text NOT NULL,
 CONSTRAINT member_areas_id_owner UNIQUE (id, "ownerId"),
 CONSTRAINT member_areas_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
 CONSTRAINT member_areas_version CHECK (version >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX member_areas_active_name ON "memberAreas" ("ownerId", lower(name)) WHERE NOT archived;
--> statement-breakpoint
CREATE INDEX member_areas_owner ON "memberAreas" ("ownerId", archived, name, id);
--> statement-breakpoint
ALTER TABLE members ADD COLUMN "userTier" text NOT NULL DEFAULT 'normal', ADD COLUMN "jobTitle" text, ADD COLUMN "areaId" text;
--> statement-breakpoint
ALTER TABLE members ADD CONSTRAINT members_user_tier CHECK ("userTier" IN ('low','normal','high')) NOT VALID;
--> statement-breakpoint
ALTER TABLE members ADD CONSTRAINT members_job_title_length CHECK (char_length("jobTitle") <= 160) NOT VALID;
--> statement-breakpoint
-- A person can only point at an area of their own workspace, even with a bug in the code (MATCH SIMPLE: no area, no check).
ALTER TABLE members ADD CONSTRAINT members_area_owner FOREIGN KEY ("areaId", "ownerId") REFERENCES "memberAreas" (id, "ownerId") NOT VALID;
--> statement-breakpoint
-- The old and the new value of an audited change (F1: category, job title and area). Nullable: earlier rows have none.
ALTER TABLE "securityAudit" ADD COLUMN "detailJson" text;
