-- 子類別：分類可掛在同一本帳本的另一個分類底下（只有一層）。
ALTER TABLE "categories" ADD COLUMN "parent_category_id" UUID;

-- CreateIndex
CREATE INDEX "categories_ledger_id_parent_category_id_idx" ON "categories"("ledger_id", "parent_category_id");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_ledger_id_parent_category_id_fkey" FOREIGN KEY ("ledger_id", "parent_category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
