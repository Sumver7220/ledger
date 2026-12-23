import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { dataImportResponse } from "@/features/data-transfer/server/data-imports";
import { prototypeImportPreview, type PrototypeContent } from "@/features/data-transfer/server/prototype-imports";

type BackupContent = {
  format?: unknown;
  schemaVersion?: unknown;
  transactions?: Array<{ amount?: unknown; kind?: unknown; transactionDate?: unknown; [key: string]: unknown }>;
  [key: string]: unknown;
};

export const POST = withLedger(async (request, context) => {

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(422, "FILE_UNREADABLE", "無法讀取上傳檔案");
  }
  const kind = form.get("kind");
  if (kind !== "full_backup" && kind !== "prototype") return jsonError(422, "BACKUP_INVALID", "備份內容損壞");
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(422, "FILE_UNREADABLE", "無法讀取上傳檔案");

  const sourceBytes = Buffer.from(await file.arrayBuffer());
  let content: BackupContent;
  try {
    content = JSON.parse(sourceBytes.toString("utf8")) as BackupContent;
  } catch {
    return jsonError(422, "BACKUP_INVALID", "備份內容損壞");
  }
  if (kind === "prototype") {
    const valid = content.schemaVersion === 1 && Array.isArray(content.tx) && Array.isArray(content.rec) && Array.isArray(content.inst);
    const fingerprint = createHash("sha256").update(sourceBytes).digest("hex");
    if (!valid) {
      const rejected = await prisma.dataImport.create({ data: {
        ledgerId: context.ledger.id, kind: "prototype", status: "rejected", fileName: file.name.slice(0, 255) || "prototype.json",
        sourceFingerprint: fingerprint, originalContent: content as Prisma.InputJsonValue,
        preview: { transactions: { count: 0, expenseTotal: 0, incomeTotal: 0 }, plans: [], budget: null, unrecognized: [], pendingChoices: [] },
        rejectionReasons: [{ location: "$", reason: "原型備份格式或必要欄位不正確" }],
      } });
      return Response.json({ error: { code: "BACKUP_INVALID", message: "備份內容損壞", details: { importId: rejected.id } } }, { status: 422 });
    }
    const prototype = content as PrototypeContent;
    const dataImport = await prisma.dataImport.create({ data: {
      ledgerId: context.ledger.id, kind: "prototype", status: "previewing", fileName: file.name.slice(0, 255) || "prototype.json",
      sourceFingerprint: fingerprint, originalContent: content as Prisma.InputJsonValue,
      preview: prototypeImportPreview(prototype) as unknown as Prisma.InputJsonValue,
      choices: {},
    } });
    return Response.json(await dataImportResponse(dataImport), { status: 201 });
  }
  const validEnvelope = content.format === "personal-ledger-backup" && content.schemaVersion === 2 &&
    Array.isArray(content.transactions) && ["categories", "paymentSources", "counterparties", "refunds", "debts", "settlements", "budgets", "plans", "statementImports"].every((key) => Array.isArray(content[key]));
  const invalidAmountIndex = content.transactions?.findIndex((transaction) =>
    !Number.isSafeInteger(transaction.amount) || Number(transaction.amount) <= 0,
  ) ?? -1;
  const validTransactionKinds = new Set(["income", "expense", "split_payment", "paid_by_other"]);
  const invalidKindIndex = content.transactions?.findIndex((transaction) => !validTransactionKinds.has(String(transaction.kind))) ?? -1;
  const invalidDateIndex = content.transactions?.findIndex((transaction) =>
    typeof (transaction.transactionDate ?? transaction.transaction_date) !== "string" ||
      !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?$/.test(String(transaction.transactionDate ?? transaction.transaction_date)),
  ) ?? -1;
  const reasons = [
    ...(!validEnvelope ? [{ location: "$", reason: "備份格式或必要欄位不正確" }] : []),
    ...(invalidAmountIndex >= 0 ? [{ location: `transactions[${invalidAmountIndex}].amount`, reason: "金額必須為正整數" }] : []),
    ...(invalidKindIndex >= 0 ? [{ location: `transactions[${invalidKindIndex}].kind`, reason: "收支類型不正確" }] : []),
    ...(invalidDateIndex >= 0 ? [{ location: `transactions[${invalidDateIndex}].transactionDate`, reason: "日期格式不正確" }] : []),
  ];

  if (reasons.length > 0) {
    const fingerprint = createHash("sha256").update(sourceBytes).digest("hex");
    const rejected = await prisma.dataImport.create({
      data: {
        ledgerId: context.ledger.id,
        kind: "full_backup",
        status: "rejected",
        fileName: file.name.slice(0, 255) || "backup.json",
        sourceFingerprint: fingerprint,
        originalContent: content as unknown as Prisma.InputJsonValue,
        preview: { replaceSummary: null, pendingChoices: [] },
        rejectionReasons: reasons,
      },
    });
    return Response.json({ error: { code: "BACKUP_INVALID", message: "備份內容損壞", details: { importId: rejected.id, reasons } } }, { status: 422 });
  }

  const transactions = content.transactions ?? [];
  const expenses = transactions.filter((transaction) => transaction.kind === "expense" || transaction.kind === "split_payment" || transaction.kind === "paid_by_other");
  const incomes = transactions.filter((transaction) => transaction.kind === "income");
  const sum = (items: typeof transactions) => items.reduce((total, transaction) => total + Number(transaction.amount), 0);
  const [currentTransactions, currentDebts, currentPlans, currentBudgets] = await Promise.all([
    prisma.transaction.count({ where: { ledgerId: context.ledger.id } }),
    prisma.debt.count({ where: { ledgerId: context.ledger.id } }),
    prisma.plan.count({ where: { ledgerId: context.ledger.id } }),
    prisma.monthlyBudget.count({ where: { ledgerId: context.ledger.id } }),
  ]);
  const fingerprint = createHash("sha256").update(sourceBytes).digest("hex");
  const preview = {
    transactions: {
      count: transactions.length,
      expenseCount: expenses.length,
      expenseTotal: sum(expenses),
      incomeCount: incomes.length,
      incomeTotal: sum(incomes),
    },
    plans: Array.isArray(content.plans) ? content.plans : [],
    budget: null,
    unrecognized: [],
    replaceSummary: {
      transactions: currentTransactions,
      debts: currentDebts,
      plans: currentPlans,
      budgets: currentBudgets,
      message: `還原會取代現有的 ${currentTransactions} 筆收支`,
    },
  };
  const dataImport = await prisma.dataImport.create({
    data: {
      ledgerId: context.ledger.id,
      kind: "full_backup",
      status: "previewing",
      fileName: file.name.slice(0, 255) || "backup.json",
      sourceFingerprint: fingerprint,
      originalContent: content as unknown as Prisma.InputJsonValue,
      preview,
      choices: {},
    },
  });
  return Response.json(await dataImportResponse(dataImport), { status: 201 });
});
