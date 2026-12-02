"use client";

import { useReadOnly } from "@/components/partner-view";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronLeft, SlidersHorizontal, XIcon } from "lucide-react";
import { Button, Pill, SegmentedControl, Select, Skeleton, Stack, TextInput } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { MonthSwitcher } from "@/components/month-switcher";
import { plainAmount, shortDate, taipeiToday as today } from "@/lib/format";
import type { Schemas } from "@/contracts";
import { DetailReturnContext, RecordRow, recordKey } from "@/components/record-row";
import { RecordsCalendar, dayTitle } from "@/components/records-calendar";
import { RecordsPager } from "@/components/records-pager";
import { GuardedLink, useNavigationGuard } from "@/components/navigation-guard";
import { categorySelectData } from "@/lib/categories";
import { recordsChannelFilters, recordsChannelLabel, type RecordsChannelFilter } from "@/lib/entry-channel";
import { finishRecordsRestart, isRecordsRestartPending, recordsRestartVersion, subscribeRecordsRestart } from "@/lib/records-restart";

type PaymentSource = Schemas["PaymentSource"];
type WorkspaceData = Schemas["RecordsPage"];
type RecordItem = Schemas["RecordItem"];
// N01 精確條件：只能由分析下鑽或網址帶入，各自以條件標籤呈現並可移除。
type ExactFilters = { merchant?: string; noMerchant?: boolean; title?: string; categoryScope?: "direct" };

const thisMonth = () => today().slice(0, 7);

// 伺服器已依日期由新到舊排好；這裡只依月份切段，跨月時才顯示月份標題。
const recordDate = (item: RecordItem) => item.transaction?.transactionDate ?? item.refund?.refundDate ?? item.debt?.occurredOn ?? "";
function groupByMonth(items: RecordItem[]) {
  const groups: { month: string; items: RecordItem[] }[] = [];
  for (const item of items) {
    const month = recordDate(item).slice(0, 7);
    if (groups.at(-1)?.month !== month) groups.push({ month, items: [] });
    groups.at(-1)!.items.push(item);
  }
  return groups;
}

// P4：只有支出結果含退款時補充完整條件的消費／退款分項；混合收入或往來的列表只顯示總筆數，避免分項加不起來。
function recordCountText(page: WorkspaceData, recordType: string) {
  if (recordType !== "expense" || page.counts.refund === 0) return `${page.count} 筆`;
  return `${page.count} 筆（消費 ${page.counts.expense} 筆、退款 ${page.counts.refund} 筆）`;
}

type DailyTotals = Schemas["DailyTotals"];

// 日期標題旁的當日合計取自伺服器的 days（與月曆同一份），不從這一頁的列加總；沒有 days（全部月份、自訂期間）就只寫日期。
function DayTotal({ totals }: { totals: DailyTotals | undefined }) {
  if (!totals || (totals.expense === 0 && totals.income === 0)) return null;
  return <span className="record-day-total">
    {totals.expense > 0 && <span className="expense">{plainAmount(totals.expense)}</span>}
    {totals.expense < 0 && <span className="income">退款 {plainAmount(totals.expense)}</span>}
    {totals.income > 0 && <span className="income">+{plainAmount(totals.income)}</span>}
  </span>;
}

function RecordList({ items, days }: { items: RecordItem[]; days: DailyTotals[] | null }) {
  const totalsByDate = new Map((days ?? []).map((day) => [day.date, day]));
  const groups = groupByMonth(items);
  const showMonths = groups.length > 1;
  return <div className="record-list">{groups.map((group) => <Fragment key={group.month}>
    {showMonths && <h2 className="record-month-heading">{formatLedgerMonth(group.month)}</h2>}
    {group.items.map((item, index) => <Fragment key={recordKey(item)}>
      {/* 同一天的紀錄排在一起，日期只在每天第一筆前寫一次，列裡不再重複。 */}
      {recordDate(item) !== recordDate(group.items[index - 1] ?? ({} as RecordItem)) && <h3 className="record-day-heading"><span>{dayTitle(recordDate(item))}</span><DayTotal totals={totalsByDate.get(recordDate(item))} /></h3>}
      <RecordRow item={item} />
    </Fragment>)}
  </Fragment>)}</div>;
}

