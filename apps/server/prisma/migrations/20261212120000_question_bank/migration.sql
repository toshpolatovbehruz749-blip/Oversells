-- CreateTable
CREATE TABLE "BankQuestion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "topic" VARCHAR(120) NOT NULL DEFAULT '',
    "grade" INTEGER,
    "difficulty" INTEGER,
    "options" INTEGER NOT NULL,
    "hasParams" BOOLEAN NOT NULL DEFAULT false,
    "hash" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BankQuestion_userId_topic_idx" ON "BankQuestion"("userId", "topic");

-- CreateIndex
CREATE UNIQUE INDEX "BankQuestion_userId_hash_key" ON "BankQuestion"("userId", "hash");

-- AddForeignKey
ALTER TABLE "BankQuestion" ADD CONSTRAINT "BankQuestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
