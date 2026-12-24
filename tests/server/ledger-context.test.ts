import { beforeEach, describe, expect, it, vi } from "vitest";

// 每個請求在做正事之前都會取得帳本；這裡守住它只查一次資料庫，不開交易也不上鎖。
const { findFirst, transaction } = vi.hoisted(() => ({ findFirst: vi.fn(), transaction: vi.fn() }));
vi.mock("@/shared/server/access/auth", () => ({ auth: {} }));
vi.mock("@/shared/server/db/prisma", () => ({ prisma: { ledger: { findFirst }, $transaction: transaction } }));

import { ensureLedgerForUser } from "../../src/shared/server/access/ledger-context";

describe("取得帳本", () => {
  beforeEach(() => { findFirst.mockReset(); transaction.mockReset(); });

  it("已經有預設資料時只查一次", async () => {
    findFirst.mockResolvedValue({ id: "ledger" });
    expect(await ensureLedgerForUser("user")).toEqual({ id: "ledger" });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("還沒有預設資料時才走建立流程", async () => {
    findFirst.mockResolvedValue(null);
    transaction.mockResolvedValue({ id: "created" });
    expect(await ensureLedgerForUser("user")).toEqual({ id: "created" });
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