// 桌面上清單在卡片內捲動，瀏覽器不會替它記住位置：從明細頁返回時，用同一組條件找回上次捲到的地方。
const SCROLL_STORAGE_KEY = "ledger:records-scroll";
function readSavedScroll(userId: string): { key: string; queryKey: string; top: number; windowTop: number; cursors: (string | null)[]; page: number; selected: string } | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(`${SCROLL_STORAGE_KEY}:${userId}`) ?? "null");
    return saved && typeof saved.key === "string" && typeof saved.queryKey === "string" && Number.isFinite(saved.top) && Number.isFinite(saved.windowTop) && Array.isArray(saved.cursors) && saved.cursors[0] === null && saved.cursors.every((item: unknown) => item === null || typeof item === "string") && Number.isInteger(saved.page) && saved.page >= 0 && saved.page < saved.cursors.length && typeof saved.selected === "string" ? saved : null;
  } catch {
    return null;
  }
}

type RecordsWorkspaceProps = Parameters<typeof Workspace>[0];

/**
 * Next 的 Activity 會保留離開的頁面狀態。push／replace（主導覽、側欄搜尋、明細返回）要以網址重新建立工作區：
 * 明細返回由網址＋暫存還原頁次與位置（F07）。瀏覽器上一頁／下一頁的 bfcacheId 不變，狀態照常保留。
 * 主導覽另外明確標記「重新開始」（records-restart）：同頁導覽 bfcacheId 不變也會重建，且不沿用舊參數與暫存的頁次、位置、選日。
 */
export function RecordsWorkspace(props: RecordsWorkspaceProps) {
  const { bfcacheId } = useRouter();
  const restart = useSyncExternalStore(subscribeRecordsRestart, recordsRestartVersion, () => 0);
  return <Workspace key={`${bfcacheId}:${restart}`} {...props} />;
}

