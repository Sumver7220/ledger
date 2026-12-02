import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/domain/errors";
import { cashTwd, exchangeTotals, formatForeign, TRIP_CATEGORIES, TRIP_CATEGORY_NAMES, tripShares, tripStatistics, type TripCategory, type TripMethod, type TripParty, type TripSplit } from "@/domain/trip-math";
import { now } from "@/server/clock";
import { prisma } from "@/server/db/prisma";
import { takeWriteFault } from "@/server/fault-injection";
import { findPartnerUserId } from "@/server/partners";
import { ensureLedgerForUser } from "@/server/ledger-context";
import { loadPostingContext, syncExpensePostings, tripDebts } from "./postings";
import { displayOrder } from "@/server/services/settings";

type Tx = Prisma.TransactionClient;
export type TripViewer = { userId: string; ledgerId: string };
type CounterpartyInput = { counterpartyId: string } | { newName: string };

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
const isoDate = (value: Date) => value.toISOString().slice(0, 10);

// ───────────── 權限 ─────────────

async function lockTrip(tx: Tx, tripId: string) {
  await tx.$queryRaw`SELECT trip_id FROM trips WHERE trip_id = ${tripId}::uuid FOR UPDATE`;
}

/** 建立者或成員（含等待回覆）才看得到；其他人一律當作不存在。 */
async function accessTrip(client: Tx | typeof prisma, viewer: TripViewer, tripId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new DomainError("TRIP_NOT_FOUND");
  const trip = await client.trip.findUnique({ where: { id: tripId }, include: { member: true } });
  if (!trip) throw new DomainError("TRIP_NOT_FOUND");
  if (trip.ownerLedgerId === viewer.ledgerId) return { trip, role: "owner" as const };
  if (trip.member && trip.member.ledgerId === viewer.ledgerId) return { trip, role: "companion" as const };
  throw new DomainError("TRIP_NOT_FOUND");
}

type WriteOptions = { unsettled?: boolean; version?: number };

/** 成員（建立者與已加入的同行的人）的寫入：鎖住旅行、檢查身分、版本與結清狀態。 */
async function memberWrite(tx: Tx, viewer: TripViewer, tripId: string, options: WriteOptions = {}) {
  await accessTrip(tx, viewer, tripId);
  await lockTrip(tx, tripId);
  const access = await accessTrip(tx, viewer, tripId);
  if (access.role === "companion" && access.trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_JOINED");
  if (options.version !== undefined && access.trip.version !== options.version) throw new DomainError("VERSION_CONFLICT");
  if (options.unsettled && access.trip.settledOn) throw new DomainError("TRIP_SETTLED");
  return access;
}

/** 建立者專用的寫入：邀請、現金付款來源與刪除旅行。 */
async function ownerWrite(tx: Tx, viewer: TripViewer, tripId: string, options: WriteOptions = {}) {
  const access = await memberWrite(tx, viewer, tripId, options);
  if (access.role !== "owner") throw new DomainError("TRIP_READ_ONLY");
  return access.trip;
}

async function bumpTrip(tx: Tx, tripId: string) {
  await tx.trip.update({ where: { id: tripId }, data: { version: { increment: 1 } } });
}

// ───────────── 分類對應 ─────────────

/** 旅行分類預設對應到同名支出分類，沒有同名時用記帳預設分類。 */
async function defaultMapping(tx: Tx, ledgerId: string, overrides: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }> = []) {
  const ledger = await tx.ledger.findUniqueOrThrow({ where: { id: ledgerId } });
  const categories = await tx.category.findMany({ where: { ledgerId, kind: "expense", archivedAt: null }, orderBy: { createdAt: "asc" } });
  const fallback = categories.find((item) => item.id === ledger.defaultCategoryId) ?? categories[0];
  const result = new Map<TripCategory, string>();
  for (const tripCategory of TRIP_CATEGORIES) {
    const same = categories.find((item) => item.name === TRIP_CATEGORY_NAMES[tripCategory]);
    const chosen = same ?? fallback;
    if (!chosen) throw new DomainError("DEFAULTS_UNAVAILABLE");
    result.set(tripCategory, chosen.id);
  }
  for (const item of overrides) {
    if (!categories.some((category) => category.id === item.categoryId)) throw new DomainError("CATEGORY_UNAVAILABLE");
    result.set(item.tripCategory, item.categoryId);
  }
  return result;
}

