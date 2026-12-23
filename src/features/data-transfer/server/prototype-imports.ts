type PrototypePlan = { title?: unknown; amount?: unknown; kind?: unknown; [key: string]: unknown };
export type PrototypeContent = {
  schemaVersion?: unknown;
  tx?: Array<Record<string, unknown>>;
  rec?: PrototypePlan[];
  inst?: PrototypePlan[];
  budgets?: { total?: unknown; categories?: Record<string, unknown> } | null;
  [key: string]: unknown;
};

export function prototypeImportPreview(content: PrototypeContent) {
  const transactions = content.tx ?? [];
  const expenses = transactions.filter((item) => item.kind !== "income");
  const incomes = transactions.filter((item) => item.kind === "income");
  const total = (items: Array<Record<string, unknown>>) => items.reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
  const fixedPlans = (content.rec ?? []).filter(isSupportedFixedPlan);
  const plans = [
    ...fixedPlans.map((item) => ({ kind: "fixed", legacyKey: String(item.title ?? ""), name: String(item.title ?? "") })),
    ...(content.inst ?? []).map((item) => ({ kind: "installment", legacyKey: String(item.title ?? ""), name: String(item.title ?? "") })),
  ];
  const known = new Set(["schemaVersion", "exportedAt", "tx", "rec", "inst", "budgets", "prefs"]);
  const unrecognized = [
    ...Object.keys(content).filter((key) => !known.has(key)).map((location) => ({ location, reason: "正式版沒有對應的資料" })),
    ...(content.rec ?? []).filter((item) => !isSupportedFixedPlan(item)).map((item) => ({ location: String(item.title ?? "未命名固定支出"), reason: "不是支援的固定支出類型" })),
  ];
  const pendingChoices = [
    ...(content.budgets ? ["預算套用月份"] : []),
    ...fixedPlans.map((item) => `${String(item.title ?? "未命名固定支出")} 的起始月份`),
    ...(content.inst ?? []).map((item) => `${String(item.title ?? "未命名分期")} 的已處理期數與起始月份`),
  ];
  return {
    transactions: { count: transactions.length, expenseCount: expenses.length, expenseTotal: total(expenses), incomeCount: incomes.length, incomeTotal: total(incomes) },
    plans, budget: content.budgets ?? null, unrecognized, pendingChoices,
  };
}

function isSupportedFixedPlan(item: PrototypePlan): boolean {
  return item.kind == null || item.kind === "固定支出";
}

function prototypeTransactionFields(item: Record<string, unknown>, categoryId: string, paymentSourceId: string | null) {
  const kind: "income" | "expense" = item.kind === "income" ? "income" : "expense";
  const methods: Record<string, PaymentMethodValue> = {
    現金: "cash", 信用卡: "credit_card", LINE_Pay: "line_pay", 銀行轉帳: "bank_transfer",
  };
  return {
    kind,
    amount: Number(item.amount),
    title: String(item.title ?? "未命名收支"),
    transactionDate: new Date(`${String(item.date ?? "")}T00:00:00.000Z`),
    categoryId,
    paymentSourceId,
    paymentMethod: kind === "expense" ? methods[String(item.method)] ?? "other" as const : null,
    createdVia: "data_import" as const,
  };
}

function prototypeDiffReport(content: PrototypeContent, imported: { transactionCount: number; transactionTotal: number }) {
  const transactions = content.tx ?? [];
  const source = { transactionCount: transactions.length, transactionTotal: transactions.reduce((sum, item) => sum + Number(item.amount ?? 0), 0) };
  return {
    source,
    imported,
    differences: importDifferences(source, imported),
    unrecognized: prototypeImportPreview(content).unrecognized.map((item) => ({ key: item.location })),
  };
}

export function prototypeChoiceError(content: PrototypeContent, choices: unknown) {
  const selected = choices && typeof choices === "object" ? choices as { budgetMonth?: unknown; plans?: unknown } : {};
  if (content.budgets && (typeof selected.budgetMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(selected.budgetMonth))) {
    return "請選擇預算套用月份";
  }
  const selectedPlans = Array.isArray(selected.plans) ? selected.plans as Array<Record<string, unknown>> : [];
  const required = [...(content.rec ?? []).filter(isSupportedFixedPlan), ...(content.inst ?? [])];
  for (const plan of required) {
    const name = String(plan.title ?? "");
    const choice = selectedPlans.find((item) => item.legacyKey === name);
    // 選擇不匯入的項目不需要月份與進度。
    if (choice?.include === false) continue;
    if (!choice || typeof choice.startMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(choice.startMonth)) return "請確認固定與分期的進度";
    if ((content.inst ?? []).includes(plan) && (!Number.isSafeInteger(choice.processedPeriods) || Number(choice.processedPeriods) < 0)) return "請確認固定與分期的進度";
  }
  return null;
}
import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethodValue } from "@/shared/domain/display-order";
import { takeWriteFault } from "@/shared/server/fault-injection";
import { addMonths, dueDate, materializeFixedPeriods, monthDate } from "@/features/plans/server/fixed-plans";
import { distributeInstallmentAmount } from "@/features/plans/domain/installment-financials";
import { DomainError } from "@/shared/domain/errors";
import { importDifferences } from "@/features/data-transfer/domain/import-diff";


