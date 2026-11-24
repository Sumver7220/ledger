-- 固定支出可選每月多天或指定日期。舊的單一扣款日轉成只有一天的陣列。
CREATE TYPE "plan_schedule" AS ENUM ('monthly', 'dates');

ALTER TABLE "plans" ADD COLUMN "schedule" "plan_schedule" NOT NULL DEFAULT 'monthly';
ALTER TABLE "plans" ADD COLUMN "days_of_month" INTEGER[];
UPDATE "plans" SET "days_of_month" = ARRAY["day_of_month"];
ALTER TABLE "plans" ALTER COLUMN "days_of_month" SET NOT NULL;
ALTER TABLE "plans" DROP COLUMN "day_of_month";
