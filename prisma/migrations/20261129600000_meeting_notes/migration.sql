-- CreateTable
CREATE TABLE "meeting_notes" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "url" TEXT,
    "attachmentId" TEXT,
    "durationSec" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "transcript" TEXT,
    "analysis" JSONB,
    "requirementId" TEXT,
    "projectId" TEXT,
    "docPageId" TEXT,
    "createdById" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "meeting_notes_createdById_createdAt_idx" ON "meeting_notes"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "meeting_notes_projectId_idx" ON "meeting_notes"("projectId");

-- CreateIndex
CREATE INDEX "meeting_notes_requirementId_idx" ON "meeting_notes"("requirementId");