function Workspace(props: { initialReturnTo?: string; initialExact?: ExactFilters; initialView?: "list" | "calendar"; initialMonth?: string; initialRecordType?: "expense" | "income" | "debt"; initialPaymentSourceId?: string; initialQuery?: string; initialCategoryId?: string; initialDateRange?: { from: string; to: string }; initialChannel?: RecordsChannelFilter }) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const { userId } = useNavigationGuard();
  // 主導覽重新開始：同頁點擊時伺服器的新參數還沒回來，所以直接用預設條件（本月、列表、第一頁），不看舊參數。
  const [restarting] = useState(isRecordsRestartPending);
  const { initialReturnTo, initialExact, initialView, initialMonth, initialRecordType, initialPaymentSourceId, initialQuery, initialCategoryId, initialDateRange, initialChannel } = restarting ? {} : props;
  useEffect(() => { if (restarting) finishRecordsRestart(); }, [restarting]);
  const [savedPosition] = useState(() => typeof window === "undefined" || restarting ? null : readSavedScroll(userId));
  // 月曆一次只看一個月：網址帶月曆卻沒有單一月份時，改看期間開始的月份或本月（002 FR-002）。
  const [view, setView] = useState<"list" | "calendar">(initialView ?? "list");
  const calendarStart = initialView === "calendar" && (initialDateRange || initialMonth === "");
  const [dateRange, setDateRange] = useState(calendarStart ? null : initialDateRange ?? null);
  const [month, setMonth] = useState(calendarStart ? (initialDateRange?.from.slice(0, 7) ?? thisMonth()) : initialDateRange ? "" : initialMonth ?? thisMonth());
  const [pickedDate, setPickedDate] = useState("");
  const [categoryId, setCategoryIdState] = useState(initialCategoryId ?? "");
  const [exact, setExact] = useState<ExactFilters>(initialExact ?? {});
  // 返回花費分析（N01）：只是導覽脈絡，跟著頁面網址與明細往返，不進 requestKey（API 與分頁暫存）。
  const [returnTo] = useState(initialReturnTo);
  // 「只含直接記在大類」依附在分類條件上：換分類或移除分類時一併移除。
  const setCategoryId = (next: string) => {
    setCategoryIdState(next);
    if (next !== categoryId) setExact((value) => ({ ...value, categoryScope: undefined }));
  };
  const [categories, setCategories] = useState<Schemas["Settings"]["categories"]>([]);
  const [recordType, setRecordType] = useState(initialRecordType ?? "");
  const [paymentSourceId, setPaymentSourceId] = useState(initialPaymentSourceId ?? "");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [channel, setChannel] = useState<RecordsChannelFilter | "">(initialChannel ?? "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const advancedFilterCount = [recordType, categoryId, paymentSourceId, channel].filter(Boolean).length;
  const queryText = query.trim();
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [dataKey, setDataKey] = useState<string | null>(null);
  const [dataFilterKey, setDataFilterKey] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sources, setSources] = useState<PaymentSource[]>([]);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const latestLoad = useRef(0);
  const recordsRequest = useRef<AbortController | null>(null);
  const previousQuery = useRef(queryText);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingRestore = useRef<number | null | undefined>(undefined);
  const pageNavigation = useRef(false);
  // 最後一次的捲動位置（記憶體）：Next 的 Activity 隱藏頁面時用 display:none，卡片內捲動會歸零，重新顯示時要捲回去。
  const lastPosition = useRef<{ key: string; top: number; windowTop: number } | null>(null);
  const listKeyRef = useRef("");

  const params = new URLSearchParams();
  if (month) params.set("month", month);
  if (dateRange) { params.set("from", dateRange.from); params.set("to", dateRange.to); }
  if (recordType) params.set("recordType", recordType);
  if (categoryId) params.set("categoryId", categoryId);
  if (categoryId && exact.categoryScope) params.set("categoryScope", exact.categoryScope);
  if (exact.merchant) params.set("merchant", exact.merchant);
  else if (exact.noMerchant) params.set("noMerchant", "1");
  if (exact.title) params.set("title", exact.title);
  if (paymentSourceId) params.set("paymentSourceId", paymentSourceId);
  if (channel) params.set("channel", channel);
  if (query.trim()) params.set("q", query.trim());
  const requestKey = params.toString();
  const [pagination, setPagination] = useState(() => ({ key: requestKey, cursors: savedPosition?.queryKey === requestKey ? savedPosition.cursors : [null] as (string | null)[], page: savedPosition?.queryKey === requestKey ? savedPosition.page : 0 }));
  if (pagination.key !== requestKey) setPagination({ key: requestKey, cursors: [null], page: 0 });
  const activePage = pagination.key === requestKey ? pagination : { key: requestKey, cursors: [null], page: 0 };
  const apiParams = new URLSearchParams(requestKey);
  if (activePage.cursors[activePage.page]) apiParams.set("cursor", activePage.cursors[activePage.page]!);
  const apiKey = apiParams.toString();
  const listKey = `${view}|${apiKey}`;
  const shownKey = useRef(listKey);
  const current = dataKey === apiKey ? data : null;
  const summary = dataFilterKey === requestKey ? data : null;
  const error = failure?.key === apiKey ? failure.message : "";
  const updating = isLoading || (!current && !error);

  const loadSettings = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/v1/settings", { cache: "no-store", signal });
      if (!response.ok) throw new Error();
      const settings = await response.json() as Schemas["Settings"];
      if (signal?.aborted) return;
      setSources(settings.paymentSources);
      setCategories(settings.categories);
      setSettingsError("");
    } catch {
      if (!signal?.aborted) setSettingsError("目前無法載入分類與付款來源，既有篩選仍會保留。");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => { if (!controller.signal.aborted) void loadSettings(controller.signal); });
    const refresh = () => { void loadSettings(controller.signal); };
    window.addEventListener("ledger:settings-updated", refresh);
    return () => { controller.abort(); window.removeEventListener("ledger:settings-updated", refresh); };
  }, [loadSettings]);

  const load = useCallback(async (key: string) => {
    recordsRequest.current?.abort();
    const controller = new AbortController();
    recordsRequest.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    const loadId = ++latestLoad.current;
    setIsLoading(true);
    setFailure(null);
    try {
      const recordsResponse = await fetch(`/api/v1/records?${key}`, { cache: "no-store", signal: controller.signal });
      if (loadId !== latestLoad.current || controller.signal.aborted) return;
      if (recordsResponse.status === 401) { router.replace("/sign-in?expired=1"); return; }
      const records = await recordsResponse.json();
      if (loadId !== latestLoad.current || controller.signal.aborted) return;
      if (!recordsResponse.ok) { setFailure({ key, message: records.error?.message ?? "讀取紀錄失敗" }); return; }
      setData(records);
      const filters = new URLSearchParams(key); filters.delete("cursor");
      setDataFilterKey(filters.toString());
      setDataKey(key);
    } catch {
      if (loadId === latestLoad.current && (!controller.signal.aborted || timedOut)) {
        setFailure({ key, message: timedOut ? "讀取紀錄逾時，請重試。" : "目前無法載入紀錄，請稍後重試。" });
      }
    } finally {
      window.clearTimeout(timeout);
      if (recordsRequest.current === controller) recordsRequest.current = null;
      if (loadId === latestLoad.current) setIsLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const delay = previousQuery.current === queryText ? 0 : 300;
    previousQuery.current = queryText;
    const timer = window.setTimeout(() => { void load(apiKey); }, delay);
    const refresh = () => { void load(apiKey); };
    window.addEventListener("ledger:updated", refresh);
    return () => {
      window.clearTimeout(timer);
      recordsRequest.current?.abort();
      window.removeEventListener("ledger:updated", refresh);
    };
  }, [apiKey, queryText, load]);

  // 目前條件對應的網址：寫回網址列，也是進入明細時帶去的返回目標（F07）。
  const pageParams = new URLSearchParams();
  // 網址沒有月份時預設本月，所以清除月份要明確寫成 all，重新整理才不會回到本月。
  if (month) pageParams.set("month", month);
  else if (!dateRange) pageParams.set("month", "all");
  if (view === "calendar") pageParams.set("view", "calendar");
  for (const [key, value] of new URLSearchParams(requestKey)) if (key !== "month") pageParams.set(key, value);
  if (returnTo) pageParams.set("returnTo", returnTo);
  const pageUrl = `/records?${pageParams}`;
  // 路由網址改變時也重寫一次：主導覽完成後 Next 會把網址設成 /records，這裡補回目前條件，讓 UI 與網址一致。
  const routerSearch = useSearchParams().toString();
  useEffect(() => {
    window.history.replaceState(null, "", pageUrl);
  }, [pageUrl, routerSearch]);

  const switchView = (next: "list" | "calendar") => {
    if (next === view) return;
    setView(next);
    if (next === "calendar" && !month) {
      setMonth(dateRange?.from.slice(0, 7) ?? thisMonth());
      setDateRange(null);
    }
  };
  // 選取的日期：本月預設今天，其他月份預設 1 日；換月份後自動回到預設（002 FR-012）。
  // 「今天」以伺服器回傳的日期為準（RecordsPage.today），不用瀏覽器時間。
  const serverToday = current?.today ?? today();
  // 暫存的選取日期只在同一組條件時還原（從明細返回）；主導覽重新開始時不沿用。
  const restoredDate = savedPosition?.queryKey === requestKey ? savedPosition.selected : "";
  const chosenDate = pickedDate || restoredDate;
  const selectedDate = month && chosenDate.startsWith(`${month}-`) ? chosenDate : serverToday.startsWith(`${month}-`) ? serverToday : `${month}-01`;
  const openEntryOn = (date: string) => window.dispatchEvent(new CustomEvent("ledger:open-entry", { detail: { date } }));

  const clearFilter = (key: "month" | "recordType" | "categoryId" | "paymentSourceId" | "channel" | "q" | "merchant" | "noMerchant" | "title") => {
    if (key === "merchant" || key === "noMerchant" || key === "title") setExact((value) => ({ ...value, [key]: undefined }));
    if (key === "month") { setMonth(""); setDateRange(null); }
    if (key === "categoryId") setCategoryId("");
    if (key === "recordType") setRecordType("");
    if (key === "paymentSourceId") setPaymentSourceId("");
    if (key === "channel") setChannel("");
    if (key === "q") setQuery("");
  };

  // 第一次拿到資料時，條件和上次離開時相同就捲回原位；之後條件一變就回到清單頂端，重新載入同一組條件則不動。
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !current) return;
    if (pendingRestore.current === undefined) {
      const saved = savedPosition;
      pendingRestore.current = saved?.key === listKey ? saved.top : null;
      // 從明細返回時不讓 Next 自動捲動（F07）；沒有可還原的位置就從頂端開始。
      if (pendingRestore.current === null && window.scrollY > 0) window.scrollTo(0, 0);
    }
    if (pendingRestore.current !== null) {
      element.scrollTop = pendingRestore.current;
      if (savedPosition?.key === listKey) window.scrollTo(0, savedPosition.windowTop);
      pendingRestore.current = null;
    } else if (shownKey.current !== listKey) {
      element.scrollTop = 0;
    }
    if (pageNavigation.current) { element.scrollIntoView({ block: "start" }); pageNavigation.current = false; }
    shownKey.current = listKey;
    listKeyRef.current = listKey;
  }, [current, listKey, savedPosition]);

  // 頁面被 Activity 保留後重新顯示（例如從明細返回同一組條件）：effect 會重新掛上，這裡捲回離開前的位置。
  // 必須在下方記錄位置的 effect 之前執行，否則會先把歸零後的位置存起來。
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const last = lastPosition.current;
    if (!element || !last || last.key !== listKeyRef.current) return;
    element.scrollTop = last.top;
    window.scrollTo(0, last.windowTop);
  }, []);

  const cursorList = JSON.stringify(activePage.cursors);
  const pageIndex = activePage.page;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !current) return;
    let position = { top: element.scrollTop, windowTop: window.scrollY };
    let timer: number | undefined;
    const save = () => { lastPosition.current = { key: listKey, ...position }; try { window.sessionStorage.setItem(`${SCROLL_STORAGE_KEY}:${userId}`, JSON.stringify({ key: listKey, queryKey: requestKey, ...position, cursors: JSON.parse(cursorList), page: pageIndex, selected: selectedDate })); } catch { /* 暫存被停用時仍可繼續查詢。 */ } };
    const remember = () => { position = { top: element.scrollTop, windowTop: window.scrollY }; window.clearTimeout(timer); timer = window.setTimeout(save, 120); };
    element.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("scroll", remember, { passive: true });
    save();
    return () => { window.clearTimeout(timer); save(); element.removeEventListener("scroll", remember); window.removeEventListener("scroll", remember); };
  }, [current, listKey, requestKey, cursorList, pageIndex, selectedDate, userId]);


  const navigatePage = (page: number, cursor?: string) => {
    pageNavigation.current = true;
    setPagination({ key: requestKey, page, cursors: cursor ? [...activePage.cursors.slice(0, activePage.page + 1), cursor] : activePage.cursors });
  };

  // 已套用條件是 Mantine Pill；長名稱照樣換行（見 records.css）。Pill 的移除鈕預設 aria-hidden、tabIndex -1（給 PillsInput 用 Backspace 刪），
  // 這裡是獨立按鈕，要能被鍵盤聚焦與朗讀「移除○○條件」，所以蓋回來。
  const chip = (label: string | undefined, removeLabel: string, key: Parameters<typeof clearFilter>[0], removable = true) => <Pill data-testid="record-filter-chip" classNames={{ root: "filter-chip", label: "filter-chip-label", remove: "filter-chip-remove" }} withRemoveButton={removable} onRemove={() => clearFilter(key)} removeButtonProps={{ "aria-label": removeLabel, tabIndex: 0, "aria-hidden": false, icon: <XIcon size={14} strokeWidth={1.8} aria-hidden /> }}>{label}</Pill>;
  const sourceLabel = (source: PaymentSource) => `${source.name}${source.archived ? "（已封存）" : ""}`;
  const chosenSource = sources.find((source) => source.paymentSourceId === paymentSourceId);
  const sourceName = chosenSource ? sourceLabel(chosenSource) : "已選付款來源（資料暫未載入）";
  const sourceOptions = sources.map((source) => ({ value: source.paymentSourceId, label: sourceLabel(source) }));
  if (paymentSourceId && !chosenSource) sourceOptions.push({ value: paymentSourceId, label: sourceName });
  const archivedSuffix = (category: Schemas["Category"]) => (category.archived ? "（已封存）" : "");
  const chosenCategory = categories.find((category) => category.categoryId === categoryId);
  const categoryOptions = categorySelectData(categories, undefined, archivedSuffix);
  const categoryName = chosenCategory ? categoryOptions.find((option) => option.value === chosenCategory.categoryId)?.label ?? chosenCategory.name : "已選分類（資料暫未載入）";
  if (categoryId && !chosenCategory) categoryOptions.push({ value: categoryId, label: categoryName });

  return <main id="main-content" tabIndex={-1} className="page-wrap records-page">
    <div className="page-heading">
      {returnTo ? <div className="records-heading-title">
        <GuardedLink className="debt-back-link records-back-link" href={returnTo} aria-label="返回花費分析"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />花費分析</GuardedLink>
        <h1>所有紀錄</h1>
      </div> : <h1>所有紀錄</h1>}
      <MonthSwitcher value={month || null} currentMonth={thisMonth()} label="月份" allowEmpty={view === "list"} emptyLabel={dateRange ? "自訂期間" : "全部月份"} onChange={(next) => { setDateRange(null); setMonth(next ?? ""); }} />
    </div>
    <section className="panel records-panel workbench-panel page-fill" aria-label="紀錄列表" aria-busy={updating} data-view={view}>
      <div className="records-toolbar" aria-label="紀錄篩選">
        <TextInput className="records-search" id="record-search" label="搜尋" type="search" aria-label="搜尋紀錄" placeholder="項目、備註、對象或金額" value={query} onChange={(event) => setQuery(event.target.value)} />
        <Button className="records-filter-toggle" variant={advancedFilterCount ? "light" : "default"} aria-controls="record-advanced-filters" aria-expanded={filtersOpen} leftSection={<SlidersHorizontal size={16} aria-hidden="true" />} rightSection={<ChevronDown size={14} aria-hidden="true" />} onClick={() => setFiltersOpen((open) => !open)}>篩選{advancedFilterCount > 0 ? ` ${advancedFilterCount}` : ""}</Button>
        <div className="records-advanced" id="record-advanced-filters" data-open={filtersOpen}>
          <Select id="record-type" label="類型" aria-label="類型" allowDeselect={false} value={recordType || "__all__"} onChange={(value) => setRecordType(value === "__all__" ? "" : value as typeof recordType)} data={[{ value: "__all__", label: "全部" }, { value: "income", label: "收入" }, { value: "expense", label: "支出" }, ...(recordType === "debt" ? [{ value: "debt", label: "往來" }] : [])]} />
          <Select id="record-category" label="分類" aria-label="分類" allowDeselect={false} value={categoryId || "__all__"} onChange={(value) => setCategoryId(value === "__all__" ? "" : value ?? "")} data={[{ value: "__all__", label: "全部" }, ...categoryOptions]} />
          <Select id="record-source" label="付款來源" aria-label="付款來源" allowDeselect={false} value={paymentSourceId || "__all__"} onChange={(value) => setPaymentSourceId(value === "__all__" ? "" : value ?? "")} data={[{ value: "__all__", label: "全部" }, ...sourceOptions]} />
          <Select id="record-channel" label="記帳來源" aria-label="記帳來源" allowDeselect={false} value={channel || "__all__"} onChange={(value) => setChannel(value === "__all__" ? "" : value as RecordsChannelFilter)} data={[{ value: "__all__", label: "全部" }, ...recordsChannelFilters]} />
        </div>
      </div>
      <div className="records-filters" aria-label="已套用條件">
        {month && chip(formatLedgerMonth(month), "移除日期條件", "month", view === "list")}
        {dateRange && chip(`${shortDate(dateRange.from)}至 ${shortDate(dateRange.to)}`, "移除日期條件", "month")}
        {categoryId && chip(exact.categoryScope === "direct" ? `${categoryName}（未細分）` : categoryName, "移除分類條件", "categoryId")}
        {recordType && chip(recordType === "expense" ? "支出" : recordType === "income" ? "收入" : "往來", "移除類型條件", "recordType")}
        {exact.merchant && chip(`商家：${exact.merchant}`, "移除商家條件", "merchant")}
        {!exact.merchant && exact.noMerchant && chip("未填商家", "移除未填商家條件", "noMerchant")}
        {exact.title && chip(`項目：${exact.title}`, "移除項目條件", "title")}
        {paymentSourceId && chip(sourceName, "移除付款來源條件", "paymentSourceId")}
        {channel && chip(recordsChannelLabel(channel), "移除記帳來源條件", "channel")}
        {query.trim() && chip(`「${query.trim()}」`, "移除搜尋條件", "q")}
      </div>
      {channel && <p className="records-filter-note">退款依原交易來源歸類</p>}
      <div className="records-summary">
        <div aria-live="polite">{summary ? <><strong>支出 {summary.totals.expense < 0 ? "+" : ""}{plainAmount(summary.totals.expense)}｜收入 {plainAmount(summary.totals.income)}</strong> <span>{recordCountText(summary, recordType)}</span>{updating && <span>・正在更新…</span>}</> : <strong>{error ? "目前無法取得合計" : "正在更新合計…"}</strong>}</div>
        <SegmentedControl className="view-toggle" aria-label="檢視方式" value={view} onChange={(next) => switchView(next as typeof view)} data={[{ value: "list", label: "列表" }, { value: "calendar", label: "月曆" }]} />
      </div>
      {settingsError && <div className="notice-banner records-error" role="alert"><p>{settingsError}</p><Button variant="default" onClick={() => void loadSettings()}>重試篩選選項</Button></div>}
      {error && <div className="notice-banner records-error" role="alert"><p>{error}{current ? "目前顯示上次載入的結果。" : ""}</p><Button variant="default" onClick={() => void load(apiKey)}>重試</Button>{pageIndex > 0 && !summary && <Button variant="default" onClick={() => navigatePage(0)}>回第一頁</Button>}</div>}
      <DetailReturnContext.Provider value={pageUrl}>
      <div className="workbench-scroll records-scroll" ref={scrollRef} tabIndex={0} role="region" aria-label="紀錄清單">
        {!current ? !error && <Stack role="status" aria-label="正在載入紀錄"><Skeleton height={56} /><Skeleton height={56} /></Stack>
          : view === "calendar" && month ? <RecordsCalendar month={month} today={serverToday} days={current.days ?? []} completeItems={pageIndex === 0 && !current.nextCursor ? current.items : undefined} filterKey={requestKey} selected={selectedDate} onSelect={setPickedDate} onAddEntry={openEntryOn} />
          : !current.items.length && current.count > 0 && pageIndex > 0 ? <p>此頁已沒有紀錄，請回第一頁查看。</p>
          : !current.items.length ? <LedgerEmpty order={2} title="沒有符合條件的紀錄" description="換個月份、清除條件，或直接記下一筆。" actions={<><Button variant="light" color="ledger" type="button" onClick={() => { setMonth(""); setDateRange(null); setRecordType(""); setCategoryId(""); setExact({}); setPaymentSourceId(""); setChannel(""); setQuery(""); }}>清除條件</Button>{!readOnly && <Button variant="default" type="button" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>}</>} />
          : <RecordList items={current.items} days={current.days} />}
      </div>
      </DetailReturnContext.Provider>
      {view === "list" && summary && <RecordsPager label="紀錄分頁" page={pageIndex} count={summary.count} hasNext={Boolean(current?.nextCursor)} busy={updating} onPrevious={() => navigatePage(pageIndex - 1)} onNext={() => { if (current?.nextCursor) navigatePage(pageIndex + 1, current.nextCursor); }} onFirst={() => navigatePage(0)} />}
    </section>
  </main>;
}
