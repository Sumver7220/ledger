-- 互相查看帳本：配對邀請碼與配對。
-- CreateTable
CREATE TABLE "partner_invites" (
    "partner_invite_id" UUID NOT NULL,
    "sequence" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "used_by_user_id" TEXT,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "partner_invites_pkey" PRIMARY KEY ("partner_invite_id")
);

-- CreateTable
CREATE TABLE "partner_pairs" (
    "partner_pair_id" UUID NOT NULL,
    "user_a_id" TEXT NOT NULL,
    "user_b_id" TEXT NOT NULL,
    "paired_at" TIMESTAMPTZ(6) NOT NULL,
    "unpaired_at" TIMESTAMPTZ(6),

    CONSTRAINT "partner_pairs_pkey" PRIMARY KEY ("partner_pair_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "partner_invites_sequence_key" ON "partner_invites"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "partner_invites_code_key" ON "partner_invites"("code");

-- CreateIndex
CREATE INDEX "partner_invites_created_by_user_id_idx" ON "partner_invites"("created_by_user_id");

-- CreateIndex
CREATE INDEX "partner_pairs_user_a_id_idx" ON "partner_pairs"("user_a_id");

-- CreateIndex
CREATE INDEX "partner_pairs_user_b_id_idx" ON "partner_pairs"("user_b_id");

-- AddForeignKey
ALTER TABLE "partner_invites" ADD CONSTRAINT "partner_invites_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_invites" ADD CONSTRAINT "partner_invites_used_by_user_id_fkey" FOREIGN KEY ("used_by_user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_pairs" ADD CONSTRAINT "partner_pairs_user_a_id_fkey" FOREIGN KEY ("user_a_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_pairs" ADD CONSTRAINT "partner_pairs_user_b_id_fkey" FOREIGN KEY ("user_b_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 配對兩人依位元組順序（COLLATE "C"，與 JavaScript 字串排序一致）存放；每人在每一欄最多一組未解除的配對（跨欄的唯一由配對交易鎖住兩人的 user 列保證）。
ALTER TABLE "partner_pairs" ADD CONSTRAINT "partner_pairs_ordered_check" CHECK ("user_a_id" COLLATE "C" < "user_b_id" COLLATE "C");
CREATE UNIQUE INDEX "partner_pairs_active_user_a_key" ON "partner_pairs"("user_a_id") WHERE "unpaired_at" IS NULL;
CREATE UNIQUE INDEX "partner_pairs_active_user_b_key" ON "partner_pairs"("user_b_id") WHERE "unpaired_at" IS NULL;