async function writeMapping(tx: Tx, tripId: string, ledgerId: string, mapping: Map<TripCategory, string>) {
  await tx.tripCategoryMapping.deleteMany({ where: { tripId, ledgerId } });
  await tx.tripCategoryMapping.createMany({ data: [...mapping.entries()].map(([tripCategory, categoryId]) => ({ tripId, ledgerId, tripCategory, categoryId })) });
}

async function resolveCounterparty(tx: Tx, ledgerId: string, input: CounterpartyInput) {
  if ("counterpartyId" in input) {
    const found = await tx.counterparty.findFirst({ where: { id: input.counterpartyId, ledgerId } });
    if (!found) throw new DomainError("COUNTERPARTY_NOT_FOUND");
    return found.id;
  }
  const [timestamp] = await tx.$queryRaw<{ created_at: Date }[]>`SELECT clock_timestamp() AS created_at`;
  return (await tx.counterparty.create({ data: { ledgerId, name: input.newName, createdAt: timestamp.created_at } })).id;
}

// ───────────── 旅行 ─────────────

export type CreateTripInput = { name: string; startDate: string; endDate: string; currency: string; companion: CounterpartyInput; cashPaymentSourceId?: string };

export async function createTrip(tx: Tx, viewer: TripViewer, input: CreateTripInput) {
  if (input.endDate < input.startDate) throw new DomainError("TRIP_DATES_INVALID");
  let cashPaymentSourceId: string | null = null;
  if (input.cashPaymentSourceId) {
    const source = await tx.paymentSource.findFirst({ where: { id: input.cashPaymentSourceId, ledgerId: viewer.ledgerId, archivedAt: null } });
    if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
    cashPaymentSourceId = source.id;
  } else {
    const cash = await tx.paymentSource.findFirst({ where: { ledgerId: viewer.ledgerId, archivedAt: null, sourceType: "cash" }, orderBy: { createdAt: "asc" } });
    cashPaymentSourceId = cash?.id ?? null;
  }
  const companionCounterpartyId = await resolveCounterparty(tx, viewer.ledgerId, input.companion);
  const mapping = await defaultMapping(tx, viewer.ledgerId);
  const trip = await tx.trip.create({ data: {
    ownerLedgerId: viewer.ledgerId,
    name: input.name,
    startDate: dateOnly(input.startDate),
    endDate: dateOnly(input.endDate),
    currency: input.currency,
    companionCounterpartyId,
    cashPaymentSourceId,
  } });
  await writeMapping(tx, trip.id, viewer.ledgerId, mapping);
  return trip.id;
}

export type EditTripInput = { name?: string; startDate?: string; endDate?: string; cashPaymentSourceId?: string };

export async function editTrip(viewer: TripViewer, tripId: string, version: number, input: EditTripInput) {
  await prisma.$transaction(async (tx) => {
    const { trip, role } = await memberWrite(tx, viewer, tripId, { version });
    const startDate = input.startDate ?? isoDate(trip.startDate);
    const endDate = input.endDate ?? isoDate(trip.endDate);
    if (endDate < startDate) throw new DomainError("TRIP_DATES_INVALID");
    let cashPaymentSourceId = trip.cashPaymentSourceId;
    if (input.cashPaymentSourceId && input.cashPaymentSourceId !== trip.cashPaymentSourceId) {
      // 現金錢包掛在建立者的帳本，只有建立者可以換。
      if (role !== "owner") throw new DomainError("TRIP_READ_ONLY");
      const source = await tx.paymentSource.findFirst({ where: { id: input.cashPaymentSourceId, ledgerId: trip.ownerLedgerId, archivedAt: null } });
      if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
      cashPaymentSourceId = source.id;
    }
    await tx.trip.update({ where: { id: tripId }, data: {
      name: input.name ?? trip.name,
      startDate: dateOnly(startDate),
      endDate: dateOnly(endDate),
      cashPaymentSourceId,
      version: { increment: 1 },
    } });
    if (cashPaymentSourceId !== trip.cashPaymentSourceId) {
      const context = await loadPostingContext(tx, tripId);
      const cashExpenses = await tx.tripExpense.findMany({ where: { tripId, method: "cash" }, select: { id: true } });
      for (const expense of cashExpenses) await syncExpensePostings(tx, context, expense.id);
    }
  });
}

