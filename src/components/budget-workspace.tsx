"use client";

import { useReadOnly } from "@/components/partner-view";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { Button } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import { AmountInput } from "@/components/amount-input";
import { checkOptionalAmount } from "@/lib/amount-input";
import { numberFieldProps, ruleValidator } from "@/components/form-number-field";
import { MonthSwitcher } from "@/components/month-switcher";
import { ntd, plainAmount, signedNtd, taipeiToday } from "@/lib/format";
import type { Schemas } from "@/contracts";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";

type BudgetCategory = Schemas["CategoryBudgetLine"];
type BudgetStatus = Schemas["BudgetStatus"];
type Category = Schemas["Category"];

function monthLabel(month: string) {
  const [year, number] = month.split("-");
  return `${year} 年 ${Number(number)} 月`;
}

function BudgetCategoryRow({ item }: { item: BudgetCategory }) {
  return <div className="budget-category-row">
    <CategoryTile names={[item.category.name]} />
    <div className="budget-progress-meta">
      <strong>{item.category.name}</strong>
      {item.budgetAmount === null
        ? <span className="budget-unset-label">未設定</span>
        : <span>預算 {ntd(item.budgetAmount)}・{item.budgetAmount === 0 ? "本月不花" : `${item.usageRatio}%`}</span>}
    </div>
    <span className="budget-used-label">已使用 {signedNtd(item.used)}</span>
    {item.budgetAmount !== null && <>
      <div className="budget-progress">
        <i className={item.overspentAmount ? "over" : ""} style={{ width: `${item.progressPercent}%` }} />
      </div>
      <small className={item.overspentAmount ? "expense" : ""}>
        {item.overspentAmount ? `超支 ${ntd(item.overspentAmount)}` : `剩餘 ${ntd(item.remaining ?? 0)}`}
        {item.refunds ? <span className="budget-refund-note">退款 {ntd(item.refunds)}</span> : null}
      </small>
    </>}
    {item.netNegative && <p className="form-error">退款超過當月消費</p>}
  </div>;
}

// 要留意的排前面：超支（超得多的先），再依使用比例由高到低；沒設預算的放最後，依已使用金額排。
function byAttention(a: BudgetCategory, b: BudgetCategory) {
  const rank = (item: BudgetCategory) => (item.budgetAmount === null ? 2 : item.overspentAmount ? 0 : 1);
  return rank(a) - rank(b)
    || (b.overspentAmount ?? 0) - (a.overspentAmount ?? 0)
    || (b.usageRatio ?? 0) - (a.usageRatio ?? 0)
    || b.used - a.used;
}

function BudgetCategoryPanel({ categories }: { categories: BudgetCategory[] }) {
  return <article className="panel">
    <h2>分類使用</h2>
    <div className="budget-category-list">
      {[...categories].sort(byAttention).map((item) => <BudgetCategoryRow item={item} key={item.category.categoryId} />)}
    </div>
    {/* 原本放在頁尾的口徑說明；只有出現「未設定」時才需要解釋。 */}
    {categories.some((item) => item.budgetAmount === null) && <p className="budget-category-note">已使用依已記帳的收支計算；未設定預算的分類不算比例，也不會顯示超支</p>}
  </article>;
}

function BudgetIncomePanel({ expectedIncome, actualIncome }: { expectedIncome: number | null; actualIncome: number }) {
  return <article className="panel">
    <h2>收入</h2>
    <div className="budget-income-grid">
      <div><span>預計收入</span><strong>{expectedIncome === null ? "未設定" : ntd(expectedIncome)}</strong></div>
      <div><span>實際收入</span><strong>{ntd(actualIncome)}</strong></div>
    </div>
  </article>;
}

function UpcomingInstallmentsPanel({ periods }: { periods: BudgetStatus["upcomingInstallments"]["periods"] }) {
  if (periods.length === 0) return null;
  return <article className="panel">
    <h2>預計支出</h2>
    <ul className="budget-upcoming">{periods.map((period, index) => <li key={`${period.planName}-${period.sequence}-${index}`}>
      <span>{period.planName} 第 {period.sequence} 期</span><strong>{ntd(period.plannedAmount)}</strong>
    </li>)}</ul>
  </article>;
}

const optionalAmount = ruleValidator(checkOptionalAmount);
const readOptional = (raw: unknown) => { const check = checkOptionalAmount(raw); return check.ok ? check.value : null; };

/**
 * 預算編輯表單（@mantine/form）：進入編輯時以當下的預算建立。空白代表不設定，0 合法。
 * 以畫面上的原文驗證：負數、小數不會被改成其他數字，錯誤標在欄位上並聚焦第一個。
 */
