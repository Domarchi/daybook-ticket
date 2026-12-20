-- Additive only: comunicados del Centro de control (lib/control-campaigns.ts). Three new empty tables; nothing existing is touched. Without them the code answers «Los comunicados todavía no están disponibles» and sends nothing.
CREATE TABLE "controlCampaigns" (
 id text PRIMARY KEY, "ownerId" text NOT NULL, kind text NOT NULL, subject text NOT NULL, body text NOT NULL,
 "shortText" text NOT NULL, audience text NOT NULL, "sendMail" boolean NOT NULL, "sendPortal" boolean NOT NULL,
 "sendPush" boolean NOT NULL, status text NOT NULL, "scheduledAt" text NOT NULL, "portalUntil" text, "startedAt" text,
 "finishedAt" text, "failureCode" text, "recipientCount" integer NOT NULL DEFAULT 0, "createdBy" text, "createdAt" text NOT NULL,
 "updatedAt" text NOT NULL,
 CONSTRAINT control_campaign_kind CHECK (kind IN ('service','info')),
 CONSTRAINT control_campaign_status CHECK (status IN ('scheduled','sending','sent','cancelled','failed'))
);
--> statement-breakpoint
CREATE INDEX control_campaigns_due ON "controlCampaigns" ("ownerId", status, "scheduledAt");
--> statement-breakpoint
CREATE TABLE "controlCampaignRecipients" (
 "campaignId" text NOT NULL, "ownerId" text NOT NULL, "memberId" text NOT NULL, "mailOutboxId" text,
 "portalSeenAt" text, "portalDismissedAt" text, "createdAt" text NOT NULL,
 PRIMARY KEY ("campaignId", "memberId")
);
--> statement-breakpoint
CREATE INDEX control_campaign_recipients_member ON "controlCampaignRecipients" ("ownerId", "memberId");
--> statement-breakpoint
CREATE TABLE "communicationOptOuts" (
 "ownerId" text NOT NULL, "memberId" text NOT NULL, "optedOutAt" text NOT NULL,
 PRIMARY KEY ("ownerId", "memberId")
);
