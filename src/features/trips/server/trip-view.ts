import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { displayOrder } from "@/features/settings/server/settings";
import { formatForeign, TRIP_CATEGORIES, tripShares, tripStatistics, type TripParty } from "@/features/trips/domain/trip-math";
import { accessTrip, isoDate, type TripViewer, type Tx } from "./access";
import { tripDebts } from "./postings";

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
