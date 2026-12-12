-- CreateTable
CREATE TABLE "OnlineTest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "token" VARCHAR(40) NOT NULL,
    "questions" JSONB NOT NULL,
    "count" INTEGER NOT NULL,
    "shuffleQuestions" BOOLEAN NOT NULL DEFAULT true,
    "shuffleOptions" BOOLEAN NOT NULL DEFAULT true,
    "timeLimitMin" INTEGER,
    "showAnswers" BOOLEAN NOT NULL DEFAULT true,
    "open" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnlineTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineAttempt" (
    "id" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "seed" INTEGER NOT NULL,
    "secretHash" VARCHAR(64) NOT NULL,
    "key" JSONB NOT NULL,
    "order" JSONB NOT NULL,
    "answers" JSONB,
    "score" INTEGER,
    "total" INTEGER NOT NULL,
    "late" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OnlineAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OnlineTest_token_key" ON "OnlineTest"("token");

-- CreateIndex
CREATE INDEX "OnlineTest_userId_createdAt_idx" ON "OnlineTest"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "OnlineAttempt_testId_startedAt_idx" ON "OnlineAttempt"("testId", "startedAt");

-- AddForeignKey
ALTER TABLE "OnlineTest" ADD CONSTRAINT "OnlineTest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineAttempt" ADD CONSTRAINT "OnlineAttempt_testId_fkey" FOREIGN KEY ("testId") REFERENCES "OnlineTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
