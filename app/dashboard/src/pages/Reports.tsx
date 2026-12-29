import { useQueryClient } from "react-query";
import { useState } from "react";
import { useQuery } from "react-query";
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerOverlay,
  DrawerContent,
  DrawerHeader,
  DrawerCloseButton,
  Spinner,
} from "@chakra-ui/react";
import useGetUser from "hooks/useGetUser";
import { fetch, $fetch } from "service/http";
import { getAuthToken } from "utils/authStorage";
import "./reports.css";

type Row = Record<string, string | number | null | boolean>;
type Pairs = [string | number, string][];
type Data = {
  total: number;
  rows: Row[];
  current: Row;
  previous: Row;
  trend: [string, number][];
  product: Row[];
  admin: Row[];
  balance: number[];
};
type Options = {
  modes?: Record<string, string>;
  admins: Pairs;
  groups: Pairs;
  plans: Pairs;
  owner: boolean;
};
const names: Record<string, string> = {
  net: "خالص هزینه ادمین",
  issued:"ساخت غیرتستی",
  gifts:"هدیه",
  free_count:"رایگان و معاف",
  unclassified:"بدون قیمت و در انتظار تعیین",
  confirmed:"تعداد فروش با مبلغ ثبت‌شده",
  retail_total:"مبلغ ثبت‌شده مشتریان",
  estimated:"ارزش تعرفه‌های بدون مبلغ مشتری",
  reserved: "تمدید رزروی",
  trials: "اشتراک تست",
  unlimited: "فروش نامحدود",
  metered_count: "اشتراک مصرفی",
  no_charge: "بدون کسر اعتبار",
  plan_cost: "کسر بابت پلن",
  form_cost: "ساخت سفارشی",
  usage_cost: "تسویه مصرف",
  funded: "شارژ و انتقال دریافتی",
  sales: "تعداد فروش",
  created: "ساخت",
  renewed: "تمدید و رزرو",
  refund: "اعتبار برگشتی",
  volume: "حجم فروخته‌شده",
  days: "اعتبار زمانی",
  traffic: "مصرف واقعی",
  direct: "فروش مستقیم",
  children: "فروش زیرمجموعه",
  events: "رویدادها",
  incomplete: "داده ناقص",
  at: "زمان تهران",
  admin: "ادمین",
  group_name: "گروه دسترسی",
  kind: "عملیات",
  mode: "حسابداری",
  category: "وضعیت",
  name: "نام",
  charged: "کسر واقعی",
  refunded: "بازگشت",
  tariff: "تعرفه",
  retail: "قیمت مشتری",
  amount: "تغییر",
  before: "مانده قبل",
  after: "مانده بعد",
  unit: "واحد",
  counterparty: "طرف مقابل",
  id: "شناسه",
  key: "شناسه",
};
const words: Record<string, string> = {
  create: "ساخت",
  renew: "تمدید",
  reserve: "تمدید رزروی",
  form: "فرم سفارشی",
  usage: "مصرف واقعی",
  paid: "پرداخت تومانی",
  trial: "تست",
  waived: "معاف",
  free: "رایگان",
  time: "اعتبار زمانی",
  metered: "مصرفی",
  uncharged: "بدون کسر",
  refund: "بازگشت",
  unknown: "اطلاعات ناقص",
  USER_CREDIT: "زمانی",
  USED_TRAFFIC: "مصرفی",
  ALLOCATED_TRAFFIC: "حجمی",
  LEGACY_COMPAT: "قدیمی",
  SEAT_CREDIT: "ظرفیت",
  toman: "تومان",
  days: "کاربرروز",
  user_credit: "اعتبار زمانی",
  seat_credit: "ظرفیت",
  traffic_credit: "بایت",
  grant: "شارژ یا انتقال",
  reclaim: "برداشت",
  purchase_refund: "بازگشت خرید",
  allocated_refund: "بازگشت حجم",
  usage_settlement: "تسویه مصرف",
  plan_transfer: "تغییر گروه",
  form_create: "فرم سفارشی",
  form_adjust: "تعدیل فرم",
};
const num = (n: number) =>
  n.toLocaleString("fa-IR", { maximumFractionDigits: 4 });
