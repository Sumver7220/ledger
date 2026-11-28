-- 旅行專案：建立者記錄旅行支出，兩人各自的那一份記進各自帳本並產生往來。規則見 specs/truth/features/backend/旅行/dsl.md。
-- CreateEnum
CREATE TYPE "trip_category" AS ENUM ('food', 'transport', 'lodging', 'shopping', 'tickets', 'other');

-- CreateEnum
CREATE TYPE "trip_payment_method" AS ENUM ('card', 'cash', 'twd');

-- CreateEnum
CREATE TYPE "trip_party" AS ENUM ('owner', 'companion');

-- CreateEnum
CREATE TYPE "trip_split" AS ENUM ('equal', 'owner', 'companion');

-- CreateEnum
CREATE TYPE "trip_member_status" AS ENUM ('invited', 'joined');

-- CreateTable
CREATE TABLE "trips" (
    "trip_id" UUID NOT NULL,
    "owner_ledger_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "companion_counterparty_id" UUID NOT NULL,
    "cash_payment_source_id" UUID,
    "settled_on" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("trip_id")
);

-- CreateTable
CREATE TABLE "trip_members" (
    "trip_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "ledger_id" UUID NOT NULL,
    "status" "trip_member_status" NOT NULL,
    "counterparty_id" UUID,
    "invited_at" TIMESTAMPTZ(6) NOT NULL,
    "joined_at" TIMESTAMPTZ(6),

    CONSTRAINT "trip_members_pkey" PRIMARY KEY ("trip_id")
);

-- CreateTable
CREATE TABLE "trip_category_mappings" (
    "trip_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "trip_category" "trip_category" NOT NULL,
    "category_id" UUID NOT NULL,

    CONSTRAINT "trip_category_mappings_pkey" PRIMARY KEY ("trip_id","ledger_id","trip_category")
);

-- CreateTable
CREATE TABLE "trip_exchanges" (
    "trip_exchange_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "exchanged_on" DATE NOT NULL,
    "twd_amount" INTEGER NOT NULL,
    "foreign_amount_cents" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_exchanges_pkey" PRIMARY KEY ("trip_exchange_id")
);

-- CreateTable
CREATE TABLE "trip_expenses" (
    "trip_expense_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "owner_ledger_id" UUID NOT NULL,
    "spent_on" DATE NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "trip_category" "trip_category" NOT NULL,
    "method" "trip_payment_method" NOT NULL,
    "foreign_amount_cents" INTEGER,
    "twd_amount" INTEGER NOT NULL,
    "payer" "trip_party" NOT NULL,
    "split" "trip_split" NOT NULL,
    "payment_source_id" UUID,
    "note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trip_expenses_pkey" PRIMARY KEY ("trip_expense_id")
);

-- CreateTable
CREATE TABLE "trip_postings" (
    "trip_posting_id" UUID NOT NULL,
    "trip_expense_id" UUID NOT NULL,
    "ledger_id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "debt_id" UUID,

    CONSTRAINT "trip_postings_pkey" PRIMARY KEY ("trip_posting_id")
);

-- CreateTable
CREATE TABLE "trip_settlements" (
    "settlement_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,

    CONSTRAINT "trip_settlements_pkey" PRIMARY KEY ("settlement_id")
);

-- CreateIndex
CREATE INDEX "trips_owner_ledger_id_start_date_idx" ON "trips"("owner_ledger_id", "start_date");

-- CreateIndex
CREATE INDEX "trip_members_ledger_id_idx" ON "trip_members"("ledger_id");

-- CreateIndex
CREATE INDEX "trip_exchanges_trip_id_exchanged_on_idx" ON "trip_exchanges"("trip_id", "exchanged_on");

-- CreateIndex
CREATE INDEX "trip_expenses_trip_id_spent_on_idx" ON "trip_expenses"("trip_id", "spent_on");

-- CreateIndex
CREATE UNIQUE INDEX "trip_postings_transaction_id_key" ON "trip_postings"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "trip_postings_debt_id_key" ON "trip_postings"("debt_id");

-- CreateIndex
CREATE INDEX "trip_postings_ledger_id_idx" ON "trip_postings"("ledger_id");

-- CreateIndex
CREATE UNIQUE INDEX "trip_postings_trip_expense_id_ledger_id_key" ON "trip_postings"("trip_expense_id", "ledger_id");

-- CreateIndex
CREATE INDEX "trip_settlements_trip_id_idx" ON "trip_settlements"("trip_id");

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_owner_ledger_id_fkey" FOREIGN KEY ("owner_ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_owner_ledger_id_companion_counterparty_id_fkey" FOREIGN KEY ("owner_ledger_id", "companion_counterparty_id") REFERENCES "counterparties"("ledger_id", "counterparty_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_owner_ledger_id_cash_payment_source_id_fkey" FOREIGN KEY ("owner_ledger_id", "cash_payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_members" ADD CONSTRAINT "trip_members_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("trip_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_members" ADD CONSTRAINT "trip_members_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_members" ADD CONSTRAINT "trip_members_ledger_id_counterparty_id_fkey" FOREIGN KEY ("ledger_id", "counterparty_id") REFERENCES "counterparties"("ledger_id", "counterparty_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_category_mappings" ADD CONSTRAINT "trip_category_mappings_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("trip_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_category_mappings" ADD CONSTRAINT "trip_category_mappings_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_category_mappings" ADD CONSTRAINT "trip_category_mappings_ledger_id_category_id_fkey" FOREIGN KEY ("ledger_id", "category_id") REFERENCES "categories"("ledger_id", "category_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_exchanges" ADD CONSTRAINT "trip_exchanges_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("trip_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_expenses" ADD CONSTRAINT "trip_expenses_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("trip_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_expenses" ADD CONSTRAINT "trip_expenses_owner_ledger_id_payment_source_id_fkey" FOREIGN KEY ("owner_ledger_id", "payment_source_id") REFERENCES "payment_sources"("ledger_id", "payment_source_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_postings" ADD CONSTRAINT "trip_postings_trip_expense_id_fkey" FOREIGN KEY ("trip_expense_id") REFERENCES "trip_expenses"("trip_expense_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_postings" ADD CONSTRAINT "trip_postings_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "ledgers"("ledger_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_postings" ADD CONSTRAINT "trip_postings_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("transaction_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_postings" ADD CONSTRAINT "trip_postings_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "debts"("debt_id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_settlements" ADD CONSTRAINT "trip_settlements_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("trip_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "trip_settlements" ADD CONSTRAINT "trip_settlements_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("settlement_id") ON DELETE CASCADE ON UPDATE NO ACTION;

