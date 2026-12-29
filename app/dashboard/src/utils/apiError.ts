import i18n from "locales/i18n";

export type ApiErrorInfo = {
  code: string;
  message: string;
  field: string | null;
  requestId: string | null;
  status: number;
};

type ApiErrorDetail = {
  part?: unknown;
  total?: unknown;
  code?: unknown;
  error_code?: unknown;
  message?: unknown;
  message_fa?: unknown;
  request_id?: unknown;
  field?: unknown;
  fields?: unknown;
  correlation_id?: unknown;
  operation_id?: unknown;
};

const messages: Record<string, string> = {
  tariff_copy_destination_conflict: "تعرفه‌ای در مقصد اضافه شده است؛ پیش‌نمایش را دوباره بررسی کنید.",
  tariff_version_conflict: "نسخه تعرفه تغییر کرده است؛ اطلاعات را دوباره دریافت کنید.",
  tariff_quote_conflict: "تعرفه یا حجم باقی‌مانده تغییر کرده است؛ هزینه را دوباره محاسبه کنید.",
  waiting_renewal_limit: "پیش از اولین اتصال فقط یک تمدید یا رزرو مجاز است.",
  tariff_reservation_pending: "این کاربر رزرو فعال دارد؛ ابتدا وضعیت رزرو را مشخص کنید.",
  tariff_reservation_not_found: "رزرو فعالی برای این کاربر وجود ندارد.",
  tariff_unavailable: "برای این پلن و گروه دسترسی تعرفه قابل استفاده‌ای وجود ندارد.",
  tariff_renew_only: "این تعرفه فقط برای تمدید قابل استفاده است.",
  cheaper_group_transfer_forbidden: "انتقال به گروه ارزان‌تر مجاز نیست.",
  unlimited_group_transfer_forbidden: "انتقال گروه برای اشتراک نامحدود مجاز نیست.",
  tariff_transfer_confirmation_required: "انتقال را از فرم محاسبه هزینه و تأیید انجام دهید.",
  plan_access_group_mismatch: "پلن انتخابی متعلق به گروه دسترسی دیگری است.",
  tariff_catalog_managed: "پلن و قیمت را از کاتالوگ تعرفه‌ها مدیریت کنید.",
  tariff_owner_only: "این عملیات فقط در اختیار مالک پنل است.",
  tariff_transfer_billing_unavailable: "حسابداری انتقال برای این اشتراک قابل استفاده نیست.",
  tariff_reservation_billing_unavailable: "ثبت رزرو با روش حسابداری فعلی ممکن نیست.",
  account_read_only: "حساب شما معلق یا غیرفعال است.",
  admin_account_read_only: "حساب شما معلق یا غیرفعال است.",
  max_users_exceeded: "سقف تعداد اکانت تکمیل شده است.",
  user_limit_below_usage: "سقف جدید نمی‌تواند کمتر از تعداد اکانت‌های موجود و واگذارشده باشد.",
  user_credit_limit_required: "حداکثر تعداد اکانت را وارد کنید.",
  credit_concurrent_conflict: "سقف یا اعتبار تغییر کرده است؛ اطلاعات را دوباره بارگذاری کنید.",
  user_credit_no_money: "حساب سقف اکانت نیازی به اعتبار ریالی ندارد.",
  financial_account_frozen: "حساب شما به دلیل بدهی تعلیق شده است.",
  followup_unavailable: "در حال حاضر امکان ارسال درخواست پیگیری نیست.",
  followup_cooldown: "برای ارسال پیام بعدی ۵ دقیقه فاصله لازم است.",
  followup_forbidden: "اجازه پاسخ به این درخواست را ندارید.",
  followup_invalid_message: "متن پیام باید معتبر و حداکثر ۵۰۰ کاراکتر باشد.",
  subscription_mode_forbidden: "اجازه ساخت این نوع اشتراک را ندارید.",
  plan_only_direct_edit_forbidden: "این کاربر فقط از طریق پلن قابل تغییر است.",
  backup_mixed_sets: "فقط قطعه‌های یک بکاپ را انتخاب کنید.",
  backup_duplicate_part: "یک قطعه بیش از یک‌بار انتخاب شده است.",
  backup_part_number_invalid: "شماره یا تعداد قطعه‌های بکاپ معتبر نیست.",
  backup_file_count_invalid: "بین ۱ تا ۱۲۸ فایل بکاپ انتخاب کنید.",
  backup_file_type_invalid: "آرشیو ZIP یا تمام قطعه‌های همان بکاپ را انتخاب کنید.",
  backup_checksum_mismatch: "بکاپ آسیب دیده است؛ فایل‌ها را دوباره دریافت کنید.",
  backup_archive_invalid: "بکاپ ناقص یا نامعتبر است؛ تمام قطعه‌ها را بررسی کنید.",
  backup_too_large: "حجم کل بکاپ نباید بیشتر از ۲ گیگابایت باشد.",
  offline_restore_required: "بازیابی نیازمند توقف سرویس و اجرای روش آفلاین است.",
};

export const safeUserMessage = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 500 || !/[\u0600-\u06ff]/.test(value)) return null;
  if (/traceback|exception|sqlalchemy|mysql|pymysql|xray|\b(select|insert|update|delete|constraint)\b/i.test(value)) return null;
  return value.trim() || null;
};

const safeIdentifier = (value: unknown): string | null => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) return null;
  return value;
};

const fallbackCode = (status: number) => status ? `HTTP_${status}` : "REQUEST_FAILED";