function show(k: string, v: Row[string]) {
  if (v == null) return k === "retail" ? "ثبت نشده" : "—";
  if (typeof v === "boolean") return v ? "بله" : "خیر";
  if (k === "date") return String(v).replace(/[0-9]/g, (x) => num(Number(x)));
  if (k === "at")
    return new Date(String(v) + "Z").toLocaleString("fa-IR", {
      timeZone: "Asia/Tehran",
      dateStyle: "short",
      timeStyle: "short",
    });
  if (["kind", "mode", "category", "unit"].includes(k))
    return (
      words[String(v)] ||
      words[String(v).replace(/^(time|plan)_/, "")] ||
      "سایر"
    );
  if (typeof v === "number") {
    if (k === "volume" || k === "traffic")
      return num(v / 1073741824) + " گیگابایت";
    if (k === "days") return num(v / 30);
    return (
      num(v) +
      (["retail_total", "estimated", "net", "refund", "charged", "refunded", "tariff", "retail"].includes(k)
        ? " تومان"
        : "")
    );
  }
  return String(v);
}
const choices = (keys: string): Pairs =>
  keys.split(" ").map((k) => [k, words[k] || names[k]]);
const defaults: Record<string, string> = {
  period: "today",
  branch: "all",
  interval: "day",
  sort: "at",
  view: "admin",
};
export function Reports({
  initialFinance = false,
}: {
  initialFinance?: boolean;
}) {
  const cache=useQueryClient();
  const [finance, journal] = useState(initialFinance);
  const [chart, toggleChart] = useState(false);
  const [unit, setUnit] = useState("");
  const [ascending, setAscending] = useState(false);
  const [order, setOrder] = useState("at");
  const { userData } = useGetUser();
  const [f, set] = useState({
    ...defaults,
    view: "admin",
    sort: "net",
  } as Record<string, string>);
  const [extra, expand] = useState(false);
  const active = ["group", "mode", "kind", "category"].filter(
    (k) => f[k]
  ).length;
  const [offset, page] = useState(0),
    [detail, open] = useState<Row | null>(null),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const update = (k: string, v: string) => {
    if (finance && k === "unit") {
      setUnit(v);
      page(0);
      return;
    }
    if (finance && k === "sort") {
      setOrder(v);
      page(0);
      return;
    }
    set((old) => ({
      ...old,
      [k]: v,
      ...(k === "view" ? { sort: v === "all" ? "at" : "net" } : {}),
    }));
    page(0);
    open(null);
  };
  const options = useQuery<Options>(["report-options", userData.username], () =>
    fetch("/reports/options")
  );
  const journalFilters = {
    period: f.period,
    start: f.start,
    end: f.end,
    selected: f.selected,
    branch: f.branch,
    unit,
    sort: order,
    asc: ascending ? "true" : "",
    view: "finance",
  };
  const params = new URLSearchParams(
    Object.entries({
      ...(finance ? journalFilters : f),
      offset: String(offset),
    } as Record<string, string>).filter(([, v]) => v)
  );
  const valid =
    f.period !== "custom" ||
    [f.start, f.end].every((v) =>
      /^[0-9۰-۹]{4}[/-][0-9۰-۹]{1,2}[/-][0-9۰-۹]{1,2}$/.test(v)
    );
  const query = useQuery<Data>(
    ["reports", userData.username, params.toString()],
    () => fetch("/reports?" + params),
    { enabled: valid, retry: false }
  );
  const d = valid ? query.data : undefined;
  const grouped = !finance && f.view !== "all";
  async function save(view: string) {
    wait(true);
    fail(false);
    try {
      const fileParams = new URLSearchParams(params);
      fileParams.set("view", view);
      fileParams.delete("offset");
      if (view !== f.view) fileParams.set("sort", "at");
      const blob = await $fetch("/reports?" + fileParams + "&excel=true", {
        responseType: "blob",
        headers: { Authorization: "Bearer " + getAuthToken() },
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob as Blob);
      a.download = view + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const field = (k: string, label: string, list: Pairs = [], all = true) => (
    <label>
      {label}
      <select
        value={
          (finance ? (journalFilters as Record<string, string>)[k] : f[k]) || ""
        }
        onChange={(e) => update(k, e.target.value)}
      >
        {all && <option value="">همه</option>}
        {list.map(([id, n]) => (
          <option key={id} value={id}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
  const periods = [
    ["today", "امروز"],
    ["yesterday", "دیروز"],
    ["week", "هفته"],
    ["month", "ماه"],
    ["quarter", "سه ماه"],
    ["custom", "دلخواه"],
  ];
  const views = [
    ["admin", "ادمین‌ها"],
    ["product", "محصولات"],
    ["group", "گروه‌ها"],
    ["all", "ریز فروش"],
  ];
  const scopeMode =
    f.mode ||
    (f.selected && f.branch === "direct"
      ? options.data?.modes?.[f.selected]
      : "");
  const timeOnly = scopeMode === "USER_CREDIT";
  const cur = d?.current || {};
  const count = (key: string) => Number(cur[key] || 0);
  const monetary = !timeOnly || !!count("net") || !!count("refund");
  const columns = finance
    ? [
        "at",
        "admin",
        "kind",
        "unit",
        "amount",
        "before",
        "after",
        "counterparty",
      ]
    : grouped
    ? [
        "name",
        "created",
        "renewed",
        "sales",
        ...(count("confirmed")?["retail_total"]:[]),
        ...(count("days") ? ["days"] : []),
        ...(monetary ? ["net"] : []),
      ]
    : [
        "at",
        "admin",
        "name",
        "kind",
        "category",
        "retail",
        ...(count("days") ? ["days"] : []),
        ...(monetary ? ["net"] : []),
      ];
  const label = (k: string) =>
    k === "name"
      ? f.view === "admin"
        ? "ادمین"
        : f.view === "group"
        ? "گروه دسترسی"
        : "محصول"
      : names[k];
  const scale = Math.max(1, ...(d?.trend || []).map((t) => Math.abs(t[1])));
  const line = (text: string, value: string, em = false) => (
    <div className={"summary-line" + (em ? " total" : "")}>
      <span>{text}</span>
      <bdi>{value}</bdi>
    </div>
  );
  const metric = (key: string, em = false) =>
    line(names[key], show(key, cur[key] ?? 0), em);
  const cash = (key: string, em = false) =>
    line(names[key], num(count(key)), em);
  const switchJournal = () => {
    journal(!finance);
    page(0);
    open(null);
    expand(false);
    fail(false);
  };
  const asc = finance ? ascending : !!f.asc;
  return (
    <section className="nm-report" dir="rtl" lang="fa">
      <div className="nm-tools">
        <div className="nm-switch" role="group" aria-label="بازه شمسی">
          {periods.map(([k, v]) => (
            <button
              type="button"
              key={k}
              aria-pressed={f.period === k}
              onClick={() => update("period", k)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="nm-actions">
          <Button size="sm" variant="outline" onClick={switchJournal}>
            {finance ? "بازگشت به فروش" : "ریز مالی"}
          </Button>
          <select
            aria-label="خروجی اکسل"
            value=""
            disabled={!valid || busy || !d?.total}
            onChange={(e) => save(e.target.value)}
          >
            <option value="" disabled>
              {busy ? "در حال دریافت…" : "خروجی اکسل"}
            </option>
            {(finance ? [["finance", "ریز مالی"]] : views).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="nm-controls">
        {f.period === "custom" &&
          ["start", "end"].map((k, i) => (
            <label key={k}>
              {i ? "تا تاریخ" : "از تاریخ"}
              <input
                dir="ltr"
                placeholder="۱۴۰۵/۰۱/۰۱"
                value={f[k] || ""}
                onChange={(e) => update(k, e.target.value)}
              />
            </label>
          ))}

        {field("selected", "ادمین", options.data?.admins)}
        {!finance && field("plan", "محصول", options.data?.plans)}
        {finance &&
          field(
            "unit",
            "نوع اعتبار",
            choices("toman time traffic_credit seat_credit")
          )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={extra}
          onClick={() => expand(!extra)}
        >
          {extra ? "بستن فیلترها" : "فیلتر بیشتر"}
          {(finance ? 0 : active) + (f.branch !== "all" ? 1 : 0) > 0
            ? " • " + num((finance ? 0 : active) + (f.branch !== "all" ? 1 : 0))
            : ""}
        </Button>
        {(!!f.selected ||
          !!f.plan ||
          active > 0 ||
          f.branch !== "all" ||
          !!unit) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              set({
                ...defaults,
                sort: "net",
                period: f.period,
                start: f.start || "",
                end: f.end || "",
              });
              setUnit("");
              page(0);
            }}
          >
            پاک کردن
          </Button>
        )}
        {extra && (
          <>
            {field(
              "branch",
              "محدوده",
              [
                ["all", "همراه زیرمجموعه"],
                ["direct", "فقط مستقیم"],
                ["children", "فقط زیرمجموعه"],
              ],
              false
            )}
            {!finance && (
              <>
                {field("group", "گروه دسترسی", options.data?.groups)}
                {field(
                  "mode",
                  "حسابداری",
                  choices("USED_TRAFFIC ALLOCATED_TRAFFIC USER_CREDIT")
                )}
                {field(
                  "kind",
                  "عملیات",
                  choices("create renew reserve form usage")
                )}
                {field(
                  "category",
                  "وضعیت",
                  choices(
                    "paid time trial waived free metered uncharged refund usage unknown"
                  )
                )}
              </>
            )}
          </>
        )}
      </div>
      {finance && (
        <p>
          ریز مالی بر اساس بازه، ادمین و محدوده است. فیلتر محصول و نوع فروش
          اینجا اعمال نمی‌شود.
        </p>
      )}
      {!valid && <p role="status">تاریخ شروع و پایان را به شمسی وارد کنید.</p>}
      {error && <p role="alert">دریافت اکسل انجام نشد.</p>}
      {options.isError && <p role="alert">فیلترها دریافت نشدند.</p>}
      {query.isLoading && valid && <Spinner />}
      {query.isError && (
        <p role="alert">
          تاریخ و دسترسی را بررسی کنید. حداکثر بازه ۳۶۶ روز است.
        </p>
      )}
      {d && (
        <>
          {finance ? (
            <div className="nm-stats">
              {[
                "مانده فعلی (تومان)",
                "بدهی فعلی (تومان)",
                "اعتبار زمانی باقی‌مانده",
              ].map((x, i) => (
                <div key={x}>
                  {x}
                  <strong>{num(d.balance[i] / (i === 2 ? 30 : 1))}</strong>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="nm-summary">
                <div>
                  <h3>اشتراک‌ها</h3>
                  {metric("sales", true)}
                  {line("ساخت غیرتستی",num(count("issued")))}
                  {line("اشتراک جدید تجاری", num(count("created")))}
                  {line("فروش مستقیم / زیرمجموعه",num(count("direct"))+" / "+num(count("children")))}
                  {line(
                    "تمدید عادی",
                    num(count("renewed") - count("reserved"))
                  )}
                  {metric("reserved")}
                  {!!count("unlimited") && metric("unlimited")}
                  {!!count("trials") && metric("trials")}
                  {!!count("free_count") && metric("free_count")}
                  {!!count("gifts") && metric("gifts")}
                  {!!count("unclassified") && metric("unclassified")}
                  {!!count("metered_count") && metric("metered_count")}
                </div>
                <div>
                  <h3>{monetary ? "مالی · تومان" : "اعتبار زمانی"}</h3>
                  {line("مبلغ مشتریان · تومان",count("confirmed")?num(count("retail_total"))+" ("+num(count("confirmed"))+" فروش)":"ثبت نشده",true)}
                  {!!count("estimated")&&line("تعرفه بدون مبلغ مشتری · تومان",num(count("estimated")))}
                  {monetary && (
                    <>
                      {cash("net")}
                      {cash("plan_cost")}
                      {cash("form_cost")}
                      {cash("usage_cost")}
                      {cash("refund")}
                    </>
                  )}
                  {(timeOnly || !!count("days")) &&
                    line(
                      "اعتبار مصرف‌شده",
                      num(count("days") / 30) + " نفرماه",
                      timeOnly
                    )}
                  {monetary && cur.funded != null && cash("funded")}
                </div>
              </div>
              <div className="nm-strip">
                {!timeOnly && (
                  <span>
                    حجم فروش <bdi>{show("volume", cur.volume)}</bdi>
                  </span>
                )}
                {!timeOnly && (
                  <span>
                    مصرف واقعی <bdi>{show("traffic", cur.traffic)}</bdi>
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={chart}
                  onClick={() => toggleChart(!chart)}
                >
                  {chart ? "بستن نمودار" : "نمایش نمودار"}
                </button>
              </div>
              {!!cur.incomplete && (
                <p role="status">
                  {num(count("incomplete"))} رویداد اطلاعات ناقص دارد.
                </p>
              )}
              {chart && (
                <div>
                  {line("خالص هزینه ادمین دوره قبل", show("net", d.previous.net))}
                  {line(
                    "فروش مستقیم / زیرمجموعه",
                    num(count("direct")) + " / " + num(count("children"))
                  )}
                  <div className="nm-line">
                    <strong>روند خالص هزینه ادمین (تومان)</strong>
                    <small>
                      مقیاس نمودار تا{" "}
                      {num(Math.max(0, ...d.trend.map((t) => Math.abs(t[1]))))}
                    </small>
                    {field(
                      "interval",
                      "تناوب",
                      [
                        ["day", "روزانه"],
                        ["week", "هفتگی"],
                        ["month", "ماهانه"],
                      ],
                      false
                    )}
                  </div>
                  <div className="nm-chart">
                    {d.trend.map(([day, n]) => (
                      <button
                        type="button"
                        aria-label={day + " " + num(n)}
                        title={day + " • " + num(n)}
                        key={day}
                        onClick={() => open({ date: day, net: n })}
                      >
                        <span
                          style={{
                            height:
                              Math.max(1, (Math.abs(n) * 48) / scale) + "%",
                            [n < 0 ? "top" : "bottom"]: "50%",
                            background:
                              n < 0
                                ? "var(--panel-danger)"
                                : n
                                ? "var(--panel-info)"
                                : "var(--panel-border)",
                          }}
                        />
                      </button>
                    ))}
                  </div>
                  <div className="nm-line">
                    <bdi>{show("date", d.trend[0]?.[0])}</bdi>
                    <bdi>{show("date", d.trend[d.trend.length - 1]?.[0])}</bdi>
                  </div>
                </div>
              )}
              <div
                className="nm-switch views"
                role="group"
                aria-label="تفکیک فروش"
              >
                {views.map(([k, v]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={f.view === k}
                    onClick={() => update("view", k)}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="nm-controls">
            <strong>{num(d.total)} ردیف</strong>
            {field(
              "sort",
              "مرتب‌سازی",
              finance
                ? [
                    ["at", "زمان"],
                    ["net", "هزینه ادمین"],
                  ]
                : choices(
                    grouped
                      ? "net sales traffic days volume at"
                      : "at net traffic days volume"
                  ),
              false
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (finance) {
                  setAscending(!ascending);
                  page(0);
                } else update("asc", asc ? "" : "true");
              }}
            >
              {asc ? "صعودی" : "نزولی"}
            </Button>
          </div>
          {!d.rows.length ? (
            <p>در این محدوده رویدادی ثبت نشده است.</p>
          ) : (
            <div className="nm-table">
              <table>
                <thead>
                  <tr>
                    {columns.map((k) => (
                      <th key={k}>{label(k)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r, i) => (
                    <tr
                      key={i}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") open(r);
                      }}
                      onClick={() => open(r)}
                    >
                      {columns.map((k) => (
                        <td key={k} data-label={label(k)}>
                          <bdi>{show(k, r[k])}</bdi>
                          {k === columns[0] && !!r.incomplete && (
                            <small> • ناقص</small>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {d.total > 25 && (
            <div className="nm-line">
              <Button
                size="sm"
                isDisabled={!offset}
                onClick={() => page(offset - 25)}
              >
                قبلی
              </Button>
              صفحه {num(1 + offset / 25)} از{" "}
              {num(Math.max(1, Math.ceil(d.total / 25)))}
              <Button
                size="sm"
                isDisabled={offset + 25 >= d.total}
                onClick={() => page(offset + 25)}
              >
                بعدی
              </Button>
            </div>
          )}
        </>
      )}
      <Drawer placement="left" isOpen={!!detail} onClose={() => open(null)}>
        <DrawerOverlay />
        <DrawerContent
          dir="rtl"
          bg="var(--panel-surface)"
          color="var(--panel-text)"
        >
          <DrawerCloseButton />
          <DrawerHeader pe={12}>جزئیات گزارش</DrawerHeader>
          <DrawerBody>
            {!finance&&detail?.id&&detail.admin===userData.username&&detail.retail==null&&["create","form","renew","reserve"].includes(String(detail.kind))&&!["trial","refund","unknown"].includes(String(detail.category))&&
              <RetailForm key={String(detail.id)} onSave={async(amount)=>{
                await fetch("/reports/"+detail.id+"/retail",{method:"PUT",body:{amount}});
                cache.invalidateQueries("daily-sales");cache.invalidateQueries("reports");open(null);
              }}/>}
            {Object.entries(detail || {})
              .filter(([k]) => k !== "tariff" || options.data?.owner)
              .map(([k, v]) => (
                <div className="nm-line" key={k}>
                  {k === "aid" ? "شناسه ادمین" : names[k] || "تاریخ"}
                  <bdi>{show(k, v)}</bdi>
                </div>
              ))}
          </DrawerBody>
        </DrawerContent>
      </Drawer>
    </section>
  );
}


function RetailForm({onSave}:{onSave:(n:number)=>Promise<void>}){
 const [amount,change]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const n=Number(amount);
 return <form onSubmit={async e=>{
   e.preventDefault();
   if(busy||!amount||!Number.isSafeInteger(n)||n<0||!window.confirm((n?num(n)+" تومان":"هدیه")+" ثبت شود؟ مبلغ نهایی قابل تغییر نیست."))return;
   setBusy(true);
   try{await onSave(n)}catch{setError(true);setBusy(false)}
 }}>
 <label>مبلغ فروش به مشتری (تومان)
 <input style={{width:"100%",padding:"6px",border:"1px solid var(--panel-border)",background:"transparent"}} type="number" min={0} max={1000000000000} step={1} required value={amount} onChange={e=>change(e.target.value)} placeholder="صفر برای هدیه"/></label>
 <Button mt={2} mb={3} size="sm" type="submit" isLoading={busy}>ثبت بدون تغییر کیف پول</Button>
 {error&&<p role="alert">ثبت نشد. گزارش را تازه کنید.</p>}
 </form>
}
