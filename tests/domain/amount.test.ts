import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MAX_AMOUNT } from "../../src/shared/domain/amount";

it("金額上限與契約一致", () => {
  const contract = readFileSync("specs/truth/contracts/components/schemas/shared.yaml", "utf8");
  const limits = ["Amount", "NonNegativeAmount"].map((name) => Number(new RegExp(`^${name}:[\\s\\S]*?maximum: (\\d+)`, "m").exec(contract)?.[1]));
  expect(limits).toEqual([MAX_AMOUNT, MAX_AMOUNT]);
});
