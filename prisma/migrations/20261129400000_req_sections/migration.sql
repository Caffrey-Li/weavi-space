-- 需求资料按版本管理：同一需求同一类资料按创建顺序编号
ALTER TABLE "requirement_artifacts" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
UPDATE "requirement_artifacts" a SET "version" = s.rn
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "requirementId", "kind" ORDER BY "createdAt", "id") AS rn FROM "requirement_artifacts") s
WHERE a."id" = s."id";

-- 任务实际开始时间（计划与实际对照）；已完成的旧任务没有记录，保持空
ALTER TABLE "requirement_tasks" ADD COLUMN "startedAt" TIMESTAMP(3);
