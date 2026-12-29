"""Stable, Persian API error envelopes without internal implementation details."""

from __future__ import annotations

from typing import Any
import re


STATUS_CODES = {
    400: ("BAD_REQUEST", "درخواست نامعتبر است. ورودی‌ها را بررسی کنید."),
    401: ("AUTHENTICATION_REQUIRED", "برای ادامه دوباره وارد حساب شوید."),
    403: ("PERMISSION_DENIED", "اجازه انجام این عملیات را ندارید."),
    404: ("NOT_FOUND", "مورد درخواستی پیدا نشد."),
    409: ("DATABASE_CONFLICT", "این تغییر با وضعیت فعلی داده‌ها تداخل دارد."),
    422: ("VALIDATION_ERROR", "اطلاعات واردشده معتبر نیست."),
    429: ("RATE_LIMITED", "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید."),
    500: ("INTERNAL_ERROR", "خطای داخلی رخ داد؛ با کد پیگیری با پشتیبانی تماس بگیرید."),
    502: ("BAD_GATEWAY", "سرویس مقصد پاسخ معتبر نداد."),
    503: ("SERVICE_UNAVAILABLE", "سرویس موقتاً در دسترس نیست."),
    504: ("GATEWAY_TIMEOUT", "پاسخ سرویس مقصد بیش از حد طول کشید."),
}

