import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { dataImportResponse } from "./data-imports";
import { prototypeImportPreview, type PrototypeContent } from "./prototype-imports";

export type BackupContent = {
  format?: unknown;
  schemaVersion?: unknown;
  transactions?: Array<{ amount?: unknown; kind?: unknown; transactionDate?: unknown; [key: string]: unknown }>;
  [key: string]: unknown;
};
type UploadedFile = { name: string; bytes: Buffer; content: BackupContent };

const fingerprint = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** 原型的匯出檔：建立預覽；格式不對時也留下一筆被拒絕的紀錄。 */
export async function previewPrototypeImport(ledgerId: string, { name, bytes, content }: UploadedFile) {
  const fileName = name.slice(0, 255) || "prototype.json";
  const valid = content.schemaVersion === 1 && Array.isArray(content.tx) && Array.isArray(content.rec) && Array.isArray(content.inst);
  if (!valid) {
    const rejected = await prisma.dataImport.create({ data: {
      ledgerId, kind: "prototype", status: "rejected", fileName,
      sourceFingerprint: fingerprint(bytes), originalContent: content as Prisma.InputJsonValue,
      preview: { transactions: { count: 0, expenseTotal: 0, incomeTotal: 0 }, plans: [], budget: null, unrecognized: [], pendingChoices: [] },
      rejectionReasons: [{ location: "$", reason: "原型備份格式或必要欄位不正確" }],
    } });
    throw new DomainError("BACKUP_INVALID", { importId: rejected.id });
  }
  const dataImport = await prisma.dataImport.create({ data: {
    ledgerId, kind: "prototype", status: "previewing", fileName,
    sourceFingerprint: fingerprint(bytes), originalContent: content as Prisma.InputJsonValue,
    preview: prototypeImportPreview(content as PrototypeContent) as unknown as Prisma.InputJsonValue,
    choices: {},
  } });
  return dataImportResponse(dataImport);
}

/** 備份檔不能還原的原因；空陣列代表可以。 */
function backupProblems(content: BackupContent) {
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
  return [
    ...(!validEnvelope ? [{ location: "$", reason: "備份格式或必要欄位不正確" }] : []),
    ...(invalidAmountIndex >= 0 ? [{ location: `transactions[${invalidAmountIndex}].amount`, reason: "金額必須為正整數" }] : []),
    ...(invalidKindIndex >= 0 ? [{ location: `transactions[${invalidKindIndex}].kind`, reason: "收支類型不正確" }] : []),
    ...(invalidDateIndex >= 0 ? [{ location: `transactions[${invalidDateIndex}].transactionDate`, reason: "日期格式不正確" }] : []),
  ];
}

/** 完整備份：建立預覽，列出還原會取代掉多少現有資料。 */
export async function previewBackupImport(ledgerId: string, { name, bytes, content }: UploadedFile) {
  const fileName = name.slice(0, 255) || "backup.json";
  const originalContent = content as unknown as Prisma.InputJsonValue;
  const reasons = backupProblems(content);
  if (reasons.length > 0) {
    const rejected = await prisma.dataImport.create({ data: {
      ledgerId, kind: "full_backup", status: "rejected", fileName,
      sourceFingerprint: fingerprint(bytes), originalContent,
      preview: { replaceSummary: null, pendingChoices: [] },
      rejectionReasons: reasons,
    } });
    throw new DomainError("BACKUP_INVALID", { importId: rejected.id, reasons });
  }

  const transactions = content.transactions ?? [];
  const expenses = transactions.filter((transaction) => transaction.kind === "expense" || transaction.kind === "split_payment" || transaction.kind === "paid_by_other");
  const incomes = transactions.filter((transaction) => transaction.kind === "income");
  const sum = (items: typeof transactions) => items.reduce((total, transaction) => total + Number(transaction.amount), 0);
  const [currentTransactions, currentDebts, currentPlans, currentBudgets] = await Promise.all([
    prisma.transaction.count({ where: { ledgerId } }),
    prisma.debt.count({ where: { ledgerId } }),
    prisma.plan.count({ where: { ledgerId } }),
    prisma.monthlyBudget.count({ where: { ledgerId } }),
  ]);
  const preview = {
    transactions: {
      count: transactions.length,
      expenseCount: expenses.length,
      expenseTotal: sum(expenses),
      incomeCount: incomes.length,
      incomeTotal: sum(incomes),
    },
    plans: (Array.isArray(content.plans) ? content.plans : []) as Prisma.InputJsonArray,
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
  const dataImport = await prisma.dataImport.create({ data: {
    ledgerId, kind: "full_backup", status: "previewing", fileName,
    sourceFingerprint: fingerprint(bytes), originalContent, preview, choices: {},
  } });
  return dataImportResponse(dataImport);
}