function BudgetEditForm({ month, current, categories, onCancel, onStart, onError, onSaved }: {
  month: string;
  current: BudgetStatus;
  categories: Category[];
  onCancel: () => void;
  onStart: () => void;
  onError: (message: string) => void;
  onSaved: (result: BudgetStatus) => void;
}) {
  const categoryPath = (category: Category) => `categoryBudgets.${category.categoryId}`;
  const form = useLedgerForm({
    initialValues: {
      totalBudget: (current.total.budgetAmount ?? "") as number | string,
      expectedIncome: (current.expectedIncome ?? "") as number | string,
      categoryBudgets: Object.fromEntries(categories.map((category) => [category.categoryId, (current.categories.find((item) => item.category.categoryId === category.categoryId)?.budgetAmount ?? "") as number | string])),
    },
    validate: {
      totalBudget: optionalAmount,
      expectedIncome: optionalAmount,
      categoryBudgets: Object.fromEntries(categories.map((category) => [category.categoryId, optionalAmount])),
    },
  });
  const fieldsInOrder = ["totalBudget", "expectedIncome", ...categories.map(categoryPath)];

  async function save(values: typeof form.values) {
    if (form.submitting) return;
    const categoryBudgets = categories.flatMap((category) => {
      const amount = readOptional(values.categoryBudgets[category.categoryId]);
      return amount === null ? [] : [{ categoryId: category.categoryId, amount }];
    });
    onStart();
    const response = await fetch(`/api/v1/budgets/${month}`, {
      method: "PUT", headers: { "content-type": "application/json", "if-match": `"${current.version ?? 0}"` },
      body: JSON.stringify({ totalBudget: readOptional(values.totalBudget), categoryBudgets, expectedIncome: readOptional(values.expectedIncome) }),
    }).catch(() => null);
    if (!response) { onError("連線失敗，預算可能還沒存。內容都還在，可以再按一次儲存。"); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { onError(result?.error?.message ?? "儲存預算失敗"); return; }
    onSaved(result);
  }

  // 空白合法，所以不顯示必填星號。
  const field = (path: string, name: string) => ({ name, placeholder: "未設定", ...numberFieldProps(form, path), withAsterisk: false });
  return <form className="budget-form" noValidate onSubmit={form.onSubmit(save, (errors) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); })}>
    <div className="budget-input-grid">
      <AmountInput label="總支出預算" key={form.key("totalBudget")} {...field("totalBudget", "totalBudget")} />
      <AmountInput label="預計收入" key={form.key("expectedIncome")} {...field("expectedIncome", "expectedIncome")} />
    </div>
    <fieldset className="budget-category-fields"><legend>分類預算</legend><p className="muted">填 0 表示本月不花，清空表示不設定。子類別的支出會算進所屬的大類。</p>
      <div className="budget-input-grid">{categories.map((category) => <AmountInput key={form.key(categoryPath(category))} label={category.name} {...field(categoryPath(category), category.categoryId)} />)}</div>
    </fieldset>
    <div className="budget-form-actions"><Button type="button" variant="default" onClick={onCancel}>取消</Button><Button type="submit" loading={form.submitting}>{form.submitting ? "儲存中…" : "儲存預算"}</Button></div>
  </form>;
}