export async function deleteTrip(viewer: TripViewer, tripId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await ownerWrite(tx, viewer, tripId, { version });
    if ((await tripDebts(tx, tripId)).some((item) => item.remainingAmount > 0)) throw new DomainError("TRIP_UNSETTLED");
    // 紀錄、往來與結清都保留，只刪旅行本身（trip_* 列以 cascade 刪除）。
    await tx.trip.delete({ where: { id: tripId } });
  });
}

export async function setCategoryMapping(viewer: TripViewer, tripId: string, items: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }>) {
  await prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    const { trip, role } = await accessTrip(tx, viewer, tripId);
    if (role === "companion" && trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_FOUND");
    for (const item of items) {
      const category = await tx.category.findFirst({ where: { id: item.categoryId, ledgerId: viewer.ledgerId, kind: "expense", archivedAt: null } });
      if (!category) throw new DomainError("CATEGORY_UNAVAILABLE");
      await tx.tripCategoryMapping.update({ where: { tripId_ledgerId_tripCategory: { tripId, ledgerId: viewer.ledgerId, tripCategory: item.tripCategory } }, data: { categoryId: category.id } });
      // 已記進自己帳本的旅行紀錄跟著改分類。
      const postings = await tx.tripPosting.findMany({ where: { ledgerId: viewer.ledgerId, expense: { tripId, tripCategory: item.tripCategory } } });
      for (const posting of postings) {
        await tx.transaction.update({ where: { id: posting.transactionId }, data: { categoryId: category.id, version: { increment: 1 } } });
      }
    }
  });
}

// ───────────── 邀請與成員 ─────────────

export async function inviteCompanion(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const trip = await ownerWrite(tx, viewer, tripId);
    if (trip.member) throw new DomainError("TRIP_ALREADY_INVITED");
    const partnerUserId = await findPartnerUserId(viewer.userId);
    if (!partnerUserId) throw new DomainError("TRIP_INVITE_NOT_PARTNER");
    const partnerLedger = await ensureLedgerForUser(partnerUserId);
    await tx.tripMember.create({ data: { tripId, userId: partnerUserId, ledgerId: partnerLedger.id, status: "invited", invitedAt: now() } });
    await bumpTrip(tx, tripId);
  });
}

export async function cancelInvitation(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const trip = await ownerWrite(tx, viewer, tripId);
    if (trip.member?.status !== "invited") throw new DomainError("TRIP_INVITE_NOT_FOUND");
    await tx.tripMember.delete({ where: { tripId } });
    await bumpTrip(tx, tripId);
  });
}

async function pendingInvitation(tx: Tx, viewer: TripViewer, tripId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new DomainError("TRIP_INVITE_NOT_FOUND");
  await lockTrip(tx, tripId);
  const member = await tx.tripMember.findUnique({ where: { tripId } });
  if (!member || member.ledgerId !== viewer.ledgerId || member.status !== "invited") throw new DomainError("TRIP_INVITE_NOT_FOUND");
  return member;
}

export type AcceptInput = { counterparty: CounterpartyInput; categoryMapping?: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }> };

/** 接受邀請：設定對象與分類對應，旅行既有支出全部補記進自己的帳本；已結清時一併補上結清。 */
export async function acceptInvitation(tx: Tx, viewer: TripViewer, tripId: string, input: AcceptInput) {
  await pendingInvitation(tx, viewer, tripId);
  const counterpartyId = await resolveCounterparty(tx, viewer.ledgerId, input.counterparty);
  await writeMapping(tx, tripId, viewer.ledgerId, await defaultMapping(tx, viewer.ledgerId, input.categoryMapping));
  await tx.tripMember.update({ where: { tripId }, data: { status: "joined", counterpartyId, joinedAt: now() } });
  const context = await loadPostingContext(tx, tripId);
  const expenses = await tx.tripExpense.findMany({ where: { tripId }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }], select: { id: true } });
  for (const expense of expenses) {
    if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
    await syncExpensePostings(tx, context, expense.id);
  }
  const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
  if (trip.settledOn) await settleOpenDebts(tx, tripId, trip.settledOn, [viewer.ledgerId]);
  await bumpTrip(tx, tripId);
}

