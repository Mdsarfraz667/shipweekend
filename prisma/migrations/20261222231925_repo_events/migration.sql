-- CreateEnum
CREATE TYPE "RepoEventType" AS ENUM ('PING', 'PUSH', 'PULL_REQUEST_OPENED', 'PULL_REQUEST_MERGED', 'PULL_REQUEST_CLOSED');

-- CreateTable
CREATE TABLE "RepoEvent" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "type" "RepoEventType" NOT NULL,
    "actorLogin" TEXT NOT NULL,
    "branch" TEXT,
    "commitCount" INTEGER,
    "commitMessage" TEXT,
    "prNumber" INTEGER,
    "prTitle" TEXT,
    "url" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepoEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepoEvent_teamId_occurredAt_idx" ON "RepoEvent"("teamId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "RepoEvent_deliveryId_teamId_key" ON "RepoEvent"("deliveryId", "teamId");

-- AddForeignKey
ALTER TABLE "RepoEvent" ADD CONSTRAINT "RepoEvent_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written backstops (Prisma cannot express CHECKs). The service already enforces these.
ALTER TABLE "RepoEvent" ADD CONSTRAINT "RepoEvent_commitCount_check" CHECK ("commitCount" IS NULL OR "commitCount" >= 0);
ALTER TABLE "RepoEvent" ADD CONSTRAINT "RepoEvent_prNumber_check" CHECK ("prNumber" IS NULL OR "prNumber" > 0);
ALTER TABLE "RepoEvent" ADD CONSTRAINT "RepoEvent_url_check" CHECK ("url" IS NULL OR "url" LIKE 'https://github.com/%');
