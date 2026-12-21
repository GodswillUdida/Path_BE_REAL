CREATE TYPE "TopicContentType" AS ENUM ('VIDEO', 'ARTICLE', 'FILE', 'URL', 'PDF');

ALTER TABLE "Topic"
  ADD COLUMN "contentType" "TopicContentType" NOT NULL DEFAULT 'VIDEO',
  ADD COLUMN "contentBody" TEXT,
  ADD COLUMN "contentUrl" TEXT;