export async function declineInvitation(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    await pendingInvitation(tx, viewer, tripId);
    await tx.tripMember.delete({ where: { tripId } });
    await bumpTrip(tx, tripId);
  });
}

/** 同行的人離開旅行：紀錄與往來留在自己帳本，只是不再屬於旅行。 */
async function detachCompanion(tx: Tx, tripId: string, ledgerId: string) {
  await tx.tripPosting.deleteMany({ where: { ledgerId, expense: { tripId } } });
  await tx.tripCategoryMapping.deleteMany({ where: { tripId, ledgerId } });
  await tx.tripMember.delete({ where: { tripId } });
  await bumpTrip(tx, tripId);
}

export async function leaveTrip(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    const { trip, role } = await accessTrip(tx, viewer, tripId);
    if (role !== "companion" || trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_FOUND");
    if ((await tripDebts(tx, tripId, [viewer.ledgerId])).some((item) => item.remainingAmount > 0)) throw new DomainError("TRIP_UNSETTLED");
    await detachCompanion(tx, tripId, viewer.ledgerId);
  });
}

/** 解除互相查看時，兩人之間的旅行（不論誰建立）都讓同行的人退出；未結清的往來保留。 */
export async function detachTripsBetween(tx: Tx, userIds: [string, string]) {
  const ledgers = await tx.ledger.findMany({ where: { ownerUserId: { in: userIds } }, select: { id: true, ownerUserId: true } });
  const members = await tx.tripMember.findMany({ where: { userId: { in: userIds }, trip: { ownerLedgerId: { in: ledgers.map((item) => item.id) } } } });
  for (const member of members) {
    await lockTrip(tx, member.tripId);
    await detachCompanion(tx, member.tripId, member.ledgerId);
  }
}

// ───────────── 換匯 ─────────────

export type ExchangeInput = { exchangedOn: string; twdAmount: number; foreignAmountCents: number };

/** 換匯變動後，所有現金支出依新的平均匯率重算台幣，兩邊紀錄一起更新。 */
async function recalculateCash(tx: Tx, tripId: string) {
  const exchanges = await tx.tripExchange.findMany({ where: { tripId } });
  const totals = exchangeTotals(exchanges);
  const cashExpenses = await tx.tripExpense.findMany({ where: { tripId, method: "cash" } });
  if (cashExpenses.length === 0) return;
  const context = await loadPostingContext(tx, tripId);
  for (const expense of cashExpenses) {
    const twd = cashTwd(expense.foreignAmountCents ?? 0, totals);
    if (twd === null) throw new DomainError("TRIP_EXCHANGE_IN_USE");
    if (twd === expense.twdAmount) continue;
    await tx.tripExpense.update({ where: { id: expense.id }, data: { twdAmount: twd, version: { increment: 1 } } });
    await syncExpensePostings(tx, context, expense.id);
  }
}

export async function recordExchange(tx: Tx, viewer: TripViewer, tripId: string, input: ExchangeInput) {
  await memberWrite(tx, viewer, tripId, { unsettled: true });
  const exchange = await tx.tripExchange.create({ data: { tripId, exchangedOn: dateOnly(input.exchangedOn), twdAmount: input.twdAmount, foreignAmountCents: input.foreignAmountCents } });
  await recalculateCash(tx, tripId);
  await bumpTrip(tx, tripId);
  return exchange.id;
}

async function findExchange(tx: Tx, tripId: string, exchangeId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(exchangeId)) throw new DomainError("TRIP_EXCHANGE_NOT_FOUND");
  const exchange = await tx.tripExchange.findFirst({ where: { id: exchangeId, tripId } });
  if (!exchange) throw new DomainError("TRIP_EXCHANGE_NOT_FOUND");
  return exchange;
}