ERROR_CODE_MESSAGES = {
    "followup_unavailable": "در حال حاضر امکان ارسال درخواست پیگیری نیست.",
    "followup_cooldown": "برای ارسال پیام بعدی ۵ دقیقه فاصله لازم است.",
    "followup_forbidden": "اجازه پاسخ به این درخواست را ندارید.",
    "followup_invalid_message": "متن پیام باید معتبر و حداکثر ۵۰۰ کاراکتر باشد.",
    "unlimited_plan_required": "برای سرویس نامحدود یک پلن مدت‌دار با تعداد کاربر همزمان مشخص انتخاب کنید.",
    "mixed_product_group": "پلن نامحدود و حجمی باید در دو گروه جدا باشند. گروه متناسب با پلن را انتخاب کنید.",
    "group_rate_missing": "نرخ مصرف این گروه تعیین نشده است. مالک باید قیمت هر گیگابایت را در تنظیمات گروه ثبت کند.",
    "child_policy_exceeds_parent": "مجوز شبکه، دستگاه، مدت یا محدودیت‌های نماینده نمی‌تواند از ادمین بیشتر باشد.",
    "admin_creation_delegation_forbidden": "ادمین مجوز واگذاری ساخت زیرمجموعه را ندارد.",
    "admin_creation_quota_exhausted": "سهمیه ساخت ادمین کافی نیست.",
    "account_read_only": "حساب شما معلق یا غیرفعال است.",
    "ancestor_suspended": "ابتدا تعلیق ادمین را برطرف کنید.",
    "policy_missing": "تنظیمات دسترسی ادمین کامل نیست؛ مالک باید آن را بررسی کند.",
    "admin_account_read_only": "حساب ادمین معلق است؛ فعال‌سازی کاربر مجاز نیست.",
    "credit_exhausted": "اعتبار قابل واگذاری ادمین کافی نیست.",
    "reparent_credit_settlement_required": "پیش از تغییر ادمین، اعتبار واگذارشده قبلی را تسویه کنید.",
    "admin_already_exists": "این نام ادمین قبلاً ثبت شده است.",
    "category_name_exists": "دسته‌بندی با این نام وجود دارد.",
    "access_group_name_exists": "گروه دسترسی با این نام وجود دارد.",
    "plan_name_exists": "پلن با این نام وجود دارد.",
    "template_name_exists": "قالب با این نام وجود دارد.",
    "inbound_name_exists": "این نام ورودی قبلاً ثبت شده است.",
    "idempotency_conflict": "این درخواست قبلاً برای عملیات دیگری ثبت شده است؛ فرم را دوباره باز کنید.",
    "money_balance_insufficient": "موجودی کیف پول برای خرید یا تمدید این پلن کافی نیست.",
    "money_funding_required": "ابتدا کیف پول ادمین را شارژ کنید.",
    "financial_account_frozen": "حساب مالی تعلیق شده است؛ ابتدا موجودی را بررسی کنید.",
    "plan_access_forbidden": "پلن برای این حساب در دسترس نیست.",
    "customer_username_too_long": "نام کاربری با احتساب پیشوند ادمین بیش از حد طولانی است.",
    "creation_forbidden": "امکان ساخت کاربر برای این ادمین غیرفعال است.",
    "duration_exceeded": "مدت انتخابی از سقف مجاز این ادمین بیشتر است.",
    "unlimited_expiration_forbidden": "ساخت اشتراک بدون تاریخ انقضا برای این ادمین مجاز نیست.",
    "plan_only": "این ادمین فقط می‌تواند از طریق پلن کاربر بسازد.",
    "form_only": "این ادمین فقط می‌تواند از فرم دستی کاربر بسازد.",
    "inbound_scope_empty": "هیچ ورودی مجازی برای این ادمین تنظیم نشده است.",
    "inbound_unavailable": "ورودی انتخاب‌شده در سرور در دسترس نیست.",
    "access_group_forbidden": "اجازه استفاده از این گروه دسترسی را ندارید.",
    "invalid_expiration_date": "تاریخ پایان اکانت خارج از محدوده تقویم معتبر است.",
    "duration_required": "حتماً یک مدت مشخص برای اکانت تنظیم کنید؛ زمان خالی یا نامحدود مجاز نیست.",
    "category_in_use": "این دسته‌بندی پلن فعال دارد؛ ابتدا پلن‌ها را منتقل یا بایگانی کنید.",
    "duration_present_required": "برای ساخت دستی کاربر، مدت سرویس را انتخاب کنید.",
    "duration_preset_required": "مدت باید روز کامل و داخل یکی از بازه‌های فعال تعیین‌شده باشد.",
    "trial_quota_exhausted": "سهمیه تست تمام شده است؛ از ادمین بالاسری افزایش یا بازنشانی سهمیه بخواهید.",
    "trial_billing_mode_forbidden": "این حساب امکان ساخت تست ندارد.",
    "trial_renewal_forbidden": "برای تمدید حساب آزمایشی یک پلن غیرتستی انتخاب کنید.",
    "suspension_condition_active": "شرط تعلیق هنوز برقرار است؛ موجودی یا تاریخ پایان ادمین را بررسی کنید.",
    "plan_not_found": "پلن انتخاب‌شده پیدا نشد یا غیرفعال است.",
    "plan_not_allowed": "اجازه استفاده از این پلن را ندارید.",
    "plan_required": "برای این عملیات انتخاب پلن الزامی است.",
    "admin_not_found": "ادمین موردنظر پیدا نشد.",
    "admin_has_children": "این ادمین زیرمجموعه دارد؛ ابتدا زیرمجموعه‌ها را منتقل یا حذف کنید.",
    "admin_delete_history_blocked": "این ادمین سابقه حسابداری یا ممیزی دارد و حذف فیزیکی آن مجاز نیست.",
    "admin_delete_debt_blocked": "این ادمین مانده اعتبار یا بدهی تسویه‌نشده دارد.",
    "owner_delete_forbidden": "حذف حساب Owner مجاز نیست.",
    "access_group_required": "انتخاب Access Group الزامی است.",
    "access_group_not_found": "Access Group انتخاب‌شده پیدا نشد.",
    "access_group_not_allowed": "اجازه استفاده از این Access Group را ندارید.",
    "username_already_exists": "این نام کاربری قبلاً استفاده شده است.",
    "permission_denied": "اجازه انجام این عملیات را ندارید.",
    "insufficient_credit": "اعتبار کافی برای انجام این عملیات وجود ندارد.",
    "access_group_admin_invalid": "ادمین انتخاب‌شده معتبر نیست یا بازنشسته شده است.",
    "access_group_admin_policy_missing": "ابتدا تنظیمات دسترسی ادمین را تکمیل کنید.",
    "access_group_admin_role_invalid": "گروه دسترسی فقط به حساب‌های ADMIN واگذار می‌شود.",
    "access_group_admin_scope_forbidden": "گروه دسترسی خارج از محدوده شبکه یا سلسله‌مراتب ادمین مقصد است.",
    "access_group_host_invalid": "هاست انتخاب‌شده با اینباند گروه دسترسی سازگار نیست.",
    "access_group_host_unavailable": "هاست گروه دسترسی دیگر در دسترس نیست؛ تنظیمات گروه را بررسی کنید.",
    "access_group_in_use": "این گروه هنوز کاربر فعال یا در انتظار اتصال دارد؛ ابتدا کاربران را منتقل کنید.",
    "access_group_inbound_unavailable": "یکی از اینباندهای گروه دیگر در دسترس نیست؛ گروه را اصلاح کنید.",
    "access_group_invalid": "تنظیمات شبکه گروه دسترسی ناقص است.",
    "access_group_management_forbidden": "مدیریت گروه‌های دسترسی فقط برای Owner مجاز است.",
    "access_group_node_invalid": "نود انتخاب‌شده در پنل وجود ندارد.",
    "access_group_owner_missing": "صاحب ادمین کاربر مشخص نیست؛ مالک باید اطلاعات را بررسی کند.",
    "access_group_scope_forbidden": "گروه انتخاب‌شده شامل اینباند خارج از دسترسی مجاز ادمین است.",
    "access_group_unavailable": "گروه دسترسی پیدا نشد یا بایگانی شده است.",
    "account_not_disabled": "حساب در وضعیت غیرفعال نیست.",
    "activation_forbidden": "مجوز فعال‌سازی این حساب را ندارید.",
    "admin_create_forbidden": "مجوز ساخت ادمین در این شاخه را ندارید.",
    "admin_creation_limit_below_committed": "سقف ساخت ادمین کمتر از سهمیه استفاده‌شده یا واگذارشده است.",
    "admin_delete_has_children": "ابتدا زیرمجموعه‌های این ادمین را تعیین تکلیف کنید.",
    "admin_delete_owner_or_self_forbidden": "حذف Owner یا حساب خودتان مجاز نیست.",
    "admin_delete_scope_forbidden": "این ادمین خارج از محدوده مدیریت شماست.",
    "admin_deleted_after_snapshot": "ادمین پس از آماده‌سازی عملیات حذف شده است؛ فهرست را به‌روز کنید.",
    "admin_expired": "اعتبار زمانی حساب ادمین پایان یافته است.",
    "admin_hierarchy_not_initialized": "ساختار ادمین‌ها هنوز آماده نیست؛ Owner باید راه‌اندازی را بررسی کند.",
    "admin_scope_forbidden": "این ادمین خارج از محدوده مدیریت شماست.",
    "allocated_child_delegation_forbidden": "مجوز ساخت زیرمجموعه حجم ساخته‌شده ندارید.",
    "allocated_traffic_reduction_forbidden": "کاهش حجم اختصاص‌یافته از این مسیر مجاز نیست؛ درخواست بازگشت اعتبار ثبت کنید.",
    "already_active": "این حساب از قبل فعال است.",
    "already_disabled": "این حساب از قبل غیرفعال است.",
    "already_frozen": "این حساب از قبل فریز شده است.",
    "api_scope_forbidden": "توکن API مجوز انجام این عملیات را ندارد.",
    "backfill_verification_failed": "کنترل صحت ساختار ادمین‌ها ناموفق بود؛ مدیر باید گزارش فنی را بررسی کند.",
    "billing_mode_required": "یکی از مدل‌های مجاز حسابداری ادمین را انتخاب کنید.",
    "billing_mode_transition_requires_settlement": "پیش از تغییر مدل حسابداری، اعتبار و تعهدات قبلی را تسویه کنید.",
    "bulk_scope_forbidden": "محدوده عملیات گروهی خارج از دسترسی شماست.",
    "bulk_scope_required": "محدوده عملیات گروهی باید مشخص باشد؛ از فرم جدید عملیات گروهی استفاده کنید.",
    "capacity_below_usage": "ظرفیت جدید نمی‌تواند کمتر از ظرفیت استفاده‌شده باشد.",
    "capacity_conflict": "ظرفیت مجاز هم‌زمان تغییر کرده یا کافی نیست؛ وضعیت حساب را تازه کنید.",
    "category_access_forbidden": "به این دسته‌بندی پلن دسترسی ندارید.",
    "category_archive_forbidden": "اجازه بایگانی این دسته‌بندی را ندارید.",
    "category_update_forbidden": "اجازه ویرایش این دسته‌بندی را ندارید.",
    "child_billing_mode_forbidden": "نوع حسابداری انتخاب‌شده برای زیرمجموعه شما مجاز نیست.",
    "child_creation_mode_too_powerful": "روش ساخت کاربر زیرمجموعه نباید فراتر از مجوز بالادست باشد.",
    "child_role_too_powerful": "نقش زیرمجموعه خارج از اختیار بالادست است.",
    "closure_invalid_parent": "ارتباط بالادست در ساختار ادمین‌ها معتبر نیست.",
    "creator_admin_missing": "حساب ادمین سازنده پیدا نشد.",
    "credit_concurrent_conflict": "اعتبار هم‌زمان تغییر کرده است؛ موجودی و نتیجه عملیات را بررسی کنید.",
    "credit_limit_below_usage": "سقف اعتبار جدید کمتر از اعتبار استفاده‌شده است.",
    "credit_resource_mismatch": "نوع اعتبار مبدا و مقصد برای این انتقال سازگار نیست.",
    "credit_scope_forbidden": "مجوز انتقال اعتبار در این شاخه را ندارید.",
    "cycle_detected": "این تغییر در سلسله‌مراتب ادمین‌ها حلقه ایجاد می‌کند.",
    "delegation_requires_creation": "برای واگذاری مجوز ساخت زیرمجموعه، ابتدا مجوز ساخت ادمین لازم است.",
    "waiting_renewal_limit": "پیش از اولین اتصال فقط یک تمدید یا رزرو مجاز است.",
    "tariff_quote_conflict": "مبلغ یا شرایط تغییر کرد. دوباره بررسی و تأیید کنید.",
    "tariff_reservation_pending": "این کاربر یک رزرو فعال دارد. تا تعیین تکلیف رزرو، ریست مصرف یا ثبت رزرو جدید مجاز نیست.",
    "tariff_reservation_conflict": "اطلاعات رزرو با خرید ثبت‌شده همخوانی ندارد. گزارش مالی را بررسی کنید.",
    "connected_delete_forbidden": "این سرویس متصل شده و هنوز اعتبار و حجم دارد. پس از انقضا یا پایان حجم می‌توانید آن را حذف کنید.",
    "manual_refund_disabled": "درخواست دستی بازگشت وجه برای این مدیر فعال نیست. مبلغ واجد شرایط هنگام حذف خودکار برمی‌گردد.",
    "deletion_forbidden": "مجوز حذف کاربر برای این حساب بسته است.",
    "device_limit_penalty_active": "محدودیت دستگاه فعال است؛ Owner باید وضعیت جریمه را بررسی کند.",
    "direct_child_required": "این عملیات فقط برای زیرمجموعه مستقیم مجاز است.",
    "duplicate_plan_price": "برای این پلن بیش از یک قیمت ثبت شده است.",
    "external_api_disabled": "دسترسی API برای این حساب غیرفعال است.",
    "financial_users_disabled": "سرویس کاربران به علت وضعیت مالی حساب ادمین غیرفعال شده است.",
    "freeze_forbidden": "مجوز فریز این ادمین را ندارید.",
    "host_change_confirmation_required": "این تغییر هاست روی کاربران اثر می‌گذارد؛ ابتدا اثر تغییر را بررسی و تأیید کنید.",
    "host_change_would_invalidate_access_group": "تغییر هاست باعث ناقص شدن گروه دسترسی می‌شود؛ ابتدا تنظیمات گروه را اصلاح کنید.",
    "inbound_forbidden": "اجازه استفاده از اینباند انتخاب‌شده را ندارید.",
    "incident_changed": "وضعیت هشدار تغییر کرده است؛ فهرست را به‌روز کنید.",
    "incident_not_found": "هشدار موردنظر پیدا نشد.",
    "invalid_admin_creation_limit": "سقف ساخت ادمین معتبر نیست.",
    "invalid_amount": "مقدار اعتبار باید مثبت و معتبر باشد.",
    "invalid_backup_destination": "مقصد بکاپ معتبر نیست.",
    "invalid_billing_mode": "مدل حسابداری انتخاب‌شده پشتیبانی نمی‌شود.",
    "invalid_brand_asset": "فایل ظاهری انتخاب‌شده معتبر نیست.",
    "invalid_creation_mode": "روش ساخت کاربر معتبر نیست.",
    "invalid_expiry": "تاریخ انقضای انتخاب‌شده معتبر نیست.",
    "invalid_freeze_target": "این حساب را نمی‌توان با این روش فریز کرد.",
    "invalid_idempotency_key": "شناسه درخواست معتبر نیست؛ فرم را دوباره باز کنید.",
    "invalid_logo_size": "اندازه فایل لوگو خارج از محدوده مجاز است.",
    "invalid_logo_type": "قالب فایل لوگو پشتیبانی نمی‌شود.",
    "invalid_money_transfer": "مبلغ یا نوع انتقال مالی معتبر نیست.",
    "invalid_operation": "عملیات انتخاب‌شده معتبر نیست.",
    "invalid_parent": "ادمین بالادست انتخاب‌شده معتبر نیست.",
    "invalid_parent_permission": "مجوز واگذارشده با دسترسی ادمین بالادست سازگار نیست.",
    "invalid_referral_rate": "نرخ معرفی معتبر نیست.",
    "invalid_referral_target": "حساب مقصد معرفی معتبر نیست.",
    "invalid_referrer": "حساب معرف معتبر نیست.",
    "invalid_refund_amount": "مقدار بازگشت وجه معتبر نیست یا از مبلغ قابل بازگشت بیشتر است.",
    "invalid_refund_status": "تصمیم انتخاب‌شده برای درخواست بازگشت معتبر نیست.",
    "invalid_scopes": "محدوده مجوزهای API معتبر نیست.",
    "invalid_suspension_reason": "دلیل تعلیق انتخاب‌شده معتبر نیست.",
    "invalid_trial_adjustment": "مقدار تغییر سهمیه تست معتبر نیست.",
    "invalid_user_limit": "محدودیت تعداد دستگاه باید عدد صحیح مثبت باشد.",
    "max_depth_exceeded": "عمق مجاز سلسله‌مراتب ادمین‌ها تمام شده است.",
    "max_users_exceeded": "سهمیه تعداد اکانت این ادمین تمام شده است.",
    "money_direct_child_required": "انتقال پول و تعیین قیمت فقط برای زیرمجموعه مستقیم مجاز است.",
    "money_parent_missing": "ادمین بالادست برای عملیات مالی پیدا نشد.",
    "money_policy_missing": "تنظیمات مالی یکی از حساب‌ها ناقص است؛ مدیر باید آن را بررسی کند.",
    "money_transfer_forbidden": "مجوز انجام این انتقال مالی را ندارید.",
    "no_active_freeze": "برای این حساب فریز فعالی ثبت نشده است.",
    "no_active_suspension": "برای این حساب تعلیق فعالی ثبت نشده است.",
    "offline_restore_required": "برای بازیابی این بکاپ باید از روش آفلاین استفاده شود.",
    "operation_allowance_exhausted": "سهمیه عملیات مجاز این حساب تمام شده است.",
    "owner_missing": "حساب Owner واقعی سیستم مشخص نیست.",
    "owner_policy_immutable": "سیاست تجاری Owner از این مسیر قابل تغییر نیست.",
    "owner_required": "این عملیات فقط برای Owner واقعی مجاز است.",
    "pagination_offset_invalid": "شماره صفحه معتبر نیست؛ به صفحه اول برگردید.",
    "pagination_size_invalid": "تعداد ردیف انتخاب‌شده برای صفحه معتبر نیست.",
    "parent_missing": "ادمین بالادست پیدا نشد.",
    "parent_policy_missing": "تنظیمات دسترسی ادمین بالادست کامل نیست.",
    "parent_usage_price_missing": "ابتدا قیمت مصرف ادمین بالادست را تعیین کنید.",
    "plan_access_scope_forbidden": "واگذاری پلن خارج از محدوده مجاز شماست.",
    "plan_archived": "پلن بایگانی شده است و قابل استفاده نیست.",
    "plan_filter_conflict": "فیلترهای انتخاب‌شده برای پلن با یکدیگر ناسازگارند.",
    "plan_for_used_traffic_forbidden": "این پلن برای مدل حسابداری حجم مصرفی قابل استفاده نیست.",
    "plan_management_forbidden": "مجوز مدیریت پلن را ندارید.",
    "plan_management_owner_only": "مدیریت پلن فقط برای Owner مجاز است.",
    "service_edit_locked": "فقط حجم و مدت سرویس حجمی مصرفی قابل ویرایش است.",
    "own_service_only": "فقط سرویس‌های خودتان را می‌توانید تغییر دهید.",
    "service_exhausted": "زمان یا حجم سرویس تمام شده است. ابتدا سرویس را تمدید کنید.",
    "plan_only_direct_edit_forbidden": "تغییر مستقیم این سرویس مجاز نیست؛ از پلن استفاده کنید.",
    "plan_price_above_child_resale": "قیمت پلن بالادست از قیمت فروش زیرمجموعه بیشتر می‌شود؛ قیمت‌ها را بررسی کنید.",
    "plan_price_below_parent": "قیمت پلن نباید کمتر از قیمت خرید بالادست باشد.",
    "plan_update_forbidden": "مجوز ویرایش این پلن را ندارید.",
    "plan_version_missing": "نسخه فعال پلن پیدا نشد؛ Owner باید پلن را بررسی کند.",
    "pricing_owner_only": "تغییر تعرفه اصلی فقط برای Owner مجاز است.",
    "protected_create_fields": "تغییر فیلدهای محافظت‌شده هنگام ساخت کاربر مجاز نیست.",
    "queued_paid_renewal_forbidden": "تمدید پولی آماده فعال‌سازی نیست؛ از مسیر خرید یا تمدید مجاز استفاده کنید.",
    "reclaim_exceeds_available": "اعتبار قابل بازپس‌گیری کمتر از مقدار درخواستی است.",
    "reclaim_exceeds_delegated": "مقدار بازپس‌گیری از اعتبار واگذارشده بیشتر است.",
    "reclaim_unlimited_credit": "اعتبار نامحدود از این مسیر قابل بازپس‌گیری نیست.",
    "refund_already_finalized": "این درخواست قبلاً تعیین تکلیف شده است.",
    "refund_cancel_forbidden": "فقط درخواست‌کننده یا Owner می‌تواند درخواست را لغو کند.",
    "refund_decision_forbidden": "مجوز تأیید یا رد این درخواست بازگشت را ندارید.",
    "refund_exceeds_allocated_spend": "حجم بازگشتی از اعتبار ساخته‌شده قابل تسویه بیشتر است.",
    "refund_exceeds_remaining": "حجم درخواستی بیشتر از حجم مصرف‌نشده قابل بازگشت است.",
    "refund_mode_changed": "نوع حسابداری تغییر کرده است؛ درخواست را دوباره بررسی کنید.",
    "refund_mode_forbidden": "بازگشت حجمی فقط برای حساب حجم ساخته‌شده مجاز است.",
    "refund_payer_scope_forbidden": "حساب خریدار اصلی خارج از محدوده شماست؛ با Owner هماهنگ کنید.",
    "refund_purchase_changed": "خرید یا تمدید سرویس تغییر کرده است؛ درخواست بازگشت قبلی باید دوباره بررسی شود.",
    "refund_request_not_found": "درخواست بازگشت اعتبار پیدا نشد.",
    "refund_review_required": "بازگشت اعتبار نیازمند بررسی و تأیید ادمین بالادست است.",
    "renewal_disabled": "مجوز تمدید سرویس برای این حساب بسته است.",
    "reset_forbidden": "مجوز ریست دستی حجم این کاربر بسته است.",
    "resume_scope_forbidden": "مجوز رفع تعلیق این حساب را ندارید.",
    "revoke_forbidden": "مجوز تغییر کلید یا لینک اشتراک این کاربر بسته است.",
    "schema_not_ready": "ساختار دیتابیس هنوز آماده نیست؛ مدیر باید وضعیت به‌روزرسانی را بررسی کند.",
    "seat_plan_renewal_required": "تمدید این سرویس قدیمی باید از مسیر پلن مجاز انجام شود.",
    "seat_plan_requires_finite_devices": "این مدل قدیمی نیازمند تعداد دستگاه مشخص و مثبت است.",
    "self_commercial_edit_forbidden": "تغییر تنظیمات تجاری حساب خودتان فقط توسط بالادست مجاز است.",
    "self_permission_change_forbidden": "اجازه تغییر مجوزهای خودتان را ندارید.",
    "self_user_creation_access_forbidden": "تغییر روش ساخت کاربر حساب خودتان مجاز نیست.",
    "settings_missing": "تنظیمات موردنیاز پیدا نشد؛ مدیر باید حساب را بررسی کند.",
    "sort_option_invalid": "ترتیب نمایش انتخاب‌شده معتبر نیست.",
    "subscription_mode_forbidden": "اجازه ساخت این نوع اشتراک را ندارید.",
    "suspension_scope_forbidden": "مجوز تعلیق این حساب را ندارید.",
    "traffic_exhausted": "اعتبار حجمی کافی برای انجام این عملیات ندارید.",
    "trial_cleanup_batch_too_large": "تعداد حساب‌های تست برای یک عملیات پاک‌سازی بیش از حد مجاز است.",
    "trial_plan_owner_required": "ساخت پلن تست فقط برای Owner مجاز است.",
    "trial_quota_unconfigured": "سهمیه تست هنوز برای این حساب تنظیم نشده است.",
    "trial_reclaim_exceeds_available": "مقدار کاهش سهمیه تست بیشتر از سهمیه قابل بازپس‌گیری است.",
    "trial_reset_forbidden": "مجوز بازنشانی سهمیه تست را ندارید.",
    "unfreeze_forbidden": "مجوز رفع فریز این حساب را ندارید.",
    "unknown_inbound": "اینباند انتخاب‌شده در تنظیمات فعلی وجود ندارد.",
    "unlimited_admin_creation_forbidden": "ادمین دارای سهمیه محدود نمی‌تواند مجوز ساخت نامحدود ادمین واگذار کند.",
    "unlimited_child_credit_forbidden": "ادمین دارای اعتبار محدود نمی‌تواند اعتبار نامحدود واگذار کند.",
    "unlimited_combined_field": "این عملیات برای فیلد نامحدود قابل انجام نیست.",
    "unlimited_data": "این سرویس حجم نامحدود دارد؛ عملیات حجمی قابل اعمال نیست.",
    "unlimited_expiry": "این سرویس زمان نامحدود دارد؛ عملیات زمانی قابل اعمال نیست.",
    "unlimited_form_traffic_forbidden": "ساخت سفارشی با حجم نامحدود برای این حساب مجاز نیست.",
    "unlimited_traffic_forbidden": "ساخت یا تمدید سرویس نامحدود برای این حساب مجاز نیست.",
    "usage_price_above_child_resale": "قیمت مصرف بالادست از قیمت فروش زیرمجموعه بیشتر می‌شود؛ تعرفه‌ها را بررسی کنید.",
    "usage_price_below_parent": "قیمت مصرف نباید کمتر از تعرفه خرید بالادست باشد.",
    "usage_price_required": "قیمت هر گیگ مصرف را وارد کنید.",
    "user_count_conflict": "تعداد کاربران هم‌زمان تغییر کرده است؛ ظرفیت حساب را بررسی کنید.",
    "user_credit_limit_required": "برای حساب تعداد اکانتی سقف مثبت تعیین کنید.",
    "user_credit_plan_only": "ادمین تعداد اکانتی فقط از طریق پلن می‌تواند کاربر بسازد.",
    "user_deleted_after_snapshot": "کاربر پس از آماده‌سازی عملیات حذف شده است؛ فهرست را به‌روز کنید.",
    "user_limit_below_usage": "سقف جدید تعداد کاربران کمتر از تعداد فعلی است.",
    "user_limit_forbidden": "تعداد دستگاه انتخاب‌شده خارج از محدوده مجاز است.",
    "user_limit_scope_empty": "هیچ تعداد دستگاه مجازی برای این ادمین تعیین نشده است.",
    "user_not_found": "کاربر موردنظر پیدا نشد.",
    "user_owner_missing": "ادمین صاحب کاربر مشخص نیست؛ مدیر باید اطلاعات را بررسی کند.",
    "user_scope_forbidden": "کاربر خارج از محدوده مدیریت شماست.",
    "wallet_missing": "کیف پول حساب پیدا نشد؛ مدیر باید تنظیمات مالی را بررسی کند.",
    "weighted_capacity_exceeded": "ظرفیت مجاز حساب برای تعداد دستگاه انتخاب‌شده کافی نیست.",
}

