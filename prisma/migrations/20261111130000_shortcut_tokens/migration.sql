-- iPhone 捷徑：來源標記 shortcut 與設定碼（只存金鑰雜湊）。
-- AlterEnum
ALTER TYPE "entry_channel" ADD VALUE 'shortcut';

-- AlterEnum
ALTER TYPE "request_channel" ADD VALUE 'shortcut';

-- CreateTable
CREATE TABLE "shortcut_tokens" (
    "token_id" UUID NOT NULL,
    "sequence" SERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "last_used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "shortcut_tokens_pkey" PRIMARY KEY ("token_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shortcut_tokens_sequence_key" ON "shortcut_tokens"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "shortcut_tokens_token_hash_key" ON "shortcut_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "shortcut_tokens_user_id_idx" ON "shortcut_tokens"("user_id");

-- AddForeignKey
ALTER TABLE "shortcut_tokens" ADD CONSTRAINT "shortcut_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
