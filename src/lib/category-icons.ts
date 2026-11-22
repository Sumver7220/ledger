import {
  Baby, Beer, BookOpen, Briefcase, Bus, Cake, Car, Clapperboard, Coffee, CreditCard, CupSoda, Dumbbell, Fuel, Gamepad2,
  Gift, GraduationCap, HandCoins, HeartPulse, House, Landmark, Laptop, Music, PawPrint, PiggyBank, Pill, Plane, Receipt,
  Repeat, Scissors, Shield, Shirt, ShoppingBag, ShoppingCart, Smartphone, Sofa, Sparkles, Stethoscope, Ticket, Train,
  TrendingUp, Tv, Undo2, Users, Utensils, Wallet, Wifi, Zap, type LucideIcon,
} from "lucide-react";

/** 分類圖示的底色組；實際色值在 CSS 的 .category-tile[data-tone] 依明暗主題定義。 */
export type CategoryTone = "blue" | "orange" | "rose" | "sage" | "violet" | "slate" | "sand";

export type CategoryIcon = { icon: LucideIcon; tone: CategoryTone };

// 依名稱關鍵字對應圖示。分類表目前沒有圖示欄位（2026-11-22 決定先自動對應、之後再加自選）。
// 越具體的字放越前面：「早餐」要比「餐」先比對到。
const RULES: [RegExp, LucideIcon, CategoryTone][] = [
  [/薪|工資|獎金|收入|兼職/, Briefcase, "blue"],
  [/投資|股|基金|利息|股息/, TrendingUp, "blue"],
  [/存錢|儲蓄|存款/, PiggyBank, "blue"],
  [/退款/, Undo2, "blue"],
  [/飲料|手搖|咖啡|茶/, CupSoda, "orange"],
  [/早餐|早午餐|下午茶/, Coffee, "orange"],
  [/酒|啤酒/, Beer, "orange"],
  [/甜點|蛋糕/, Cake, "orange"],
  [/餐|飯|食|吃|宵夜|便當|外送/, Utensils, "orange"],
  [/超市|雜貨|生鮮|全聯|量販/, ShoppingCart, "orange"],
  [/油|加油/, Fuel, "slate"],
  [/捷運|高鐵|火車|台鐵/, Train, "slate"],
  [/計程車|停車|汽車|機車|車/, Car, "slate"],
  [/交通|公車|通勤/, Bus, "slate"],
  [/旅|機票|住宿|飯店/, Plane, "sage"],
  [/房租|租金|房貸|居住|住|房/, House, "blue"],
  [/水電|電費|水費|瓦斯|公用/, Zap, "sand"],
  [/網路|寬頻/, Wifi, "sand"],
  [/手機|電話|通訊|電信/, Smartphone, "sage"],
  [/電腦|筆電|3C|數位|電子/, Laptop, "slate"],
  [/訂閱|串流|Netflix|Spotify|YouTube|Disney/i, Tv, "violet"],
  [/電影|影/, Clapperboard, "violet"],
  [/音樂|演唱/, Music, "violet"],
  [/票|展覽|門票/, Ticket, "violet"],
  [/遊戲|娛樂|休閒/, Gamepad2, "violet"],
  [/禮物|送禮|紅包/, Gift, "rose"],
  [/交際|社交|聚會|朋友|約會/, Users, "rose"],
  [/衣|服飾|鞋|穿/, Shirt, "rose"],
  [/美容|美髮|保養|剪髮/, Scissors, "rose"],
  [/購物|網購|日用|生活用品/, ShoppingBag, "rose"],
  [/家具|家居|家用/, Sofa, "sand"],
  [/藥/, Pill, "sage"],
  [/醫|診|看病|牙/, Stethoscope, "sage"],
  [/健康|保健/, HeartPulse, "sage"],
  [/運動|健身|球/, Dumbbell, "sage"],
  [/保險/, Shield, "slate"],
  [/學|課|教育|補習/, GraduationCap, "blue"],
  [/書|閱讀/, BookOpen, "blue"],
  [/寵物|貓|狗/, PawPrint, "sand"],
  [/小孩|育兒|嬰/, Baby, "sand"],
  [/稅|規費|罰/, Landmark, "slate"],
  [/借|還款|往來/, HandCoins, "slate"],
  [/卡費|分期/, CreditCard, "slate"],
  [/固定|定期/, Repeat, "slate"],
  [/其他|雜/, Sparkles, "sand"],
];

const FALLBACK: CategoryIcon = { icon: Receipt, tone: "sand" };
const INCOME_FALLBACK: CategoryIcon = { icon: Wallet, tone: "blue" };

/**
 * 依名稱挑圖示：依序試每個名稱（例如子類別、父分類、項目名稱），第一個比對到的就用。
 * 都對不到時，收入用錢包、其他用收據。
 */
export function categoryIcon(names: (string | null | undefined)[], kind: "income" | "expense" = "expense"): CategoryIcon {
  for (const name of names) {
    if (!name) continue;
    const rule = RULES.find(([pattern]) => pattern.test(name));
    if (rule) return { icon: rule[1], tone: rule[2] };
  }
  return kind === "income" ? INCOME_FALLBACK : FALLBACK;
}