export async function editExchange(viewer: TripViewer, tripId: string, exchangeId: string, version: number, input: ExchangeInput) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const exchange = await findExchange(tx, tripId, exchangeId);
    if (exchange.version !== version) throw new DomainError("VERSION_CONFLICT");
    await tx.tripExchange.update({ where: { id: exchangeId }, data: { exchangedOn: dateOnly(input.exchangedOn), twdAmount: input.twdAmount, foreignAmountCents: input.foreignAmountCents, version: { increment: 1 } } });
    await recalculateCash(tx, tripId);
    await bumpTrip(tx, tripId);
  });
}

export async function deleteExchange(viewer: TripViewer, tripId: string, exchangeId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const exchange = await findExchange(tx, tripId, exchangeId);
    if (exchange.version !== version) throw new DomainError("VERSION_CONFLICT");
    const others = await tx.tripExchange.count({ where: { tripId, id: { not: exchangeId } } });
    if (others === 0 && await tx.tripExpense.count({ where: { tripId, method: "cash" } }) > 0) throw new DomainError("TRIP_EXCHANGE_IN_USE");
    await tx.tripExchange.delete({ where: { id: exchangeId } });
    await recalculateCash(tx, tripId);
    await bumpTrip(tx, tripId);
  });
}

// ───────────── 支出 ─────────────

export type ExpenseInput = {
  spentOn: string;
  title: string;
  tripCategory: TripCategory;
  method: TripMethod;
  foreignAmountCents: number | null;
  twdAmount: number | null;
  payer: TripParty;
  split: TripSplit;
  paymentSourceId?: string;
  merchant?: string | null;
  note?: string | null;
};

