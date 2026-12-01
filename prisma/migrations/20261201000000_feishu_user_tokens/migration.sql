-- CreateTable
CREATE TABLE "feishu_user_tokens" (
    "userId" TEXT NOT NULL,
    "openId" TEXT NOT NULL DEFAULT '',
    "accessTokenEnc" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshTokenEnc" TEXT,
    "refreshExpiresAt" TIMESTAMP(3),
    "scope" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feishu_user_tokens_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "feishu_user_tokens" ADD CONSTRAINT "feishu_user_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
