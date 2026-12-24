import { describe, expect, it } from "vitest";
import { generateInviteCode, INVITE_CODE_ALPHABET, normalizeInviteCode } from "../../src/shared/domain/invite-code";

describe("邀請碼", () => {
  it("產生 6 碼，只用不易看錯的字元", () => {
    for (let index = 0; index < 200; index++) {
      const code = generateInviteCode();
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
      expect(code).not.toMatch(/[01OIL]/);
    }
  });

  it("產生的碼可以原樣通過格式檢查", () => {
    expect(normalizeInviteCode(generateInviteCode())).not.toBeNull();
  });

  it("使用指定的亂數來源", () => {
    expect(generateInviteCode(() => 0)).toBe(INVITE_CODE_ALPHABET[0]!.repeat(6));
  });

  it("輸入時容許小寫、空白與連字號", () => {
    expect(normalizeInviteCode(" k7m-2qx ")).toBe("K7M2QX");
  });

  it("長度不對或含易混淆字元時視為無效", () => {
    expect(normalizeInviteCode("K7M2Q")).toBeNull();
    expect(normalizeInviteCode("K7M2QXX")).toBeNull();
    expect(normalizeInviteCode("K0M2QX")).toBeNull();
    expect(normalizeInviteCode("KIM2QX")).toBeNull();
    expect(normalizeInviteCode(undefined)).toBeNull();
    expect(normalizeInviteCode(123456)).toBeNull();
  });
});