// Gateways and Cloudflare can return HTML rather than the API's JSON envelope.
const httpMessages: Record<number, string> = {
  400: "درخواست نامعتبر است؛ اطلاعات ورودی را بررسی کنید.",
  401: "نشست شما معتبر نیست؛ دوباره وارد حساب شوید.",
  403: "دسترسی لازم برای این عملیات وجود ندارد.",
  404: "مسیر یا مورد درخواستی پیدا نشد.",
  408: "زمان دریافت درخواست به پایان رسید؛ وضعیت عملیات را بررسی کنید.",
  409: "درخواست با وضعیت فعلی داده‌ها تداخل دارد؛ اطلاعات را دوباره بررسی کنید.",
  413: "حجم فایل یا درخواست بیشتر از حد مجاز است.",
  415: "نوع فایل یا قالب درخواست پشتیبانی نمی‌شود.",
  422: "اطلاعات واردشده معتبر نیست؛ فیلدهای فرم را بررسی کنید.",
  429: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.",
  500: "خطای داخلی پنل؛ کد پیگیری را برای مدیر ارسال کنید.",
  502: "درگاه ارتباطی از سرویس پشت پنل پاسخ معتبر دریافت نکرد.",
  503: "سرویس موقتاً در دسترس نیست.",
  504: "زمان پاسخ سرویس تمام شد؛ پیش از تکرار، نتیجه عملیات را بررسی کنید.",
  520: "Cloudflare پاسخ غیرمنتظره‌ای از سرور اصلی دریافت کرد.",
  521: "Cloudflare نتوانست به سرور اصلی متصل شود.",
  522: "زمان برقراری ارتباط Cloudflare با سرور اصلی به پایان رسید.",
  523: "سرور اصلی از مسیر Cloudflare قابل دسترسی نیست.",
  524: "سرور اصلی به‌موقع پاسخ نداد؛ پیش از تکرار، نتیجه عملیات را بررسی کنید.",
  525: "برقراری ارتباط SSL با سرور اصلی ناموفق بود.",
  526: "گواهی SSL سرور اصلی معتبر نیست.",
};
const statusMessage = (status: number) => httpMessages[status] ||
  (status ? i18n.t("errors.fallbackWithStatus", { status }) : i18n.t("errors.fallback"));
const headerIdentifier = (candidate: any, name: string) => {
  const headers = candidate?.response?.headers;
  return safeIdentifier(typeof headers?.get === "function" ? headers.get(name) : headers?.[name]);
};
const transportRequestId = (candidate: any) =>
  headerIdentifier(candidate, "x-request-id") || headerIdentifier(candidate, "cf-ray");


const rawPayload = (candidate: any): any =>
  candidate?.response?.data ?? candidate?.response?._data ?? candidate?.data ?? candidate?._data;

export const apiErrorInfo = (error: unknown): ApiErrorInfo => {
  const candidate = error as any;
  const payload = rawPayload(candidate);
  const detail = (payload?.detail ?? payload) as ApiErrorDetail | string | undefined;
  const status = Number(candidate?.status || candidate?.statusCode || candidate?.response?.status || 0);

  if (detail && typeof detail === "object") {
    const code = safeIdentifier(detail.error_code) || safeIdentifier(detail.code) || fallbackCode(status);
    let message: string | null = null;
    if (code === "backup_missing_part" && Number.isInteger(detail.part) && Number.isInteger(detail.total)) {
      message = `بکاپ ناقص است؛ قطعه ${detail.part} از ${detail.total} موجود نیست.`;
    }
    message = message || messages[code] || safeUserMessage(detail.message_fa) || safeUserMessage(detail.message);
    if (!message) {
      const key = `errors.codes.${code}`;
      const translated = i18n.t(key, { defaultValue: "" });
      message = translated && translated !== key ? translated : null;
    }
    return {
      code,
      message: message || statusMessage(status),
      field: safeIdentifier(detail.field),
      requestId: safeIdentifier(detail.request_id) || safeIdentifier(detail.correlation_id) || safeIdentifier(detail.operation_id) || transportRequestId(candidate),
      status,
    };
  }

  return {
    code: fallbackCode(status),
    message: safeUserMessage(detail) || (!status && candidate?.name === "FetchError" ? "ارتباط با پنل برقرار نشد؛ اتصال اینترنت و دسترسی به پنل را بررسی کنید." : statusMessage(status)),
    field: null,
    requestId: transportRequestId(candidate),
    status,
  };
};

export const localizedApiError = (error: unknown, fieldOverride?: string): string => {
  const info = apiErrorInfo(error);
  const parts = [info.message];
  const field = safeIdentifier(fieldOverride) || info.field;
  const labels: Record<string,string> = {
    policy:"تنظیمات مدیر", financial_disable_percent:"درصد بدهی قطع کاربران", financial_freeze_percent:"درصد بدهی فریز",
    allowed_inbounds:"اینباندهای مجاز", allowed_user_limits:"تعداد کاربران همزمان", allowed_subscription_modes:"نوع اشتراک",
    access_group_ids:"گروه دسترسی", username:"نام کاربری", password:"رمز عبور", phone:"شماره تلفن", max_users:"سقف کاربران",
    admin_traffic_warning_percent:"درصد هشدار مصرف", max_user_duration_days:"بیشترین مدت اشتراک", expiry_date:"تاریخ پایان",
    billing_mode:"نوع حساب", admin_creation_limit:"سهمیه ساخت زیرمدیر", initial_money_credit_toman:"اعتبار اولیه"
  };
  if (field && labels[field]) parts.push(`فیلد: ${labels[field]}`);
  if (info.requestId) parts.push(`کد پیگیری: ${info.requestId}`);
  return parts.join("\n");
};