export function BudgetWorkspace({ initialMonth }: { initialMonth: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(initialMonth);
  const [status, setStatus] = useState<BudgetStatus | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [editing, setEditing] = useState(false);
  const readOnly = useReadOnly();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const latestLoad = useRef(0);
  // 從導覽換月份時元件不一定重新掛載，月份要跟著網址更新。
  const [syncedInitialMonth, setSyncedInitialMonth] = useState(initialMonth);
  if (initialMonth !== syncedInitialMonth) {
    setSyncedInitialMonth(initialMonth);
    if (initialMonth !== month) { setMonth(initialMonth); setEditing(false); setNotice(""); setError(""); }
  }

  const load = useCallback(async () => {
    const loadId = ++latestLoad.current;
    setError("");
    try {
      const [budgetResponse, settingsResponse] = await Promise.all([
        fetch(`/api/v1/budgets/${month}`, { cache: "no-store" }),
        fetch("/api/v1/settings", { cache: "no-store" }),
      ]);
      if (loadId !== latestLoad.current) return;
      if (budgetResponse.status === 401) { router.replace("/sign-in?expired=1"); return; }
      const result = await budgetResponse.json();
      if (!budgetResponse.ok) { setError(result.error?.message ?? "目前無法載入預算。"); return; }
      setStatus(result);
      if (settingsResponse.ok) {
        const settings = await settingsResponse.json();
        // 預算只設在大類，子類別的支出會併入大類。
        setCategories(settings.categories.filter((item: Category) => item.kind === "expense" && !item.archived && !item.parentCategoryId));
      }
    } catch {
      if (loadId === latestLoad.current) setError("目前無法載入預算。");
    }
  }, [month, router]);
  useEffect(() => {
    void Promise.resolve().then(load);
    window.addEventListener("ledger:updated", load);
    return () => window.removeEventListener("ledger:updated", load);
  }, [load]);
  useEffect(() => {
    window.history.replaceState(null, "", `/budgets/${month}`);
  }, [month]);

  const goToMonth = (next: string) => { setMonth(next); setEditing(false); setNotice(""); setError(""); };

  async function copyPrevious() {
    setBusy(true); setError(""); setNotice("");
    const response = await fetch(`/api/v1/budgets/${month}/copy-previous`, { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!response) { setError("連線失敗，無法確認是否已複製。請重新載入確認。"); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "複製上月預算失敗"); return; }
    setStatus(result); setNotice("已複製上月預算，可再依本月調整。");
  }

  // 切換月份時舊資料還留在 state，只有月份相符才能顯示，否則會把別月的數字掛在新月份底下。
  const current = status?.month === month ? status : null;
  const total = current?.total;
  const remaining = total?.remaining ?? 0;
  return <main id="main-content" tabIndex={-1} className="page-wrap budget-page">
    <div className="page-heading budget-heading"><div><h1>{monthLabel(month)} 預算</h1><InfoTip label="預算怎麼保存">每個月份獨立保存，修改這個月不會影響其他月份。</InfoTip></div>
      <MonthSwitcher value={month} currentMonth={taipeiToday().slice(0, 7)} label="預算月份" onChange={(next) => { if (next) goToMonth(next); }} />
    </div>
    {error && <div className="notice-banner budget-message" role="alert"><p>{error}</p><Button variant="default" onClick={() => void load()}>重新載入</Button></div>}
    {notice && <p className="form-success budget-message" role="status">{notice}</p>}
    {!current ? !error && <section className="panel page-fill"><p role="status">載入預算中…</p></section> : editing ? <section className="panel budget-edit-panel page-fill">
      <h2>設定 {monthLabel(month)} 預算</h2>
      <BudgetEditForm month={month} current={current} categories={categories}
        onCancel={() => setEditing(false)}
        onStart={() => { setError(""); setNotice(""); }}
        onError={setError}
        onSaved={(result) => {
          setStatus(result); setEditing(false);
          setNotice(result.categorySumExceedsTotal ? `已儲存。分類預算合計 ${plainAmount(result.categoryBudgetSum)} 大於總支出預算 ${plainAmount(result.total.budgetAmount ?? 0)}。` : "預算已儲存");
        }} />
    </section> : !current.configured ? <section className="panel budget-empty page-fill">
      <LedgerEmpty order={2} title={`${monthLabel(month)}還沒有預算`} description={!readOnly && "可以從空白開始，或複製上月設定後再調整。"} actions={!readOnly && <><Button variant="light" onClick={() => { setEditing(true); setNotice(""); }}>空白開始</Button><Button disabled={!current.previousMonthCopyable} loading={busy} onClick={() => void copyPrevious()}>{busy ? "複製中…" : "複製上月"}</Button></>} note={!readOnly && !current.previousMonthCopyable && "上月沒有可複製的預算。"} />
      <div className="budget-empty-summary"><span>已使用 <strong>{signedNtd(current.total.used)}</strong></span><span>實際收入 <strong>{ntd(current.actualIncome)}</strong></span></div>
    </section> : <>
      {current.categorySumExceedsTotal && <div className="budget-callout">分類預算合計 {plainAmount(current.categoryBudgetSum)} 大於總支出預算 {plainAmount(total?.budgetAmount ?? 0)}。</div>}
      <section className="card-row budget-grid page-fill">
        <div className="card-stack budget-stack">
          <article className="panel budget-total-panel"><div className="section-title"><h2>總支出預算</h2>{!readOnly && <Button variant="light" onClick={() => { setEditing(true); setNotice(""); }}>編輯預算</Button>}</div>
            {total?.budgetAmount === null ? <div className="budget-unset">未設定總預算</div> : <>
              <div className="budget-figures">
                <div className="budget-figure budget-used-figure"><span className="budget-figure-label">已使用</span><span className="budget-expense-value">{signedNtd(total?.used ?? 0)}</span></div>
                <div className="budget-figure budget-remaining"><span className="budget-figure-label">{remaining < 0 ? "超支" : "剩餘"}</span><span className={`budget-remaining-value${remaining < 0 ? " expense" : ""}`}>{ntd(remaining)}</span></div>
              </div>
              <div className="budget-progress"><i className={remaining < 0 ? "over" : ""} style={{ width: `${total?.progressPercent ?? 0}%` }} /></div>
              <div className="budget-progress-meta"><span>預算 {ntd(total?.budgetAmount ?? 0)}</span><span>{total?.budgetAmount === 0 ? "本月不花" : `${total?.usageRatio}%`}</span></div>
            </>}
            {total?.netNegative && <p className="form-error">退款超過當月消費，淨額 −{ntd(total.used)}。</p>}
          </article>
          <BudgetCategoryPanel categories={current.categories} />
        </div>
        <div className="card-stack budget-stack">
          <BudgetIncomePanel expectedIncome={current.expectedIncome} actualIncome={current.actualIncome} />
          <UpcomingInstallmentsPanel periods={current.upcomingInstallments.periods} />
        </div>
      </section>
    </>}
  </main>;
}
