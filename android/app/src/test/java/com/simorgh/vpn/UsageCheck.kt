package com.simorgh.vpn

import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.UsageStore
import java.io.File
import java.util.Calendar

object UsageCheck {
    fun run(): List<String> {
        val fails = ArrayList<String>()
        fun eq(label: String, exp: Any?, act: Any?) { if (exp != act) fails.add("$label: expected $exp, got $act") }
        val f = File.createTempFile("usage", ".json")
        f.delete()
        val now = Calendar.getInstance().apply { set(2026, 5, 15, 14, 30, 0) }.timeInMillis
        val day = 86400000L
        var u = UsageStore(f)
        u.session("a", "Alpha", "DE", now)
        u.add("a", "Alpha", "DE", 1000.0, 5000.0, 60.0, now)
        u.add("b", "Beta", null, 10.0, 20.0, 5.0, now)
        u.add("a", "Alpha", "DE", 100.0, 200.0, 30.0, now - day)
        u.add("a", "Alpha", "DE", 7.0, 9.0, 1.0, now - 5 * day)
        u.add("b", "Beta", "NL", 1.0, 1.0, 1.0, now - 40 * day)
        u.flush(now)
        u = UsageStore(f) // reload from disk
        val today = u.report("today", emptyMap(), now)
        eq("today.down", 5020.0, today.down); eq("today.up", 1010.0, today.up); eq("today.secs", 65.0, today.secs)
        eq("today.bars", 24, today.bars.size); eq("today.peak", "14:00", today.peak); eq("today.bar14", 5020.0, today.bars[14].down)
        eq("today.items", listOf("a", "b"), today.items.map { it.id }); eq("today.sessions", 1, today.items[0].sessions)
        val y = u.report("yesterday", emptyMap(), now)
        eq("yesterday.total", 300.0, y.total); eq("yesterday.items", 1, y.items.size)
        val w = u.report("7", mapOf("a" to ("Renamed" to "FR")), now)
        eq("7.total", 6000.0 + 30.0 + 300.0 + 16.0, w.total); eq("7.bars", 7, w.bars.size); eq("7.name", "Renamed", w.items[0].name); eq("7.country", "FR", w.items[0].country)
        eq("7.perDay", w.total / 7, w.perDay)
        val m = u.report("30", emptyMap(), now)
        eq("30.total", w.total, m.total); eq("30.bars", 30, m.bars.size)
        val all = u.report("all", emptyMap(), now)
        eq("all.total", w.total + 2.0, all.total); eq("all.bars", 12, all.bars.size); eq("all.country", "NL", all.items.first { it.id == "b" }.country)
        if (!u.csv().contains("\"Alpha\",5209,1107,91,1")) fails.add("csv: " + u.csv())
        u.reset()
        eq("reset", true, UsageStore(f).isEmpty())
        f.delete()

        eq("bytes0", "0 B", Fmt.bytes(0.0, "en").toString()); eq("bytes", "1.5 KB", Fmt.bytes(1536.0, "en").toString())
        eq("bytesMB", "78.8 MB", Fmt.bytes(78.8 * 1048576, "en").toString()); eq("bytesFa", "۷۸٫۸ MB", Fmt.bytes(78.8 * 1048576, "fa").toString())
        eq("speed", "342 KB/s", Fmt.speed(350000.0, "en").toString()); eq("speed2", "2.38 MB/s", Fmt.speed(2500000.0, "en").toString()); eq("speed0", "۰ KB/s", Fmt.speed(0.0, "fa").toString()); eq("clock", "01:02:03", Fmt.clock(3723, "en")); eq("clockFa", "۰۰:۰۰:۲۴", Fmt.clock(24, "fa"))
        eq("hm", "1:02", Fmt.hoursMinutes(3725.0, "en")); eq("round", "50 GB", Fmt.bytes(50.0 * 1073741824, "en").toString())
        eq("dur1", "42 s", Fmt.duration(42.0, "en")); eq("dur2", "۱۲ دقیقه", Fmt.duration(725.0, "fa")); eq("dur3", "3 h 5 min", Fmt.duration(11100.0, "en")); eq("dur4", "۲ ساعت", Fmt.duration(7200.0, "fa"))
        eq("big", "999 B", Fmt.bytes(999.0, "en").toString()); eq("gb", "1.21 GB", Fmt.bytes(1.3e9, "en").toString())
        return fails
    }
}