/** 依付款方式算出入帳台幣並檢查欄位；回傳要寫進 trip_expenses 的內容。 */
async function expenseData(tx: Tx, trip: { id: string; ownerLedgerId: string; cashPaymentSourceId: string | null; member: { ledgerId: string } | null }, input: ExpenseInput) {
  let twdAmount: number;
  let foreignAmountCents: number | null = null;
  if (input.method === "card") {
    if (input.foreignAmountCents === null || input.twdAmount === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    twdAmount = input.twdAmount;
    foreignAmountCents = input.foreignAmountCents;
  } else if (input.method === "twd") {
    if (input.twdAmount === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    twdAmount = input.twdAmount;
  } else {
    if (input.foreignAmountCents === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    if (input.payer !== "owner") throw new DomainError("TRIP_CASH_PAYER_INVALID");
    const twd = cashTwd(input.foreignAmountCents, exchangeTotals(await tx.tripExchange.findMany({ where: { tripId: trip.id } })));
    if (twd === null) throw new DomainError("TRIP_EXCHANGE_REQUIRED");
    if (!trip.cashPaymentSourceId) throw new DomainError("TRIP_CASH_SOURCE_REQUIRED");
    twdAmount = twd;
    foreignAmountCents = input.foreignAmountCents;
  }
  // 付款來源屬於付錢那個人的帳本，不論是誰記的。同行的人付款且沒指定時為 null，入帳時用其記帳預設付款來源。
  let paymentSourceId: string | null = null;
  if (input.method !== "cash") {
    const payerLedgerId = input.payer === "owner" ? trip.ownerLedgerId : trip.member?.ledgerId ?? null;
    // 同行的人沒加入（或已退出）時沒有帳本可記，付款來源一律不記。
    let sourceId = payerLedgerId ? input.paymentSourceId ?? null : null;
    if (!sourceId && input.payer === "owner") sourceId = (await tx.ledger.findUniqueOrThrow({ where: { id: trip.ownerLedgerId } })).defaultPaymentSourceId;
    if (sourceId || input.payer === "owner") {
      const source = sourceId && payerLedgerId ? await tx.paymentSource.findFirst({ where: { id: sourceId, ledgerId: payerLedgerId, archivedAt: null } }) : null;
      if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
      paymentSourceId = source.id;
    }
  }
  return {
    spentOn: dateOnly(input.spentOn),
    title: input.title,
    tripCategory: input.tripCategory,
    method: input.method,
    foreignAmountCents,
    twdAmount,
    payer: input.payer,
    split: input.split,
    paymentSourceId,
    merchant: input.merchant?.trim() || null,
    note: input.note ?? null,
  };
}

export async function recordExpense(tx: Tx, viewer: TripViewer, tripId: string, input: ExpenseInput) {
  const { trip } = await memberWrite(tx, viewer, tripId, { unsettled: true });
  const data = await expenseData(tx, trip, input);
  const expense = await tx.tripExpense.create({ data: { tripId, ownerLedgerId: trip.ownerLedgerId, ...data } });
  if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
  await syncExpensePostings(tx, await loadPostingContext(tx, tripId), expense.id);
  await bumpTrip(tx, tripId);
  return expense.id;
}

async function findExpense(tx: Tx, tripId: string, expenseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(expenseId)) throw new DomainError("TRIP_EXPENSE_NOT_FOUND");
  const expense = await tx.tripExpense.findFirst({ where: { id: expenseId, tripId } });
  if (!expense) throw new DomainError("TRIP_EXPENSE_NOT_FOUND");
  return expense;
}

export async function editExpense(viewer: TripViewer, tripId: string, expenseId: string, version: number, input: ExpenseInput) {
  await prisma.$transaction(async (tx) => {
    const { trip } = await memberWrite(tx, viewer, tripId, { unsettled: true });
    const expense = await findExpense(tx, tripId, expenseId);
    if (expense.version !== version) throw new DomainError("VERSION_CONFLICT");
    const data = await expenseData(tx, trip, input);
    await tx.tripExpense.update({ where: { id: expenseId }, data: { ...data, version: { increment: 1 } } });
    if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
    await syncExpensePostings(tx, await loadPostingContext(tx, tripId), expenseId);
    await bumpTrip(tx, tripId);
  });
}

export async function deleteExpense(viewer: TripViewer, tripId: string, expenseId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const expense = await findExpense(tx, tripId, expenseId);
    if (expense.version !== version) throw new DomainError("VERSION_CONFLICT");
    const postings = await tx.tripPosting.findMany({ where: { tripExpenseId: expenseId } });
    for (const posting of postings) {
      if (posting.debtId) await tx.debt.delete({ where: { id: posting.debtId } });
      await tx.transaction.delete({ where: { id: posting.transactionId } });
    }
    await tx.tripExpense.delete({ where: { id: expenseId } });
    await bumpTrip(tx, tripId);
  });
}

// ───────────── 結清 ─────────────

async function settleOpenDebts(tx: Tx, tripId: string, settledOn: Date, ledgerIds?: string[]) {
  for (const item of await tripDebts(tx, tripId, ledgerIds)) {
    if (item.remainingAmount <= 0) continue;
    const settlement = await tx.settlement.create({ data: { ledgerId: item.ledgerId, debtId: item.debt.id, settledOn, amount: item.remainingAmount, createdVia: "web" } });
    await tx.tripSettlement.create({ data: { tripId, settlementId: settlement.id } });
    await tx.debt.update({ where: { id: item.debt.id }, data: { version: { increment: 1 } } });
  }
}

export async function settleTrip(tx: Tx, viewer: TripViewer, tripId: string, settledOn: string) {
  const { trip } = await memberWrite(tx, viewer, tripId);
  if (trip.settledOn) throw new DomainError("TRIP_SETTLED");
  if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
  await settleOpenDebts(tx, tripId, dateOnly(settledOn));
  await tx.trip.update({ where: { id: tripId }, data: { settledOn: dateOnly(settledOn), version: { increment: 1 } } });
}

export async function unsettleTrip(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const { trip } = await memberWrite(tx, viewer, tripId);
    if (!trip.settledOn) throw new DomainError("TRIP_NOT_SETTLED");
    const rows = await tx.tripSettlement.findMany({ where: { tripId }, include: { settlement: true } });
    await tx.settlement.deleteMany({ where: { id: { in: rows.map((row) => row.settlementId) } } });
    for (const debtId of new Set(rows.map((row) => row.settlement.debtId))) await tx.debt.update({ where: { id: debtId }, data: { version: { increment: 1 } } });
    await tx.trip.update({ where: { id: tripId }, data: { settledOn: null, version: { increment: 1 } } });
  });
}

