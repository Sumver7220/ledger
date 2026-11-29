-- 旅行支出的商家，同步到兩邊帳本的紀錄。
ALTER TABLE "trip_expenses" ADD COLUMN "merchant" VARCHAR(120);
