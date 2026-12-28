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
type Options = { admins: Pairs; groups: Pairs; plans: Pairs; owner: boolean };
const names: Record<string, string> = {
  net: "خالص فروش",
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
      (["net", "refund", "charged", "refunded", "tariff", "retail"].includes(k)
        ? " تومان"
        : "")
    );
  }
  return String(v);
}
const choices = (keys: string): Pairs =>
  keys.split(" ").map((k) => [k, words[k] || names[k]]);
const defaults: Record<string, string> = {
  period: "month",
  branch: "all",
  interval: "day",
  sort: "at",
  view: "all",
};
export function Reports({ finance = false }: { finance?: boolean }) {
  const { userData } = useGetUser();
  const [f, set] = useState({
    ...defaults,
    view: finance ? "finance" : "all",
  } as Record<string, string>);
  const [extra, expand] = useState(false);
  const active = ["group", "plan", "mode", "kind", "category"].filter(
    (k) => f[k]
  ).length;
  const [offset, page] = useState(0),
    [detail, open] = useState<Row | null>(null),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const update = (k: string, v: string) => {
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
  const params = new URLSearchParams(
    Object.entries({ ...f, offset: String(offset) } as Record<
      string,
      string
    >).filter(([, v]) => v)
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
  async function save() {
    wait(true);
    fail(false);
    try {
      const blob = await $fetch("/reports?" + params + "&excel=true", {
        responseType: "blob",
        headers: { Authorization: "Bearer " + getAuthToken() },
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob as Blob);
      a.download = "sales.xlsx";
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
      <select value={f[k] || ""} onChange={(e) => update(k, e.target.value)}>
        {all && <option value="">همه</option>}
        {list.map(([id, n]) => (
          <option key={id} value={id}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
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
        "net",
        "sales",
        "direct",
        "children",
        "volume",
        "days",
        "traffic",
      ]
    : ["at", "admin", "name", "kind", "category", "net", "days", "traffic"];
  const scale = Math.max(1, ...(d?.trend || []).map((t) => Math.abs(t[1])));
  return (
    <section className="nm-report" dir="rtl" lang="fa">
      <div className="nm-controls">
        {!finance &&
          field(
            "view",
            "نمای گزارش",
            [
              ["all", "گزارش کلی"],
              ["admin", "به تفکیک ادمین"],
              ["product", "محصول و پلن"],
            ],
            false
          )}
        {field(
          "period",
          "بازه شمسی",
          [
            ["today", "امروز"],
            ["yesterday", "دیروز"],
            ["week", "این هفته"],
            ["month", "این ماه"],
            ["custom", "دلخواه"],
          ],
          false
        )}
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
        {finance ? (
          field(
            "unit",
            "نوع اعتبار",
            choices("toman time traffic_credit seat_credit")
          )
        ) : (
          <>
            <Button
              className="nm-more"
              size="sm"
              variant="outline"
              aria-expanded={extra}
              onClick={() => expand(!extra)}
            >
              {extra ? "بستن فیلترها" : "فیلترهای بیشتر"}
              {active ? " (" + num(active) + ")" : ""}
            </Button>
            <div className={extra ? "nm-more-fields open" : "nm-more-fields"}>
              {field("group", "گروه دسترسی", options.data?.groups)}
              {field("plan", "پلن", options.data?.plans)}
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
            </div>
            <Button
              size="sm"
              isLoading={busy}
              isDisabled={!d?.total}
              onClick={save}
            >
              خروجی اکسل
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            set({ ...defaults, view: finance ? "finance" : "all" });
            page(0);
            open(null);
          }}
        >
          پاک‌کردن فیلترها
        </Button>
      </div>
      {!valid && <p>هر دو تاریخ شمسی را به صورت سال/ماه/روز وارد کنید.</p>}
      {error && <p role="alert">دریافت اکسل ممکن نشد.</p>}
      {query.isLoading && <Spinner />}
      {query.isError && (
        <p role="alert">
          گزارش دریافت نشد. تاریخ‌ها و دسترسی را بررسی کنید. حداکثر بازه ۳۶۶ روز
          است.
        </p>
      )}
      {d && (
        <>
          {finance ? (
            <div className="nm-stats">
              {[
                "مانده فعلی (تومان)",
                "بدهی فعلی (تومان)",
                "اعتبار زمانی باقیمانده",
              ].map((s, i) => (
                <div key={s}>
                  {s}
                  <strong>{num(d.balance[i] / (i === 2 ? 30 : 1))}</strong>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="nm-stats">
                {[
                  "net",
                  "sales",
                  "created",
                  "renewed",
                  "refund",
                  "volume",
                  "days",
                  "traffic",
                  "direct",
                  "children",
                ].map((k) => (
                  <div key={k}>
                    {names[k]}
                    <strong>
                      <bdi>{show(k, d.current[k])}</bdi>
                    </strong>
                    <small>
                      دوره قبل <bdi>{show(k, d.previous[k])}</bdi>
                    </small>
                  </div>
                ))}
              </div>
              <p>
                خالص فروش شامل کسر خرید و تسویه مستقیم مصرف، پس از بازگشت اعتبار
                است. تعداد فروش فقط خریدهای تومانی و زمانی را نشان می‌دهد. هر
                اعتبار زمانی برابر ۳۰ کاربرروز است.
              </p>
              {!!d.current.incomplete && (
                <p role="status">
                  {num(Number(d.current.incomplete))} رویداد اطلاعات ناقص دارد.
                  قیمت و مدل نامشخص از تنظیمات امروز محاسبه نشده‌اند.
                </p>
              )}
              <div className="nm-grid">
                <div>
                  <div className="nm-line">
                    <strong>روند خالص فروش (تومان)</strong>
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
                {(["admin", "product"] as const).map((by) => (
                  <div key={by}>
                    <strong>
                      {by === "admin" ? "ادمین‌های برتر" : "محصولات برتر"}
                    </strong>
                    {!d[by].length && <p>فروش ثبت نشده</p>}
                    {d[by].map((r, i) => (
                      <button
                        className="nm-line"
                        key={i}
                        onClick={() => open(r)}
                      >
                        <bdi>
                          {num(i + 1)}. {r.name}
                        </bdi>
                        <bdi>{show("net", r.net)}</bdi>
                      </button>
                    ))}
                  </div>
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
                    ["net", "مبلغ"],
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
              onClick={() => update("asc", f.asc ? "" : "true")}
            >
              {f.asc ? "صعودی" : "نزولی"}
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
                      <th key={k}>
                        {k === "name"
                          ? f.view === "admin"
                            ? "ادمین"
                            : "محصول"
                          : names[k]}
                      </th>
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
                        <td
                          key={k}
                          data-label={
                            k === "name"
                              ? f.view === "admin"
                                ? "ادمین"
                                : "محصول"
                              : names[k]
                          }
                        >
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
            {Object.entries(detail || {})
              .filter(([k]) => k !== "tariff" || options.data?.owner)
              .map(([k, v]) => (
                <div className="nm-line" key={k}>
                  {names[k] || "تاریخ"}
                  <bdi>{show(k, v)}</bdi>
                </div>
              ))}
          </DrawerBody>
        </DrawerContent>
      </Drawer>
    </section>
  );
}
