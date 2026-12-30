CREATE TABLE "TripIdea" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "authorId" TEXT,
    "text" TEXT NOT NULL,
    "url" TEXT,
    "comment" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "placeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TripIdea_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "IdeaVote" (
    "ideaId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    CONSTRAINT "IdeaVote_pkey" PRIMARY KEY ("ideaId", "memberId")
);

CREATE UNIQUE INDEX "TripIdea_placeId_key" ON "TripIdea"("placeId");
CREATE UNIQUE INDEX "TripIdea_tripId_dedupeKey_key" ON "TripIdea"("tripId", "dedupeKey");
CREATE INDEX "TripIdea_authorId_idx" ON "TripIdea"("authorId");
CREATE INDEX "IdeaVote_memberId_idx" ON "IdeaVote"("memberId");

ALTER TABLE "TripIdea" ADD CONSTRAINT "TripIdea_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TripIdea" ADD CONSTRAINT "TripIdea_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TripIdea" ADD CONSTRAINT "TripIdea_placeId_fkey" FOREIGN KEY ("placeId") REFERENCES "Place"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "IdeaVote" ADD CONSTRAINT "IdeaVote_ideaId_fkey" FOREIGN KEY ("ideaId") REFERENCES "TripIdea"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IdeaVote" ADD CONSTRAINT "IdeaVote_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TripMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
