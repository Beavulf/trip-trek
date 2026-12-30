ALTER TABLE "Place"
    ADD COLUMN "startMinute" SMALLINT,
    ADD COLUMN "durationMin" SMALLINT,
    ADD COLUMN "travelMin" SMALLINT,
    ADD COLUMN "fixed" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "Place_startMinute_range" CHECK ("startMinute" BETWEEN 0 AND 1439),
    ADD CONSTRAINT "Place_durationMin_range" CHECK ("durationMin" BETWEEN 1 AND 1440),
    ADD CONSTRAINT "Place_travelMin_range" CHECK ("travelMin" BETWEEN 0 AND 1440),
    ADD CONSTRAINT "Place_fixed_start" CHECK (NOT "fixed" OR "startMinute" IS NOT NULL);
