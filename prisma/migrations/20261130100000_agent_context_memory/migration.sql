-- AlterTable
ALTER TABLE "agent_tasks" ADD COLUMN     "compactions" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "plan" JSONB;

-- CreateTable
CREATE TABLE "agent_memories" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "userId" TEXT,
    "projectId" TEXT,
    "enterpriseId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'preference',
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sourceTaskId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_memories_scope_userId_enabled_idx" ON "agent_memories"("scope", "userId", "enabled");

-- CreateIndex
CREATE INDEX "agent_memories_scope_projectId_enabled_idx" ON "agent_memories"("scope", "projectId", "enabled");

-- CreateIndex
CREATE INDEX "agent_memories_scope_enterpriseId_enabled_idx" ON "agent_memories"("scope", "enterpriseId", "enabled");
