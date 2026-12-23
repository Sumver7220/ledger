import { describe, expect, it } from "vitest";
import { DomainError } from "../../src/shared/domain/errors";
import { errorResponse } from "../../src/shared/server/http/error-response";

const read = async (response: Response) => ({ status: response.status, body: await response.json() });

describe("errorResponse", () => {
  it("依代碼回傳合約的狀態碼與文案", async () => {
    expect(await read(errorResponse(new DomainError("VERSION_CONFLICT")))).toEqual({
      status: 409,
      body: { error: { code: "VERSION_CONFLICT", message: "資料已被其他入口更新" } },
    });
  });

  it("內部代碼對應到對外代碼", async () => {
    expect(await read(errorResponse(new DomainError("PROTOTYPE_IMPORT_WRITE_FAILED")))).toEqual({
      status: 503,
      body: { error: { code: "SERVICE_UNAVAILABLE", message: "暫時無法保存，請稍後重試" } },
    });
  });

  it("帶上 details，例如尚可退款金額", async () => {
    const response = errorResponse(new DomainError("EXCEEDS_REFUNDABLE", { refundableRemaining: 700 }));
    expect(await read(response)).toEqual({
      status: 422,
      body: { error: { code: "EXCEEDS_REFUNDABLE", message: "超過可退款金額", details: { refundableRemaining: 700 } } },
    });
  });

  it("單一操作可以覆寫文案，其餘沿用預設", async () => {
    const response = errorResponse(new DomainError("BATCH_ALREADY_CONFIRMED"), { message: "特定操作的文案" });
    expect(await read(response)).toEqual({
      status: 409,
      body: { error: { code: "BATCH_ALREADY_CONFIRMED", message: "特定操作的文案" } },
    });
  });
});
