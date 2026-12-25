-- Additive only (F2): where a ticket's priority came from (prioritySource), a snapshot of the requester when the ticket was created (category, job title, area id and area name), and the initial and the final priority of each frozen SLA outcome. No backfill: every existing ticket stays 'default' with NULL snapshots, and every existing outcome keeps NULL priorities.
-- Safe on a large tickets table: ADD COLUMN with a constant default (and nullable columns) only changes the catalog (PostgreSQL 11+ keeps the default as the value of existing rows), so neither tickets nor ticketSlaOutcomes is rewritten; every constraint is NOT VALID, so it is enforced for new and changed rows without scanning the existing ones, which satisfy it by construction ('default' and NULL). No index and no foreign key: requesterAreaId is a historical snapshot (areas are archived, never deleted, and their name is copied beside it), so nothing locks or scans memberAreas.
ALTER TABLE tickets ADD COLUMN "prioritySource" text NOT NULL DEFAULT 'default', ADD COLUMN "requesterTier" text, ADD COLUMN "requesterJobTitle" text, ADD COLUMN "requesterAreaId" text, ADD COLUMN "requesterAreaName" text;
--> statement-breakpoint
ALTER TABLE tickets ADD CONSTRAINT tickets_priority_source CHECK ("prioritySource" IN ('default','tier','manual')) NOT VALID;
--> statement-breakpoint
ALTER TABLE tickets ADD CONSTRAINT tickets_requester_tier CHECK ("requesterTier" IN ('low','normal','high')) NOT VALID;
--> statement-breakpoint
-- The priority when the ticket was created and the one in force when it was resolved: a priority lowered before resolving stays visible (F2, «SLA manipulable»).
ALTER TABLE "ticketSlaOutcomes" ADD COLUMN "initialPriority" text, ADD COLUMN "finalPriority" text;
--> statement-breakpoint
ALTER TABLE "ticketSlaOutcomes" ADD CONSTRAINT ticket_sla_outcomes_priorities CHECK ("initialPriority" IN ('low','normal','high','urgent') AND "finalPriority" IN ('low','normal','high','urgent')) NOT VALID;
