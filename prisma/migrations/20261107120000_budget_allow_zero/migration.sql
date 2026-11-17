-- 003-zero-budget：支出預算可設為 0（代表本月不該花），NULL 或沒有列才是未設定。
ALTER TABLE "monthly_budgets" DROP CONSTRAINT "ck_monthly_budgets_total";
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "ck_monthly_budgets_total" CHECK (total_budget IS NULL OR total_budget >= 0);

ALTER TABLE "category_budgets" DROP CONSTRAINT "ck_category_budgets_amount";
ALTER TABLE "category_budgets" ADD CONSTRAINT "ck_category_budgets_amount" CHECK (amount >= 0);
