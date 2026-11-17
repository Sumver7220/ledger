-- 收支的商家（選填）；只有一般收入與一般支出有商家。
-- AlterTable
ALTER TABLE "transactions" ADD COLUMN "merchant" VARCHAR(120);