FIELD_MESSAGES = {
    "missing": "این فیلد الزامی است.",
    "string_too_short": "مقدار این فیلد کوتاه‌تر از حد مجاز است.",
    "string_too_long": "مقدار این فیلد بلندتر از حد مجاز است.",
    "greater_than_equal": "مقدار این فیلد از حداقل مجاز کمتر است.",
    "less_than_equal": "مقدار این فیلد از حداکثر مجاز بیشتر است.",
    "int_parsing": "این فیلد باید عدد صحیح باشد.",
    "float_parsing": "این فیلد باید عدد باشد.",
    "bool_parsing": "این فیلد باید مقدار درست یا نادرست داشته باشد.",
}

SAFE_DETAIL_KEYS = {
    "allowed_actions",
    "fields",
    "forbidden_users",
    "impact",
    "missing_users",
    "retry_after",
}

REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
ERROR_CODE_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_.:-]{0,127}$")


def safe_request_id(value: object, fallback: str) -> str:
    return str(value) if isinstance(value, str) and REQUEST_ID_PATTERN.fullmatch(value) else fallback


def contains_persian(value: object) -> bool:
    return isinstance(value, str) and any("\u0600" <= char <= "\u06ff" for char in value)


def request_id(request: Any) -> str:
    return str(getattr(request.state, "request_id", "unknown"))


