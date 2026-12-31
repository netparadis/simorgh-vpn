پارادیس برای مک
================

نصب
----
۱. آیکون Paradis را بکشید و روی پوشهٔ Applications رها کنید.
۲. از Launchpad یا پوشهٔ Applications آن را باز کنید.

بار اول که باز نمی‌شود
----------------------
این برنامه با حساب توسعه‌دهندهٔ اپل امضا نشده است، برای همین مک بار اول جلوی آن را می‌گیرد.
یکی از این دو راه را یک بار انجام دهید:

راه اول (ساده):
  System Settings  ←  Privacy & Security  ←  پایین صفحه، کنار نام Paradis روی «Open Anyway» بزنید.

راه دوم (اگر پیام «damaged» یا «آسیب دیده» دیدید):
  برنامهٔ Terminal را باز کنید، این خط را وارد کنید و Enter بزنید:

      xattr -cr /Applications/Paradis.app

  سپس برنامه را دوباره باز کنید.

نکته‌ها
------
- حالت «پروکسی سیستم» مرورگرها و بیشتر برنامه‌ها را پوشش می‌دهد. حالت TUN و کیل‌سوییچ در نسخهٔ مک نیست.
- آیکون برنامه بالای صفحه، کنار ساعت می‌نشیند؛ با بستن پنجره، برنامه همان‌جا می‌ماند.
- تنظیمات و کانفیگ‌ها اینجا نگه داشته می‌شوند:  ~/Library/Application Support/Paradis
- برای حذف: برنامه را از Applications به سطل زباله بکشید.

Paradis for macOS (English)
---------------------------
Drag Paradis to Applications. The app is not signed with an Apple developer account, so the first
time open System Settings > Privacy & Security and press "Open Anyway" next to Paradis, or run
    xattr -cr /Applications/Paradis.app
in Terminal. System proxy mode covers browsers and most apps; TUN mode is not part of the Mac build.
