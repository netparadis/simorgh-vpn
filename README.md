# پارادیس (Paradis)

کلاینت **ویندوز (پرتابل)**، **مک (نصبی)** و **اندروید** برای **Xray-core** و **sing-box** با رابط کاربری دوزبانه (فارسی / English).

## دانلود و اجرا

1. از بخش **Releases** همین ریپازیتوری فایل `Paradis-…-win-x64-portable.zip` را دانلود کنید.
2. فایل را Extract کنید و `Paradis.exe` را اجرا کنید. نصب لازم نیست و همه‌چیز داخل همان پوشه می‌ماند.

### مک

فایل `Paradis-…-mac-arm64.dmg` (مک‌های Apple Silicon) یا `Paradis-…-mac-x64.dmg` (مک‌های Intel) را باز کنید و Paradis را روی Applications بکشید.
برنامه امضای اپل ندارد؛ بار اول از System Settings ← Privacy & Security روی Open Anyway بزنید، یا در Terminal: `xattr -cr /Applications/Paradis.app`.
نسخهٔ مک حالت پروکسی سیستم و فقط‌پورت دارد (بدون TUN و کیل‌سوییچ).

### اندروید

فایل `Paradis-…-android-arm64-v8a.apk` را از بخش **Releases** دانلود و نصب کنید (اندروید ۷ به بالا، پردازنده‌های arm64).
نسخهٔ اندروید یک برنامهٔ کاملاً بومی است (Kotlin + Jetpack Compose، بدون WebView): `VpnService` + کتابخانهٔ hev-socks5-tunnel + هسته‌های Xray و sing-box.
منطق خواندن لینک‌ها و ساخت کانفیگ به Kotlin منتقل شده و با خروجی نسخهٔ ویندوز (فایل `test/android-fixtures.js`) مقایسه می‌شود.
سورس در پوشهٔ `android/` و کلید امضا در `android/signing/` قرار دارد.

## امکانات

- پروتکل‌ها: VLESS (Reality / Vision / XHTTP / WS / gRPC / HTTPUpgrade / mKCP)، VMess، Trojan، Shadowsocks (و 2022)، Hysteria2، TUIC، SOCKS، WireGuard و JSON کامل Xray یا sing-box
- انتخاب هسته: خودکار، Xray یا sing-box (در حالت خودکار هستهٔ سازگار با هر کانفیگ انتخاب می‌شود)
- لینک اشتراک (Subscription) با نمایش حجم مصرفی و تاریخ انقضا و به‌روزرسانی خودکار
- حالت‌های اتصال: پروکسی سیستم، **TUN** (کل ترافیک سیستم) و فقط پورت محلی
- **کیل‌سوییچ** بر پایهٔ فایروال ویندوز، و **تونل‌سازی جداگانه** برای برنامه‌ها
- مسیریابی: دور زدن سایت‌های ایرانی و شبکهٔ محلی، مسدودسازی تبلیغات و QUIC، قوانین سفارشی
- پرچم کشور، پینگ واقعی (HTTP) یا TCP، نمایش IP خروجی، سرعت لحظه‌ای دانلود و آپلود
- افزودن با کلیپ‌بورد (Ctrl+V)، QR از صفحه یا تصویر، فایل یا ورود دستی؛ اشتراک‌گذاری با QR
- TLS Fragment، Mux، uTLS fingerprint، DNS سفارشی، اجرای خودکار با ویندوز، System Tray
- **اشتراک اتصال با دستگاه‌های دیگر** (تلویزیون، کنسول، گوشی) با آدرس، پورت، رمز اختیاری و QR
- **تست نشت** (IP، IPv6، DNS)
- پوستهٔ تیره و روشن، نقشهٔ لمسی (چرخاندن، یک نقطه برای هر کشور، اتصال به سریع‌ترین کانفیگ آن کشور)

## ساخت از سورس

```bash
npm ci
npm run assets          # پرچم‌ها، فونت، آیکون‌ها، نقشه و GeoIP
node scripts/fetch-cores.js   # دانلود هسته‌های رسمی در پوشه cores
npm start               # اجرای نسخهٔ توسعه
npm test                # تست واحد + تست سرتاسری با هسته‌های واقعی
node scripts/pack.js    # ساخت پوشهٔ پرتابل در dist/Paradis
```

GitHub Actions (`.github/workflows/build.yml`) روی هر push به `main` همهٔ تست‌ها را روی لینوکس و ویندوز اجرا می‌کند
(از جمله TUN، کیل‌سوییچ و تونل‌سازی جداگانه روی ویندوز واقعی)، برنامه را بسته‌بندی می‌کند و فایل zip را در Releases می‌گذارد.

## ساختار

| مسیر | توضیح |
| --- | --- |
| `src/main` | پردازش اصلی: پارسر لینک‌ها، سازندهٔ کانفیگ Xray و sing-box، موتور اتصال، پروکسی سیستم، کیل‌سوییچ |
| `src/renderer` | رابط کاربری (HTML/CSS/JS بدون فریم‌ورک) |
| `test` | تست‌های واحد، سرتاسری و ویندوز |
| `scripts` | آماده‌سازی دارایی‌ها، دانلود هسته‌ها و بسته‌بندی |

## English

Paradis is a portable Windows client for Xray-core and sing-box with a Persian/English Material-style UI:
share links and subscriptions, system proxy / TUN / port-only modes, firewall kill switch, per-app split
tunneling, routing rules, real-delay ping, exit IP and country flags. Download the zip from **Releases**,
extract it and run `Paradis.exe`.

## مجوزها

کد این برنامه با مجوز MIT منتشر می‌شود. هسته‌ها برنامه‌های مستقلی هستند که بدون تغییر در کنار برنامه قرار می‌گیرند:
[Xray-core](https://github.com/XTLS/Xray-core) (MPL-2.0) و [sing-box](https://github.com/SagerNet/sing-box) (GPL-3.0).
پرچم‌ها از flag-icons (MIT)، آیکون‌ها از Lucide (ISC)، فونت Vazirmatn (OFL) و پایگاه GeoIP از ip-location-db (CC0).