# Map only known public messages; never expose database exception text.
LEGACY_PUBLIC_CODES = {
    "User already exists": "username_already_exists",
    "Admin already exists": "admin_already_exists",
    "Category name already exists in this owner scope": "category_name_exists",
    "Access Group name already exists": "access_group_name_exists",
    "Plan name already exists in this owner scope": "plan_name_exists",
    "Template by this name already exists": "template_name_exists",
    "Target inbound already exists": "inbound_name_exists",
}


def user_creation_conflict_detail(exc: Exception) -> dict[str, str]:
    original = getattr(exc, "orig", None)
    args = getattr(original, "args", ())
    message = str(args[1] if len(args) > 1 else original or "")
    # MySQL's duplicate-key message ends with the actual index name.
    # Check only that suffix, not the user-controlled duplicate value.
    key = re.search(r"for key ['\x60]([^'\x60]+)['\x60]\s*$", message, re.I)
    mysql_username = bool(args and args[0] == 1062 and key and key.group(1).split(".")[-1] == "ix_users_username")
    sqlite_username = message == "UNIQUE constraint failed: users.username"
    if mysql_username or sqlite_username:
        return {"code": "username_already_exists", "field": "username"}
    if args and args[0] == 1062 and key and key.group(1).split(".")[-1] == "uq_user_plan_assignment_idempotency_key":
        return {"code": "idempotency_conflict"}
    return {"code": "DATABASE_CONFLICT"}


