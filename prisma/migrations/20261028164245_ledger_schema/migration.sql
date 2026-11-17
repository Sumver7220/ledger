-- CreateEnum
CREATE TYPE "category_kind" AS ENUM ('income', 'expense');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('cash', 'credit_card', 'line_pay', 'bank_transfer', 'other');

-- CreateEnum
CREATE TYPE "payment_source_type" AS ENUM ('cash', 'credit_card', 'bank_account', 'e_wallet', 'other');

-- CreateEnum
CREATE TYPE "transaction_kind" AS ENUM ('income', 'expense', 'split_payment', 'paid_by_other');

-- CreateEnum
CREATE TYPE "entry_channel" AS ENUM ('web', 'line', 'csv', 'fixed_plan', 'installment_plan', 'data_import');

-- CreateEnum
CREATE TYPE "debt_direction" AS ENUM ('lent', 'borrowed', 'advanced', 'paid_by_other', 'refund_payable');

-- CreateEnum
CREATE TYPE "plan_kind" AS ENUM ('fixed', 'installment');

-- CreateEnum
CREATE TYPE "plan_status" AS ENUM ('active', 'paused', 'ended');

-- CreateEnum
CREATE TYPE "period_status" AS ENUM ('pending', 'posted', 'skipped');

-- CreateEnum
CREATE TYPE "period_posting_method" AS ENUM ('transaction', 'carried_over');

-- CreateEnum
CREATE TYPE "statement_import_status" AS ENUM ('previewing', 'confirmed');

-- CreateEnum
CREATE TYPE "statement_row_nature" AS ENUM ('charge', 'refund');

-- CreateEnum
CREATE TYPE "statement_row_status" AS ENUM ('pending', 'suspected_match', 'linked', 'backfilled', 'ignored', 'refund_pending', 'refund_resolved', 'unprocessable', 'duplicate');

-- CreateEnum
CREATE TYPE "data_import_kind" AS ENUM ('prototype', 'full_backup');

-- CreateEnum
CREATE TYPE "data_import_status" AS ENUM ('previewing', 'cancelled', 'rejected', 'completed');

-- CreateEnum
CREATE TYPE "request_channel" AS ENUM ('web', 'line');

-- CreateTable
CREATE TABLE "ledgers" (
    "ledger_id" UUID NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "default_category_id" UUID,
    "default_payment_method" "payment_method",
    "default_payment_source_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledgers_pkey" PRIMARY KEY ("ledger_id")
);

-- CreateTable
CREATE TABLE "categories" (
    "category_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "kind" "category_kind" NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("category_id")
);

-- CreateTable
CREATE TABLE "payment_sources" (
    "payment_source_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "source_type" "payment_source_type" NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_sources_pkey" PRIMARY KEY ("payment_source_id")
);