export async function importPrototype(tx: Prisma.TransactionClient, ledgerId: string, dataImport: {
  id: string; sourceFingerprint: string; originalContent: Prisma.JsonValue; choices: Prisma.JsonValue;
}) {
  const duplicate = await tx.dataImport.findFirst({ where: {
    ledgerId, kind: "prototype", status: "completed", sourceFingerprint: dataImport.sourceFingerprint, id: { not: dataImport.id },
  }, select: { id: true } });
  if (duplicate) return { error: { status: 409, code: "DATA_ALREADY_IMPORTED", message: "此批資料已匯入" } } as const;

  const content = dataImport.originalContent as unknown as PrototypeContent;
  const choices = dataImport.choices as unknown as { budgetMonth?: string; plans?: Array<{ legacyKey: string; include?: boolean; startMonth: string; processedPeriods?: number }> };
  const choiceError = prototypeChoiceError(content, choices);
  if (choiceError) return { error: { status: 422, code: choiceError === "請選擇預算套用月份" ? "BUDGET_MONTH_CHOICE_REQUIRED" : "PLAN_PROGRESS_CHOICE_REQUIRED", message: choiceError } } as const;

  const categoryFor = async (name: string, kind: "expense" | "income") => {
    const existing = await tx.category.findFirst({ where: { ledgerId, name, kind } });
    return existing ?? tx.category.create({ data: { ledgerId, name, kind } });
  };
  const sourceFor = async (name: string) => {
    const existing = await tx.paymentSource.findFirst({ where: { ledgerId, name } });
    return existing ?? tx.paymentSource.create({ data: { ledgerId, name, sourceType: name.includes("現金") ? "cash" : "credit_card" } });
  };
  let transactionTotal = 0;
  let transactionCount = 0;
  for (const item of content.tx ?? []) {
    if (takeWriteFault()) throw new DomainError("PROTOTYPE_IMPORT_WRITE_FAILED");
    const kind = item.kind === "income" ? "income" : "expense";
    const categoryName = String(item.category ?? (kind === "income" ? "薪資" : "其他"));
    const category = await categoryFor(categoryName, kind);
    const sourceName = String(item.source ?? "現金");
    const paymentSource = kind === "expense" ? await sourceFor(sourceName) : null;
    const fields = prototypeTransactionFields(item, category.id, paymentSource?.id ?? null);
    const created = await tx.transaction.create({ data: { ledgerId, ...fields } });
    transactionTotal += created.amount;
    transactionCount += 1;
  }

  if (content.budgets && choices.budgetMonth) {
    const budget = await tx.monthlyBudget.create({ data: {
      ledgerId, month: monthDate(choices.budgetMonth), totalBudget: Number(content.budgets.total) || null,
    } });
    for (const [name, amount] of Object.entries(content.budgets.categories ?? {})) {
      const category = await categoryFor(name, "expense");
      await tx.categoryBudget.create({ data: { ledgerId, budgetId: budget.id, categoryId: category.id, amount: Number(amount) } });
    }
  }

  for (const sourcePlan of (content.rec ?? []).filter(isSupportedFixedPlan)) {
    const choice = choices.plans!.find((item) => item.legacyKey === String(sourcePlan.title ?? ""))!;
    if (choice.include === false) continue;
    const category = await categoryFor(String(sourcePlan.category ?? "其他"), "expense");
    const paymentSource = await sourceFor(String(sourcePlan.source ?? "現金"));
    const plan = await tx.plan.create({ data: {
      ledgerId, kind: "fixed", name: String(sourcePlan.title), categoryId: category.id, paymentSourceId: paymentSource.id,
      paymentMethod: "credit_card", status: "active", daysOfMonth: [Number(sourcePlan.day) || 1],
      startMonth: monthDate(choice.startMonth), endMonth: null, plannedAmount: Number(sourcePlan.amount),
    } });
    await materializeFixedPeriods(tx, [plan], choice.startMonth);
  }

  for (const sourcePlan of content.inst ?? []) {
    const choice = choices.plans!.find((item) => item.legacyKey === String(sourcePlan.title ?? ""))!;
    if (choice.include === false) continue;
    const category = await categoryFor(String(sourcePlan.category ?? "其他"), "expense");
    const paymentSource = await sourceFor(String(sourcePlan.source ?? "現金"));
    const totalAmount = Number(sourcePlan.amount);
    const totalPeriods = Number(sourcePlan.total);
    const day = Number(sourcePlan.day) || 25;
    const plan = await tx.plan.create({ data: {
      ledgerId, kind: "installment", name: String(sourcePlan.title), categoryId: category.id, paymentSourceId: paymentSource.id,
      paymentMethod: "credit_card", status: "active", daysOfMonth: [day],
      startMonth: monthDate(choice.startMonth), endMonth: null, totalAmount, totalPeriods,
    } });
    const amounts = distributeInstallmentAmount(totalAmount, totalPeriods);
    await tx.planPeriod.createMany({ data: amounts.map((plannedAmount, index) => {
      const sequence = index + 1;
      const periodMonth = addMonths(choice.startMonth, index);
      const carried = sequence <= (choice.processedPeriods ?? 0);
      return {
        ledgerId, planId: plan.id, sequence, periodMonth: monthDate(periodMonth), dueDate: dueDate(periodMonth, day).date,
        plannedAmount, status: carried ? "posted" as const : "pending" as const,
        postingMethod: carried ? "carried_over" as const : null,
      };
    }) });
  }

  const diffReport = prototypeDiffReport(content, { transactionCount, transactionTotal });
  const completed = await tx.dataImport.update({ where: { id: dataImport.id }, data: {
    status: "completed", completedAt: new Date(), version: { increment: 1 }, diffReport: diffReport as unknown as Prisma.InputJsonValue,
  } });
  return { dataImport: completed } as const;
}
