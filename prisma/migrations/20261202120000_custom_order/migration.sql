-- 分類、付款來源與付款方式可由使用者排序；既有資料先依名稱編號，維持目前看到的順序。
ALTER TABLE "categories" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "payment_sources" ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ledgers" ADD COLUMN "payment_method_order" "payment_method"[] NOT NULL DEFAULT ARRAY[]::"payment_method"[];

UPDATE "categories" AS c SET "sort_order" = ranked.position
FROM (
  SELECT "category_id", ROW_NUMBER() OVER (PARTITION BY "ledger_id", "kind", "parent_category_id" ORDER BY "name", "created_at") - 1 AS position
  FROM "categories"
) AS ranked
WHERE c."category_id" = ranked."category_id";

UPDATE "payment_sources" AS p SET "sort_order" = ranked.position
FROM (
  SELECT "payment_source_id", ROW_NUMBER() OVER (PARTITION BY "ledger_id" ORDER BY "name", "created_at") - 1 AS position
  FROM "payment_sources"
) AS ranked
WHERE p."payment_source_id" = ranked."payment_source_id";
