import { describe, expect, it } from "vitest";
import { findPrivate } from "../../scripts/check-private.mjs";

// 範例分段組起來，這個檔案自己才不會被檢查擋下。
const join = (...parts: string[]) => parts.join("");
const names = (text: string, words?: string[]) => findPrivate(text, words).map((item) => item.name);

describe("推送前的私人內容檢查", () => {
  it.each([
    ["私鑰", join("-----BEGIN ", "RSA PRIVATE KEY-----")],
    ["金鑰", join("token=gh", "p_", "a1B2".repeat(9))],
    ["金鑰", join("npg", "_", "Ab12Cd34Ef56")],
    ["資料庫密碼", join("postgresql://owner:", "s3cret", "@db.host.tech/ledger")],
    ["電腦路徑", join("C:", "\\Users\\", "someone\\project")],
    ["電腦路徑", join("/Us", "ers/someone/project")],
    ["區網 IP", join("http://192.", "168.1.20:3000")],
    ["信箱", join("someone", "@", "gmail.com")],
  ])("擋下%s：%s", (name, text) => expect(names(text)).toContain(name));

  it.each([
    "postgresql://postgres:<密碼>@localhost:5432/ledger_dev",
    "postgresql://postgres:postgres@localhost:5432/ledger_test",
    "user@example.invalid、user-1@test.local",
    "npm run create-user -- <email> <password> <name>",
    "http://192.168.x.x:3000 與 192.168.*.*",
    "@mantine/core@9.7.4 與 git-cz@4.9.0",
  ])("放行範例與佔位文字：%s", (text) => expect(names(text)).toEqual([]));

  it("擋下這台電腦設定的私人字詞，不分大小寫", () => {
    expect(names("和 SomeName 一起", ["somename"])).toEqual(["私人字詞"]);
    expect(names("沒有提到", ["somename"])).toEqual([]);
  });
});
