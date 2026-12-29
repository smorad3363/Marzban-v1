"""Streaming OOXML, inline strings only (no formula interpretation)."""
from datetime import datetime, timezone
from decimal import Decimal
from tempfile import SpooledTemporaryFile
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
from zoneinfo import ZoneInfo
import re
import jdatetime
from fastapi import HTTPException
from fastapi.responses import StreamingResponse

LABELS = dict(unit="واحد",amount="تغییر",before="مانده قبل",after="مانده بعد",counterparty="طرف مقابل",id="شناسه",at="تاریخ تهران",admin="ادمین",group_name="گروه دسترسی",name="نام",
              kind="عملیات",category="وضعیت",mode="مدل",charged="کسر (تومان)",refunded="برگشت",
              retail_total="فروش ثبت‌شده",confirmed="تعداد قیمت ثبت‌شده",estimated="تعرفه بدون قیمت مشتری",unclassified="تعیین‌نشده",gifts="هدیه",free_count="رایگان",issued="ساخت غیرتستی",net="خالص هزینه ادمین (تومان)",days="کاربرروز",traffic="مصرف (بایت)",volume="حجم (بایت)",
              incomplete="ناقص",retail="قیمت مشتری",tariff="تعرفه",key="شناسه",sales="فروش",
              created="ساخت",renewed="تمدید",refund="برگشت",direct="مستقیم",children="زیرمجموعه",events="رویداد")
VALUES = dict(grant="شارژ یا انتقال",reclaim="برداشت",usage_settlement="تسویه مصرف",form_create="ساخت سفارشی",
              plan_create="ساخت پلن",plan_renew="تمدید",plan_reserve="رزرو",purchase_refund="برگشت خرید",
              toman="تومان",days="نفرروز",user_credit="اعتبار زمانی",traffic_credit="بایت",seat_credit="ظرفیت",create="ساخت",renew="تمدید",reserve="رزرو",form="فرم سفارشی",usage="مصرف",paid="پرداخت",
              trial="تست",waived="معاف",free="رایگان",time="زمانی",metered="مصرفی",uncharged="بدون کسر",
              refund="بازگشت",unknown="نامشخص",USER_CREDIT="زمانی",USED_TRAFFIC="مصرفی",ALLOCATED_TRAFFIC="حجمی")
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def cell(v):
    if v is None:
        return "<c/>"
    if isinstance(v,(int,Decimal)):
        return f"<c><v>{int(v)}</v></c>"
    if isinstance(v,datetime):
        local = v.replace(tzinfo=timezone.utc).astimezone(ZoneInfo("Asia/Tehran"))
        v = jdatetime.datetime.fromgregorian(datetime=local).strftime("%Y/%m/%d %H:%M")
    safe = escape(re.sub(r"[\x00-\x1f]", " ", str(v)))
    return f'<c t="inlineStr"><is><t>{safe}</t></is></c>'


def workbook(query,owner,financial=False):
    title = "ریز مالی" if financial else "گزارش فروش"
    file = SpooledTemporaryFile(max_size=2000000)
    keys = [c["name"] for c in query.column_descriptions if owner or c["name"]!="tariff"]
    with ZipFile(file,"w",ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
        for path,kind,target in [("_rels/.rels","officeDocument","xl/workbook.xml"),("xl/_rels/workbook.xml.rels","worksheet","worksheets/sheet1.xml")]:
            z.writestr(path,f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/{kind}" Target="{target}"/></Relationships>')
        z.writestr("xl/workbook.xml",f'<workbook xmlns="{MAIN}" xmlns:r="{REL}"><sheets><sheet name="{title}" sheetId="1" r:id="rId1"/></sheets></workbook>')
        with z.open("xl/worksheets/sheet1.xml","w") as out:
            def write(values):
                out.write(("<row>"+"".join(cell(v) for v in values)+"</row>").encode())
            out.write(f'<worksheet xmlns="{MAIN}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><cols><col min="1" max="25" width="21" customWidth="1"/></cols><sheetData>'.encode())
            write(LABELS[k] for k in keys)
            for i,row in enumerate(query.yield_per(500)):
                if i>=1048575:
                    raise HTTPException(422,"بازه را کوچک‌تر کنید")
                r=row._mapping
                write(VALUES.get(r[k],r[k]) if k in ("category","kind","mode","unit") else r[k] for k in keys)
            out.write(b"</sheetData></worksheet>")
    file.seek(0)
    def chunks():
        with file:
            while data:=file.read(65536):
                yield data
    return StreamingResponse(chunks(),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition":"attachment; filename=sales.xlsx"})