def http_error_detail(status_code: int, detail: object, trace_id: str) -> dict[str, Any]:
    fallback_code, fallback_message = STATUS_CODES.get(
        status_code,
        ("REQUEST_FAILED", "انجام درخواست ممکن نشد. دوباره تلاش کنید."),
    )
    source = detail if isinstance(detail, dict) else {}
    token_detail = detail if isinstance(detail, str) and ERROR_CODE_PATTERN.fullmatch(detail) else None
    legacy_code = LEGACY_PUBLIC_CODES.get(detail) if isinstance(detail, str) else None
    code = str(source.get("error_code") or source.get("code") or legacy_code or token_detail or fallback_code)
    candidate_message = source.get("message_fa") or source.get("message") or detail
    message_fa = candidate_message if contains_persian(candidate_message) else ERROR_CODE_MESSAGES.get(code, fallback_message)
    result: dict[str, Any] = {
        "error_code": code,
        "message_fa": message_fa,
        "request_id": trace_id,
    }
    field = source.get("field")
    if isinstance(field, str):
        result["field"] = field
    for key in SAFE_DETAIL_KEYS:
        if key in source:
            result[key] = source[key]
    return result


ADMIN_VALIDATION = {
    "Disable percentage must exceed freeze percentage": ("financial_disable_percent", "درصد بدهی قطع کاربران باید بیشتر از درصد بدهی فریز باشد."),
    "Select at least one inbound": ("allowed_inbounds", "هیچ اینباند مجازی انتخاب نشده است. دسترسی شبکه مدیر بالادست را بررسی کنید."),
    "Select at least one user limit": ("allowed_user_limits", "حداقل یک تعداد مجاز برای کاربران همزمان اضافه کنید."),
    "Select at least one subscription mode": ("allowed_subscription_modes", "نوع اشتراک مجازی برای این حساب انتخاب نشده است. نوع حساب و دسترسی مدیر بالادست را بررسی کنید."),
    "Access Group IDs must be positive": ("access_group_ids", "گروه دسترسی نامعتبر است. فهرست را تازه و گروه را دوباره انتخاب کنید."),
    "Allowed user limits must be positive integers": ("allowed_user_limits", "تعداد کاربران همزمان باید عدد صحیح و حداقل یک باشد."),
    "Phone must match 09xxxxxxxxx": ("phone", "شماره تلفن باید ۱۱ رقم باشد و با ۰۹ شروع شود."),
    "Discord webhook must start with 'https://discord.com'": ("discord_webhook", "نشانی وب‌هوک دیسکورد باید با https://discord.com شروع شود."),
}


