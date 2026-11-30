-- CreateTable
CREATE TABLE "doc_share_links" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doc_share_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "doc_share_links_tokenHash_key" ON "doc_share_links"("tokenHash");

-- CreateIndex
CREATE INDEX "doc_share_links_pageId_idx" ON "doc_share_links"("pageId");

-- AddForeignKey
ALTER TABLE "doc_share_links" ADD CONSTRAINT "doc_share_links_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "doc_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

