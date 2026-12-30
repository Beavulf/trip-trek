CREATE TABLE "UserTotp" (
    "userId" TEXT NOT NULL,
    "secretBox" TEXT NOT NULL,
    "enabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastStep" INTEGER,
    "recoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "revision" TEXT NOT NULL,
    CONSTRAINT "UserTotp_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserTotp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