def validation_error_detail(errors: list[dict[str, Any]], trace_id: str) -> dict[str, Any]:
    fields: dict[str, str] = {}
    for error in errors:
        location = error.get("loc") or ()
        field = str(location[-1]) if location else "request"
        reason = str((error.get("ctx") or {}).get("error") or error.get("msg", "")).removeprefix("Value error, ")
        if reason in ADMIN_VALIDATION:
            key, text = ADMIN_VALIDATION[reason]
            fields[key] = text
            continue
        if "policy" in location:
            if isinstance(location[-1], int):
                field = str(location[-2])
            if field == "policy":
                fields[field] = "تنظیمات مدیر به شکل مورد انتظار دریافت نشد. صفحه را تازه و فرم مدیر را دوباره باز کنید."
                continue
        fields[field] = FIELD_MESSAGES.get(
            str(error.get("type", "")).split(".")[-1],
            "مقدار این فیلد معتبر نیست.",
        )
    first_field = next(iter(fields), "request")
    return {
        "error_code": "VALIDATION_ERROR",
        "message_fa": fields.get(first_field, "اطلاعات واردشده معتبر نیست."),
        "field": first_field,
        "fields": fields,
        "request_id": trace_id,
    }


def internal_error_detail(trace_id: str) -> dict[str, str]:
    return {
        "error_code": "INTERNAL_ERROR",
        "message_fa": f"خطای داخلی رخ داد. کد پیگیری: {trace_id}",
        "request_id": trace_id,
    }
