import { randomInt } from "node:crypto";

// 邀請碼：6 碼大寫英數，排除容易看錯的 0/O、1/I/L。
export const INVITE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const INVITE_CODE_LENGTH = 6;
const CODE_PATTERN = new RegExp(`^[${INVITE_CODE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`);

export function generateInviteCode(random: (max: number) => number = randomInt): string {
  let code = "";
  for (let index = 0; index < INVITE_CODE_LENGTH; index++) code += INVITE_CODE_ALPHABET[random(INVITE_CODE_ALPHABET.length)];
  return code;
}

/** 使用者輸入轉成標準格式（去空白與連字號、轉大寫）；格式不對回 null。 */
export function normalizeInviteCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/[\s-]/g, "").toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}
