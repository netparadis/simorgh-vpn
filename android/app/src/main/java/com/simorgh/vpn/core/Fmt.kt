package com.simorgh.vpn.core

import java.util.Locale

/** Number formatting shared by all screens. Persian UI uses Persian digits. */
object Fmt {
    class Sized(val value: String, val unit: String) {
        override fun toString(): String = "$value $unit"
    }

    fun digits(s: String, lang: String): String {
        if (lang != "fa") return s
        val sb = StringBuilder(s.length)
        for (c in s) sb.append(if (c in '0'..'9') ('\u06F0' + (c - '0')) else if (c == '.' && sb.isNotEmpty() && sb.last() in '\u06F0'..'\u06F9') '٫' else c)
        return sb.toString()
    }

    private fun num(v: Double): String = when {
        v >= 100 -> String.format(Locale.US, "%.0f", v)
        v >= 10 -> String.format(Locale.US, "%.1f", v).removeSuffix(".0")
        else -> String.format(Locale.US, "%.2f", v).trimEnd('0').trimEnd('.').ifEmpty { "0" }
    }

    fun bytes(n: Double, lang: String): Sized {
        val units = listOf("B", "KB", "MB", "GB", "TB")
        var v = if (n < 0) 0.0 else n
        var i = 0
        while (v >= 1000 && i < units.size - 1) { v /= 1024; i++ }
        return Sized(digits(if (i == 0) v.toLong().toString() else num(v), lang), units[i])
    }

    /** Transfer speed in bytes per second: "0 KB/s", "512 KB/s", "2.35 MB/s". */
    fun speed(bytesPerSec: Double, lang: String): Sized {
        val b = if (bytesPerSec < 0) 0.0 else bytesPerSec
        if (b >= 1048576) return Sized(digits(num(b / 1048576), lang), "MB/s")
        return Sized(digits(Math.round(b / 1024).toString(), lang), "KB/s")
    }

    fun clock(totalSecs: Long, lang: String): String {
        val s = if (totalSecs < 0) 0 else totalSecs
        return digits(String.format(Locale.US, "%02d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60), lang)
    }

    /** 3725 s -> "1:02" (hours:minutes) */
    fun hoursMinutes(totalSecs: Double, lang: String): String {
        val m = (totalSecs / 60).toLong()
        return digits(String.format(Locale.US, "%d:%02d", m / 60, m % 60), lang)
    }

    fun int(n: Long, lang: String): String = digits(n.toString(), lang)

    /** "42 s", "12 min", "3 h 05 min" (Persian: "۴۲ ثانیه", "۱۲ دقیقه", "۳ ساعت و ۵ دقیقه"). */
    fun duration(totalSecs: Double, lang: String): String {
        val s = if (totalSecs < 0) 0L else totalSecs.toLong()
        val fa = lang == "fa"
        return when {
            s < 60 -> digits("$s", lang) + if (fa) " ثانیه" else " s"
            s < 3600 -> digits("${s / 60}", lang) + if (fa) " دقیقه" else " min"
            fa -> digits("${s / 3600}", lang) + " ساعت" + (if ((s % 3600) / 60 > 0) " و " + digits("${(s % 3600) / 60}", lang) + " دقیقه" else "")
            else -> "${s / 3600} h" + (if ((s % 3600) / 60 > 0) " ${(s % 3600) / 60} min" else "")
        }
    }

    /** Keeps a date or other left-to-right token in its own order inside right-to-left text.
     *  (The Persian decimal sign would make the digits around it swap places, so a point is used here.) */
    fun isolate(s: String): String = "\u2066" + s.replace('\u066B', '.') + "\u2069"
}