// ───────────── 讀取 ─────────────

async function personNames(client: Tx | typeof prisma, trip: { ownerLedgerId: string; companionCounterpartyId: string }) {
  const [ownerLedger, companion] = await Promise.all([
    client.ledger.findUniqueOrThrow({ where: { id: trip.ownerLedgerId }, include: { owner: { select: { name: true } } } }),
    client.counterparty.findUniqueOrThrow({ where: { id: trip.companionCounterpartyId } }),
  ]);
  return { owner: ownerLedger.owner.name, companion: companion.name };
}

const membershipOf = (member: { status: "invited" | "joined" } | null) => member?.status ?? "none";

async function listItem(client: Tx | typeof prisma, trip: Prisma.TripGetPayload<{ include: { member: true } }>, viewerRole: TripParty) {
  const names = await personNames(client, trip);
  const total = await client.tripExpense.aggregate({ where: { tripId: trip.id }, _sum: { twdAmount: true } });
  return {
    tripId: trip.id,
    name: trip.name,
    startDate: isoDate(trip.startDate),
    endDate: isoDate(trip.endDate),
    currency: trip.currency,
    viewerRole,
    owner: { role: "owner" as const, name: names.owner },
    companion: { role: "companion" as const, name: names.companion, membership: membershipOf(trip.member) },
    totalTwd: total._sum.twdAmount ?? 0,
    settledOn: trip.settledOn ? isoDate(trip.settledOn) : null,
  };
}

export async function listTrips(viewer: TripViewer) {
  const [owned, memberships] = await Promise.all([
    prisma.trip.findMany({ where: { ownerLedgerId: viewer.ledgerId }, include: { member: true } }),
    prisma.trip.findMany({ where: { member: { ledgerId: viewer.ledgerId } }, include: { member: true } }),
  ]);
  const byStartDesc = (a: { startDate: Date }, b: { startDate: Date }) => b.startDate.getTime() - a.startDate.getTime();
  const joined = memberships.filter((trip) => trip.member?.status === "joined");
  const invited = memberships.filter((trip) => trip.member?.status === "invited");
  return {
    trips: await Promise.all([...owned.map((trip) => ({ trip, role: "owner" as const })), ...joined.map((trip) => ({ trip, role: "companion" as const }))]
      .sort((a, b) => byStartDesc(a.trip, b.trip))
      .map(({ trip, role }) => listItem(prisma, trip, role))),
    invitations: await Promise.all(invited.sort(byStartDesc).map((trip) => listItem(prisma, trip, "companion"))),
  };
}