-- CreateTable
CREATE TABLE "counterparties" (
    "counterparty_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "counterparties_pkey" PRIMARY KEY ("counterparty_id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "transaction_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "kind" "transaction_kind" NOT NULL,
    "transaction_date" DATE NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category_id" UUID,
    "payment_method" "payment_method",
    "payment_source_id" UUID,
    "note" VARCHAR(500),
    "amount" INTEGER NOT NULL,
    "payment_total" INTEGER,
    "created_via" "entry_channel" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("transaction_id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "refund_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "refund_date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "self_amount" INTEGER NOT NULL,
    "created_via" "entry_channel" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("refund_id")
);

-- CreateTable
CREATE TABLE "refund_allocations" (
    "allocation_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "debt_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "offset_amount" INTEGER NOT NULL,
    "overpaid_debt_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_allocations_pkey" PRIMARY KEY ("allocation_id")
);

-- CreateTable
CREATE TABLE "debts" (
    "debt_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "counterparty_id" UUID NOT NULL,
    "direction" "debt_direction" NOT NULL,
    "original_amount" INTEGER NOT NULL,
    "occurred_on" DATE NOT NULL,
    "due_on" DATE,
    "description" VARCHAR(200),
    "source_transaction_id" UUID,
    "source_refund_id" UUID,
    "created_via" "entry_channel" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "debts_pkey" PRIMARY KEY ("debt_id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "settlement_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "debt_id" UUID NOT NULL,
    "settled_on" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "created_via" "entry_channel" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("settlement_id")
);

-- CreateTable
CREATE TABLE "monthly_budgets" (
    "budget_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "total_budget" INTEGER,
    "expected_income" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "monthly_budgets_pkey" PRIMARY KEY ("budget_id")
);

-- CreateTable
CREATE TABLE "category_budgets" (
    "category_budget_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "category_budgets_pkey" PRIMARY KEY ("category_budget_id")
);

-- CreateTable
CREATE TABLE "plans" (
    "plan_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "kind" "plan_kind" NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "category_id" UUID NOT NULL,
    "payment_source_id" UUID NOT NULL,
    "payment_method" "payment_method",
    "status" "plan_status" NOT NULL,
    "day_of_month" INTEGER NOT NULL,
    "start_month" DATE NOT NULL,
    "end_month" DATE,
    "planned_amount" INTEGER,
    "total_amount" INTEGER,
    "total_periods" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("plan_id")
);

-- CreateTable
CREATE TABLE "plan_status_changes" (
    "change_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "plan_status" NOT NULL,
    "effective_month" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_status_changes_pkey" PRIMARY KEY ("change_id")
);

-- CreateTable
CREATE TABLE "plan_periods" (
    "period_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "period_month" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "planned_amount" INTEGER NOT NULL,
    "status" "period_status" NOT NULL,
    "posting_method" "period_posting_method",
    "transaction_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "plan_periods_pkey" PRIMARY KEY ("period_id")
);

-- CreateTable
CREATE TABLE "statement_imports" (
    "batch_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "payment_source_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "file_fingerprint" CHAR(64) NOT NULL,
    "raw_content" TEXT NOT NULL,
    "detected_columns" JSONB NOT NULL,
    "column_mapping" JSONB NOT NULL,
    "status" "statement_import_status" NOT NULL,
    "row_count" INTEGER NOT NULL,
    "date_from" DATE,
    "date_to" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(6),

    CONSTRAINT "statement_imports_pkey" PRIMARY KEY ("batch_id")
);

-- CreateTable
CREATE TABLE "statement_import_rows" (
    "row_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "payment_source_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "row_key" VARCHAR(80) NOT NULL,
    "raw_cells" JSONB NOT NULL,
    "transaction_date" DATE,
    "amount" INTEGER,
    "nature" "statement_row_nature",
    "description" TEXT NOT NULL,
    "status" "statement_row_status" NOT NULL,
    "reason" TEXT,
    "is_effective" BOOLEAN NOT NULL DEFAULT false,
    "duplicate_of_row_id" UUID,
    "transaction_id" UUID,
    "refund_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "statement_import_rows_pkey" PRIMARY KEY ("row_id")
);

-- CreateTable
CREATE TABLE "data_imports" (
    "import_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "kind" "data_import_kind" NOT NULL,
    "status" "data_import_status" NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "source_fingerprint" CHAR(64) NOT NULL,
    "original_content" JSONB NOT NULL,
    "preview" JSONB NOT NULL,
    "choices" JSONB NOT NULL DEFAULT '{}',
    "rejection_reasons" JSONB,
    "diff_report" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "data_imports_pkey" PRIMARY KEY ("import_id")
);

-- CreateTable
CREATE TABLE "data_import_mappings" (
    "mapping_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "legacy_key" VARCHAR(80) NOT NULL,
    "target_type" VARCHAR(40) NOT NULL,
    "target_id" UUID NOT NULL,

    CONSTRAINT "data_import_mappings_pkey" PRIMARY KEY ("mapping_id")
);

-- CreateTable
CREATE TABLE "source_event_receipts" (
    "receipt_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "channel" "request_channel" NOT NULL,
    "event_key" VARCHAR(200) NOT NULL,
    "operation" VARCHAR(80) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "target_type" VARCHAR(40),
    "target_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_event_receipts_pkey" PRIMARY KEY ("receipt_id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "audit_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "actor_user_id" TEXT NOT NULL,
    "channel" "entry_channel" NOT NULL,
    "operation" VARCHAR(80) NOT NULL,
    "target_type" VARCHAR(40) NOT NULL,
    "target_id" UUID NOT NULL,
    "target_version" INTEGER,
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("audit_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledgers_owner_user_id_key" ON "ledgers"("owner_user_id");

-- CreateIndex
CREATE INDEX "categories_ledger_id_kind_idx" ON "categories"("ledger_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "categories_ledger_id_category_id_key" ON "categories"("ledger_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_sources_ledger_id_payment_source_id_key" ON "payment_sources"("ledger_id", "payment_source_id");

-- CreateIndex
CREATE INDEX "counterparties_ledger_id_name_idx" ON "counterparties"("ledger_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "counterparties_ledger_id_counterparty_id_key" ON "counterparties"("ledger_id", "counterparty_id");

-- CreateIndex
CREATE INDEX "transactions_ledger_id_transaction_date_idx" ON "transactions"("ledger_id", "transaction_date");

-- CreateIndex
CREATE INDEX "transactions_ledger_id_category_id_idx" ON "transactions"("ledger_id", "category_id");

-- CreateIndex
CREATE INDEX "transactions_ledger_id_payment_source_id_idx" ON "transactions"("ledger_id", "payment_source_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_ledger_id_transaction_id_key" ON "transactions"("ledger_id", "transaction_id");

-- CreateIndex
CREATE INDEX "refunds_ledger_id_transaction_id_idx" ON "refunds"("ledger_id", "transaction_id");

-- CreateIndex
CREATE INDEX "refunds_ledger_id_refund_date_idx" ON "refunds"("ledger_id", "refund_date");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_ledger_id_refund_id_key" ON "refunds"("ledger_id", "refund_id");

-- CreateIndex
CREATE UNIQUE INDEX "refund_allocations_overpaid_debt_id_key" ON "refund_allocations"("overpaid_debt_id");

-- CreateIndex
CREATE INDEX "refund_allocations_ledger_id_debt_id_idx" ON "refund_allocations"("ledger_id", "debt_id");

-- CreateIndex
CREATE UNIQUE INDEX "refund_allocations_refund_id_debt_id_key" ON "refund_allocations"("refund_id", "debt_id");

-- CreateIndex
CREATE INDEX "debts_ledger_id_counterparty_id_idx" ON "debts"("ledger_id", "counterparty_id");

-- CreateIndex
CREATE INDEX "debts_ledger_id_direction_due_on_idx" ON "debts"("ledger_id", "direction", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "debts_ledger_id_debt_id_key" ON "debts"("ledger_id", "debt_id");

-- CreateIndex
CREATE UNIQUE INDEX "debts_source_transaction_id_counterparty_id_key" ON "debts"("source_transaction_id", "counterparty_id");

-- CreateIndex
CREATE UNIQUE INDEX "debts_source_refund_id_counterparty_id_key" ON "debts"("source_refund_id", "counterparty_id");

-- CreateIndex
CREATE INDEX "settlements_ledger_id_debt_id_settled_on_idx" ON "settlements"("ledger_id", "debt_id", "settled_on");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_budgets_ledger_id_month_key" ON "monthly_budgets"("ledger_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_budgets_ledger_id_budget_id_key" ON "monthly_budgets"("ledger_id", "budget_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_budgets_budget_id_category_id_key" ON "category_budgets"("budget_id", "category_id");

-- CreateIndex
CREATE INDEX "plans_ledger_id_status_idx" ON "plans"("ledger_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "plans_ledger_id_plan_id_key" ON "plans"("ledger_id", "plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_status_changes_plan_id_effective_month_key" ON "plan_status_changes"("plan_id", "effective_month");

-- CreateIndex
CREATE UNIQUE INDEX "plan_periods_transaction_id_key" ON "plan_periods"("transaction_id");

-- CreateIndex
CREATE INDEX "plan_periods_ledger_id_period_month_status_idx" ON "plan_periods"("ledger_id", "period_month", "status");

-- CreateIndex
CREATE UNIQUE INDEX "plan_periods_plan_id_sequence_key" ON "plan_periods"("plan_id", "sequence");

-- CreateIndex
CREATE INDEX "statement_imports_ledger_id_payment_source_id_created_at_idx" ON "statement_imports"("ledger_id", "payment_source_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "statement_imports_ledger_id_batch_id_key" ON "statement_imports"("ledger_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_imports_ledger_id_batch_id_payment_source_id_key" ON "statement_imports"("ledger_id", "batch_id", "payment_source_id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_import_rows_transaction_id_key" ON "statement_import_rows"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_import_rows_refund_id_key" ON "statement_import_rows"("refund_id");

-- CreateIndex
CREATE INDEX "statement_import_rows_ledger_id_status_idx" ON "statement_import_rows"("ledger_id", "status");

-- CreateIndex
CREATE INDEX "statement_import_rows_ledger_id_payment_source_id_row_key_idx" ON "statement_import_rows"("ledger_id", "payment_source_id", "row_key");

-- CreateIndex
CREATE UNIQUE INDEX "statement_import_rows_batch_id_row_number_key" ON "statement_import_rows"("batch_id", "row_number");

-- CreateIndex
CREATE INDEX "data_imports_ledger_id_source_fingerprint_idx" ON "data_imports"("ledger_id", "source_fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "data_imports_ledger_id_import_id_key" ON "data_imports"("ledger_id", "import_id");

-- CreateIndex
CREATE UNIQUE INDEX "data_import_mappings_import_id_legacy_key_target_type_key" ON "data_import_mappings"("import_id", "legacy_key", "target_type");

-- CreateIndex
CREATE UNIQUE INDEX "source_event_receipts_ledger_id_channel_event_key_key" ON "source_event_receipts"("ledger_id", "channel", "event_key");

-- CreateIndex
CREATE INDEX "audit_events_ledger_id_target_type_target_id_idx" ON "audit_events"("ledger_id", "target_type", "target_id");

-- CreateIndex
CREATE INDEX "audit_events_ledger_id_created_at_idx" ON "audit_events"("ledger_id", "created_at");

-- AddForeignKey
ALTER TABLE "ledgers" ADD CONSTRAINT "ledgers_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ledgers" ADD CONSTRAINT "ledgers_ledger_id_default_category_id_fkey" FOREIGN KEY ("ledger_id", "default_category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ledgers" ADD CONSTRAINT "ledgers_ledger_id_default_payment_source_id_fkey" FOREIGN KEY ("ledger_id", "default_payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payment_sources" ADD CONSTRAINT "payment_sources_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "counterparties" ADD CONSTRAINT "counterparties_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ledger_id_category_id_fkey" FOREIGN KEY ("ledger_id", "category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ledger_id_payment_source_id_fkey" FOREIGN KEY ("ledger_id", "payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_ledger_id_transaction_id_fkey" FOREIGN KEY ("ledger_id", "transaction_id") REFERENCES "transactions"("ledger_id", "transaction_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_ledger_id_refund_id_fkey" FOREIGN KEY ("ledger_id", "refund_id") REFERENCES "refunds"("ledger_id", "refund_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_ledger_id_debt_id_fkey" FOREIGN KEY ("ledger_id", "debt_id") REFERENCES "debts"("ledger_id", "debt_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "refund_allocations" ADD CONSTRAINT "refund_allocations_ledger_id_overpaid_debt_id_fkey" FOREIGN KEY ("ledger_id", "overpaid_debt_id") REFERENCES "debts"("ledger_id", "debt_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_ledger_id_counterparty_id_fkey" FOREIGN KEY ("ledger_id", "counterparty_id") REFERENCES "counterparties"("ledger_id", "counterparty_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_ledger_id_source_transaction_id_fkey" FOREIGN KEY ("ledger_id", "source_transaction_id") REFERENCES "transactions"("ledger_id", "transaction_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_ledger_id_source_refund_id_fkey" FOREIGN KEY ("ledger_id", "source_refund_id") REFERENCES "refunds"("ledger_id", "refund_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_ledger_id_debt_id_fkey" FOREIGN KEY ("ledger_id", "debt_id") REFERENCES "debts"("ledger_id", "debt_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "category_budgets" ADD CONSTRAINT "category_budgets_ledger_id_budget_id_fkey" FOREIGN KEY ("ledger_id", "budget_id") REFERENCES "monthly_budgets"("ledger_id", "budget_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "category_budgets" ADD CONSTRAINT "category_budgets_ledger_id_category_id_fkey" FOREIGN KEY ("ledger_id", "category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_ledger_id_category_id_fkey" FOREIGN KEY ("ledger_id", "category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plans" ADD CONSTRAINT "plans_ledger_id_payment_source_id_fkey" FOREIGN KEY ("ledger_id", "payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plan_status_changes" ADD CONSTRAINT "plan_status_changes_ledger_id_plan_id_fkey" FOREIGN KEY ("ledger_id", "plan_id") REFERENCES "plans"("ledger_id", "plan_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plan_periods" ADD CONSTRAINT "plan_periods_ledger_id_plan_id_fkey" FOREIGN KEY ("ledger_id", "plan_id") REFERENCES "plans"("ledger_id", "plan_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plan_periods" ADD CONSTRAINT "plan_periods_ledger_id_transaction_id_fkey" FOREIGN KEY ("ledger_id", "transaction_id") REFERENCES "transactions"("ledger_id", "transaction_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "statement_imports" ADD CONSTRAINT "statement_imports_ledger_id_payment_source_id_fkey" FOREIGN KEY ("ledger_id", "payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "statement_import_rows_ledger_id_batch_id_payment_source_id_fkey" FOREIGN KEY ("ledger_id", "batch_id", "payment_source_id") REFERENCES "statement_imports"("ledger_id", "batch_id", "payment_source_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "statement_import_rows_ledger_id_transaction_id_fkey" FOREIGN KEY ("ledger_id", "transaction_id") REFERENCES "transactions"("ledger_id", "transaction_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "statement_import_rows_ledger_id_refund_id_fkey" FOREIGN KEY ("ledger_id", "refund_id") REFERENCES "refunds"("ledger_id", "refund_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "statement_import_rows_duplicate_of_row_id_fkey" FOREIGN KEY ("duplicate_of_row_id") REFERENCES "statement_import_rows"("row_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- ───────── DBML checks（Prisma schema 無法表達，手動補上） ─────────
ALTER TABLE "transactions" ADD CONSTRAINT "ck_transactions_amounts" CHECK ((kind IN ('income', 'expense', 'paid_by_other') AND amount > 0 AND payment_total IS NULL) OR (kind = 'split_payment' AND amount >= 0 AND payment_total > amount));
ALTER TABLE "transactions" ADD CONSTRAINT "ck_transactions_expense_category" CHECK (kind = 'income' OR category_id IS NOT NULL);
ALTER TABLE "transactions" ADD CONSTRAINT "ck_transactions_no_source" CHECK (kind NOT IN ('income', 'paid_by_other') OR (payment_source_id IS NULL AND payment_method IS NULL));
ALTER TABLE "transactions" ADD CONSTRAINT "ck_transactions_version" CHECK (version >= 1);

ALTER TABLE "refunds" ADD CONSTRAINT "ck_refunds_amount" CHECK (amount > 0);
ALTER TABLE "refunds" ADD CONSTRAINT "ck_refunds_self_amount" CHECK (self_amount >= 0 AND self_amount <= amount);

ALTER TABLE "refund_allocations" ADD CONSTRAINT "ck_refund_allocations_amount" CHECK (amount > 0);
ALTER TABLE "refund_allocations" ADD CONSTRAINT "ck_refund_allocations_offset" CHECK (offset_amount >= 0 AND offset_amount <= amount);
ALTER TABLE "refund_allocations" ADD CONSTRAINT "ck_refund_allocations_overpaid" CHECK ((offset_amount = amount) = (overpaid_debt_id IS NULL));

ALTER TABLE "debts" ADD CONSTRAINT "ck_debts_original_amount" CHECK (original_amount > 0);
ALTER TABLE "debts" ADD CONSTRAINT "ck_debts_source" CHECK ((direction IN ('lent', 'borrowed') AND source_transaction_id IS NULL AND source_refund_id IS NULL) OR (direction IN ('advanced', 'paid_by_other') AND source_transaction_id IS NOT NULL AND source_refund_id IS NULL) OR (direction = 'refund_payable' AND source_transaction_id IS NULL AND source_refund_id IS NOT NULL));
ALTER TABLE "debts" ADD CONSTRAINT "ck_debts_due_on" CHECK (due_on IS NULL OR due_on >= occurred_on);
ALTER TABLE "debts" ADD CONSTRAINT "ck_debts_version" CHECK (version >= 1);

ALTER TABLE "settlements" ADD CONSTRAINT "ck_settlements_amount" CHECK (amount > 0);

ALTER TABLE "monthly_budgets" ADD CONSTRAINT "ck_monthly_budgets_month" CHECK (EXTRACT(DAY FROM month) = 1);
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "ck_monthly_budgets_total" CHECK (total_budget IS NULL OR total_budget > 0);
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "ck_monthly_budgets_income" CHECK (expected_income IS NULL OR expected_income >= 0);

ALTER TABLE "category_budgets" ADD CONSTRAINT "ck_category_budgets_amount" CHECK (amount > 0);

ALTER TABLE "plans" ADD CONSTRAINT "ck_plans_day_of_month" CHECK (day_of_month BETWEEN 1 AND 31);
ALTER TABLE "plans" ADD CONSTRAINT "ck_plans_months" CHECK (EXTRACT(DAY FROM start_month) = 1 AND (end_month IS NULL OR (EXTRACT(DAY FROM end_month) = 1 AND end_month >= start_month)));
ALTER TABLE "plans" ADD CONSTRAINT "ck_plans_kind_fields" CHECK ((kind = 'fixed' AND planned_amount > 0 AND total_amount IS NULL AND total_periods IS NULL) OR (kind = 'installment' AND planned_amount IS NULL AND end_month IS NULL AND total_amount > 0 AND total_periods > 0));
ALTER TABLE "plans" ADD CONSTRAINT "ck_plans_version" CHECK (version >= 1);

ALTER TABLE "plan_status_changes" ADD CONSTRAINT "ck_plan_status_changes_month" CHECK (EXTRACT(DAY FROM effective_month) = 1);

ALTER TABLE "plan_periods" ADD CONSTRAINT "ck_plan_periods_sequence" CHECK (sequence >= 1);
ALTER TABLE "plan_periods" ADD CONSTRAINT "ck_plan_periods_amount" CHECK (planned_amount > 0);
ALTER TABLE "plan_periods" ADD CONSTRAINT "ck_plan_periods_month" CHECK (EXTRACT(DAY FROM period_month) = 1);
ALTER TABLE "plan_periods" ADD CONSTRAINT "ck_plan_periods_posting" CHECK ((status = 'posted' AND ((posting_method = 'transaction' AND transaction_id IS NOT NULL) OR (posting_method = 'carried_over' AND transaction_id IS NULL))) OR (status <> 'posted' AND posting_method IS NULL AND transaction_id IS NULL));

ALTER TABLE "statement_imports" ADD CONSTRAINT "ck_statement_imports_row_count" CHECK (row_count >= 0);
ALTER TABLE "statement_imports" ADD CONSTRAINT "ck_statement_imports_confirmed" CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL));

ALTER TABLE "statement_import_rows" ADD CONSTRAINT "ck_statement_import_rows_row_number" CHECK (row_number >= 1);
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "ck_statement_import_rows_amount" CHECK (amount IS NULL OR amount > 0);
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "ck_statement_import_rows_transaction" CHECK ((status IN ('linked', 'backfilled')) = (transaction_id IS NOT NULL));
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "ck_statement_import_rows_refund" CHECK ((status = 'refund_resolved') = (refund_id IS NOT NULL));
ALTER TABLE "statement_import_rows" ADD CONSTRAINT "ck_statement_import_rows_duplicate" CHECK ((status = 'duplicate') = (duplicate_of_row_id IS NOT NULL) AND NOT (status = 'duplicate' AND is_effective));

ALTER TABLE "data_imports" ADD CONSTRAINT "ck_data_imports_completed" CHECK ((status = 'completed') = (completed_at IS NOT NULL));
ALTER TABLE "data_imports" ADD CONSTRAINT "ck_data_imports_rejected" CHECK (status <> 'rejected' OR rejection_reasons IS NOT NULL);

-- ───────── DBML Note 指定的 partial unique index ─────────
-- 同一付款來源下同一原始列識別跨批次最多一個有效處理結果（StatementImport I3、AC-12）
CREATE UNIQUE INDEX "uq_statement_import_rows_effective_row_key" ON "statement_import_rows" ("ledger_id", "payment_source_id", "row_key") WHERE is_effective;
-- 同一原型備份最多完成一次（DataImport I2、FR-063）
CREATE UNIQUE INDEX "uq_data_imports_prototype_completed" ON "data_imports" ("ledger_id", "source_fingerprint") WHERE kind = 'prototype' AND status = 'completed';
