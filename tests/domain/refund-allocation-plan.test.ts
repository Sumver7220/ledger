import { describe, expect, it } from "vitest";
import { planRefundAllocations } from "../../src/features/transactions/domain/refund-allocation-plan";

type DebtOverrides = {
  id?: string;
  direction?: string;
  originalAmount?: number;
  allocations?: Array<{ refundId: string; amount: number; offsetAmount: number }>;
  settlements?: Array<{ amount: number }>;
};

const debt = ({ id = "ming", direction = "advanced", originalAmount = 300, allocations = [], settlements = [] }: DebtOverrides = {}) => ({
  id,
  direction,
  originalAmount,
  counterpartyId: `${id}-party`,
  counterparty: { name: id },
  allocations,
  settlements,
});

describe("planRefundAllocations", () => {
  it("還沒結清時，退款全部沖抵往來", () => {
    const [plan] = planRefundAllocations([debt()], [{ debtId: "ming", amount: 200 }]);
    expect(plan.offsetAmount).toBe(200);
    expect(plan.overpaidAmount).toBe(0);
  });

  it("小明已還 250 後分配 200：沖抵剩餘 50，其餘 150 成為待退", () => {
    const [plan] = planRefundAllocations(
      [debt({ settlements: [{ amount: 250 }] })],
      [{ debtId: "ming", amount: 200 }],
    );
    expect(plan.offsetAmount).toBe(50);
    expect(plan.overpaidAmount).toBe(150);
  });

  it("已全額還清時，分配全部成為待退", () => {
    const [plan] = planRefundAllocations(
      [debt({ settlements: [{ amount: 300 }] })],
      [{ debtId: "ming", amount: 100 }],
    );
    expect(plan.offsetAmount).toBe(0);
    expect(plan.overpaidAmount).toBe(100);
  });

  it("先前的沖抵會佔用可沖抵餘額", () => {
    const [plan] = planRefundAllocations(
      [debt({ allocations: [{ refundId: "r1", amount: 100, offsetAmount: 100 }], settlements: [{ amount: 150 }] })],
      [{ debtId: "ming", amount: 100 }],
    );
    expect(plan.offsetAmount).toBe(50);
    expect(plan.overpaidAmount).toBe(50);
  });

  it("修改退款時不計入正在修改的那一筆", () => {
    const existing = debt({ allocations: [{ refundId: "r1", amount: 300, offsetAmount: 300 }] });
    const [plan] = planRefundAllocations([existing], [{ debtId: "ming", amount: 200 }], "r1");
    expect(plan.offsetAmount).toBe(200);
  });

  it("沖抵加待退永遠等於分配金額", () => {
    const [plan] = planRefundAllocations(
      [debt({ settlements: [{ amount: 120 }] })],
      [{ debtId: "ming", amount: 250 }],
    );
    expect(plan.offsetAmount + plan.overpaidAmount).toBe(250);
  });

  it("多人分配各自計算", () => {
    const plans = planRefundAllocations(
      [debt({ id: "ming" }), debt({ id: "hua", settlements: [{ amount: 300 }] })],
      [{ debtId: "ming", amount: 100 }, { debtId: "hua", amount: 100 }],
    );
    expect(plans.map((plan) => [plan.debt.id, plan.offsetAmount, plan.overpaidAmount])).toEqual([
      ["ming", 100, 0],
      ["hua", 0, 100],
    ]);
  });

  it("同一對象重複分配時拒絕", () => {
    expect(() => planRefundAllocations([debt()], [
      { debtId: "ming", amount: 100 },
      { debtId: "ming", amount: 100 },
    ])).toThrow("REFUND_ALLOCATION_MISMATCH");
  });

  it("分配到不存在或非代墊的往來時拒絕", () => {
    expect(() => planRefundAllocations([debt()], [{ debtId: "unknown", amount: 100 }])).toThrow("REFUND_ALLOCATION_DEBT_INVALID");
    expect(() => planRefundAllocations([debt({ direction: "lent" })], [{ debtId: "ming", amount: 100 }])).toThrow("REFUND_ALLOCATION_DEBT_INVALID");
  });

  it("累計分配超過對方分攤時拒絕", () => {
    const existing = debt({ allocations: [{ refundId: "r1", amount: 250, offsetAmount: 250 }] });
    expect(() => planRefundAllocations([existing], [{ debtId: "ming", amount: 51 }])).toThrow("REFUND_ALLOCATION_EXCEEDS_SHARE");
    expect(planRefundAllocations([existing], [{ debtId: "ming", amount: 50 }])).toHaveLength(1);
  });
});