export async function getTripView(viewer: TripViewer, tripId: string, client: Tx | typeof prisma = prisma) {
  const { trip, role } = await accessTrip(client, viewer, tripId);
  const joined = trip.member?.status === "joined";
  const isMember = role === "owner" || joined;
  const sourcesOf = (ledgerId: string) => client.paymentSource.findMany({ where: { ledgerId, archivedAt: null }, orderBy: [...displayOrder] });
  const [item, exchanges, expenses, mappings, cashSource, debts, ownerSources, companionSources] = await Promise.all([
    listItem(client, trip, role),
    client.tripExchange.findMany({ where: { tripId }, orderBy: [{ exchangedOn: "asc" }, { createdAt: "asc" }] }),
    client.tripExpense.findMany({ where: { tripId }, include: { paymentSource: true }, orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }] }),
    client.tripCategoryMapping.findMany({ where: { tripId, ledgerId: viewer.ledgerId }, include: { category: { include: { parent: { select: { name: true } } } } } }),
    trip.cashPaymentSourceId ? client.paymentSource.findUnique({ where: { id: trip.cashPaymentSourceId } }) : null,
    tripDebts(client as Tx, tripId, [trip.ownerLedgerId]),
    isMember ? sourcesOf(trip.ownerLedgerId) : [],
    isMember && joined && trip.member ? sourcesOf(trip.member.ledgerId) : [],
  ]);
  const stats = tripStatistics(expenses.map((expense) => ({
    spentOn: isoDate(expense.spentOn),
    tripCategory: expense.tripCategory,
    method: expense.method,
    foreignAmountCents: expense.foreignAmountCents,
    twdAmount: expense.twdAmount,
    payer: expense.payer,
    split: expense.split,
  })), exchanges, isoDate(trip.startDate));
  // 結算 = 建立者帳本中這趟旅行（代墊剩餘 − 他人代付剩餘）；正數表示同行的人要給建立者。
  const net = debts.reduce((sum, item) => sum + (item.debt.direction === "advanced" ? item.remainingAmount : -item.remainingAmount), 0);
  const balance = net === 0
    ? { from: null, to: null, amount: 0 }
    : net > 0 ? { from: "companion" as const, to: "owner" as const, amount: net } : { from: "owner" as const, to: "companion" as const, amount: -net };
  const sourceRef = (source: { id: string; name: string; archivedAt: Date | null } | null) => source ? { paymentSourceId: source.id, name: source.name, archived: source.archivedAt !== null } : null;
  return {
    ...item,
    cashPaymentSource: sourceRef(cashSource),
    // 記一筆時依付款的人列出那個人帳本的付款來源；等待回覆時不給。
    paymentSourceOptions: isMember ? { owner: ownerSources.map((source) => sourceRef(source)!), companion: companionSources.map((source) => sourceRef(source)!) } : null,
    myCategoryMapping: TRIP_CATEGORIES.flatMap((tripCategory) => {
      const mapping = mappings.find((row) => row.tripCategory === tripCategory);
      return mapping ? [{ tripCategory, category: { categoryId: mapping.category.id, name: mapping.category.name, kind: mapping.category.kind, archived: mapping.category.archivedAt !== null, parentName: mapping.category.parent?.name ?? null } }] : [];
    }),
    exchanges: exchanges.map((exchange) => ({
      exchangeId: exchange.id,
      exchangedOn: isoDate(exchange.exchangedOn),
      twdAmount: exchange.twdAmount,
      foreignAmount: formatForeign(exchange.foreignAmountCents),
      version: exchange.version,
    })),
    expenses: expenses.map((expense) => ({
      expenseId: expense.id,
      spentOn: isoDate(expense.spentOn),
      title: expense.title,
      tripCategory: expense.tripCategory,
      method: expense.method,
      foreignAmount: expense.foreignAmountCents === null ? null : formatForeign(expense.foreignAmountCents),
      twdAmount: expense.twdAmount,
      payer: expense.payer,
      split: expense.split,
      shares: tripShares(expense.twdAmount, expense.payer, expense.split),
      paymentSource: sourceRef(expense.method === "cash" ? cashSource : expense.paymentSource),
      merchant: expense.merchant,
      note: expense.note,
      version: expense.version,
    })),
    summary: { ...stats, balance },
    version: trip.version,
  };
}

/** 收支紀錄所屬的旅行（只有仍連動的紀錄才有）。 */
export async function tripRefsForTransactions(transactionIds: string[]) {
  if (transactionIds.length === 0) return new Map<string, { tripId: string; name: string }>();
  const postings = await prisma.tripPosting.findMany({ where: { transactionId: { in: transactionIds } }, include: { expense: { include: { trip: { select: { id: true, name: true } } } } } });
  return new Map(postings.map((posting) => [posting.transactionId, { tripId: posting.expense.trip.id, name: posting.expense.trip.name }]));
}

/** 由旅行管理的交易或往來：在旅行以外修改時回 TRIP_MANAGED。 */
export async function assertNotTripManaged(target: { ledgerId: string; transactionId?: string; debtId?: string }) {
  const id = target.transactionId ?? target.debtId;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const where = target.transactionId ? { transactionId: target.transactionId } : { debtId: target.debtId };
  if (await prisma.tripPosting.findFirst({ where: { ...where, ledgerId: target.ledgerId }, select: { id: true } })) throw new DomainError("TRIP_MANAGED");
}
