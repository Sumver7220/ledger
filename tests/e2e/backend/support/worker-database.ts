// 並行時每個 Cucumber worker 用自己的資料庫。必須在任何會連資料庫的檔案之前載入（見 cucumber.mjs）。
const urls = JSON.parse(process.env.LEDGER_TEST_WORKER_URLS ?? "[]") as string[];
const workerId = process.env.CUCUMBER_WORKER_ID;

if (workerId !== undefined && urls.length > 0) {
  const url = urls[Number(workerId)];
  if (!url) throw new Error(`沒有給 worker ${workerId} 的測試資料庫`);
  process.env.TEST_DATABASE_URL = url;
}
