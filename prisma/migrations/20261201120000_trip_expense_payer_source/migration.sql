-- 旅行支出的付款來源改為屬於付款的人的帳本（可能是同行的人），外鍵只指到付款來源本身。
ALTER TABLE "trip_expenses" DROP CONSTRAINT "trip_expenses_owner_ledger_id_payment_source_id_fkey";
ALTER TABLE "trip_expenses" ADD CONSTRAINT "trip_expenses_payment_source_id_fkey" FOREIGN KEY ("payment_source_id") REFERENCES "payment_sources"("payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
