import { expect, type Locator, type Page } from "@playwright/test";

const monthNames = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];

export async function selectMantineDate(page: Page, picker: Page | Locator, label: string, value: string) {
  const trigger = picker.getByRole("button", { name: label, exact: true });
  const initialValue = await trigger.innerText();
  await trigger.click();
  const target = new Date(`${value}T00:00:00`);
  const initialDate = initialValue.match(/(\d{4})年(\d{1,2})月/);
  if (initialDate) {
    const delta = (target.getFullYear() - Number(initialDate[1])) * 12 + target.getMonth() + 1 - Number(initialDate[2]);
    const dialog = page.getByRole("dialog").last();
    const navName = delta > 0 ? "下一個月" : "上一個月";
    for (let index = 0; index < Math.abs(delta); index += 1) {
      await dialog.getByRole("button", { name: navName, exact: true }).click();
    }
  }
  await page.getByRole("button", {
    name: `${target.getDate()} ${monthNames[target.getMonth()]} ${target.getFullYear()}`,
    exact: true,
  }).click();
}

export async function selectMantineMonth(page: Page, picker: Locator, value: string) {
  const target = /^(\d{4})-(\d{2})$/.exec(value);
  if (!target) throw new Error(`月份格式錯誤：${value}`);
  const targetYear = Number(target[1]);
  const targetMonth = Number(target[2]);
  const trigger = picker;
  const initialValue = await trigger.innerText();
  await trigger.click();
  const dialog = page.getByRole("dialog").last();
  const yearMatch = initialValue.match(/(\d{4})\s*年/);
  if (yearMatch) {
    const delta = targetYear - Number(yearMatch[1]);
    const navName = delta > 0 ? "下一年" : "上一年";
    for (let index = 0; index < Math.abs(delta); index += 1) {
      await dialog.getByRole("button", { name: navName, exact: true }).click();
    }
  }
  await dialog.getByRole("button", { name: `${targetMonth}月`, exact: true }).click();
}

export async function selectMantineOption(page: Page, control: Locator, optionName: string) {
  const field = control.first();
  await field.click();
  await page.getByRole("option", { name: optionName, exact: true }).click();
  await expect(field).toHaveValue(optionName);
  if (await field.getAttribute("aria-expanded") === "true") await field.press("Escape");
}

// 支出與收入的日期、分類、付款來源收在摘要裡；要操作前先展開。
export async function expandEntryDetails(form: Locator) {
  const summary = form.locator(".entry-defaults");
  if (await summary.count() && await summary.getAttribute("aria-expanded") === "false") await summary.click();
}

// radio 的實際點擊／觸控目標。Mantine SegmentedControl 的 input 為 0×0、opacity 0，
// 可點的是以 for 關聯的兄弟 label（不是外層 label），所以不能直接點 input、也不能用 closest("label") 量尺寸。
// 依 input.labels 找關聯 label：包住 input 的 label、或 for 指向 input id 的 label；都沒有時（自訂 role=radio 元素）回傳本身。
export async function radioHitTarget(radio: Locator): Promise<Locator> {
  await expect(radio, "找不到指定的 radio 控制項").toHaveCount(1);
  const association = await radio.evaluate((element) => {
    const label = (element as HTMLInputElement).labels?.[0] ?? null;
    if (!label) return { kind: "self" as const, id: "" };
    if (label.contains(element)) return { kind: "wrapping" as const, id: "" };
    return { kind: "for" as const, id: element.id };
  });
  if (association.kind === "wrapping") return radio.locator("xpath=ancestor::label[1]");
  if (association.kind === "for") return radio.page().locator(`label[for=${JSON.stringify(association.id)}]`);
  return radio;
}

// 點選 radio：點實際的 label，checked 仍以 input 判斷；不使用 force click 掩蓋不可點。
export async function chooseMantineRadio(radio: Locator) {
  const target = await radioHitTarget(radio);
  await expect(target, "radio 的可點目標應可見").toBeVisible();
  await target.click();
  await expect(radio).toBeChecked();
}
