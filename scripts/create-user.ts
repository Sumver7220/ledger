// 在本機直接建立帳號的腳本（也可以從網頁的 /sign-up 註冊）。
// 用法：npm run create-user -- <email> <password> [name]
import "dotenv/config";
import { createCredentialUser } from "../src/shared/server/access/provision";

async function main() {
  const [email, password, name] = process.argv.slice(2);
  if (!email || !password) {
    console.error("用法：npm run create-user -- <email> <password> [name]");
    process.exit(1);
  }
  await createCredentialUser(email, password, name ?? email);
  console.log(`已建立帳號：${email}`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
