package com.simorgh.vpn.core

import java.io.File
import java.util.Calendar

/** Traffic usage history: per day, per hour (recent days) and per config. Same file format as the desktop build. */
class UsageStore(private val file: File) {
    class Bar(val label: String, val up: Double, val down: Double)
    class Item(val id: String, val name: String, val country: String?, val up: Double, val down: Double, val secs: Double, val sessions: Int)
    class Report(val up: Double, val down: Double, val secs: Double, val perDay: Double, val peak: String, val bars: List<Bar>, val hourly: Boolean, val items: List<Item>) {
        val total: Double get() = up + down
    }

    private var days = JObj()
    private var hours = JObj()
    private var profiles = JObj()
    private var dirty = false
    private var lastFlush = 0L

    init {
        try {
            if (file.exists()) {
                val j = Json.parseObj(file.readText())
                days = j.o("days") ?: JObj(); hours = j.o("hours") ?: JObj(); profiles = j.o("profiles") ?: JObj()
            }
        } catch (_: Exception) {
        }
    }

    companion object {
        private fun p2(n: Int) = n.toString().padStart(2, '0')
        fun dayKey(c: Calendar): String = "${c.get(Calendar.YEAR)}-${p2(c.get(Calendar.MONTH) + 1)}-${p2(c.get(Calendar.DAY_OF_MONTH))}"
        fun hourKey(c: Calendar): String = "${dayKey(c)}T${p2(c.get(Calendar.HOUR_OF_DAY))}"
        private fun cal(ms: Long): Calendar = Calendar.getInstance().apply { timeInMillis = ms }
        private fun bump(o: JObj, key: String, by: Double) { o[key] = o.d(key) + by }
        private fun child(parent: JObj, key: String, init: () -> JObj): JObj = parent.o(key) ?: init().also { parent[key] = it }
    }

    /** Adds byte deltas and connected seconds for one config. */
    @Synchronized
    fun add(id: String, name: String, country: String?, up: Double, down: Double, secs: Double, now: Long = System.currentTimeMillis()) {
        if (up == 0.0 && down == 0.0 && secs == 0.0) return
        val c = cal(now)
        val day = child(days, dayKey(c)) { jobj("up" to 0, "down" to 0, "secs" to 0, "by" to JObj()) }
        bump(day, "up", up); bump(day, "down", down); bump(day, "secs", secs)
        val by = child(child(day, "by") { JObj() }, id) { jobj("up" to 0, "down" to 0, "secs" to 0) }
        bump(by, "up", up); bump(by, "down", down); bump(by, "secs", secs)
        val h = child(hours, hourKey(c)) { jobj("up" to 0, "down" to 0) }
        bump(h, "up", up); bump(h, "down", down)
        val pr = child(profiles, id) { jobj("up" to 0, "down" to 0, "secs" to 0, "sessions" to 0, "first" to now) }
        bump(pr, "up", up); bump(pr, "down", down); bump(pr, "secs", secs)
        pr["last"] = now; pr["name"] = name
        if (country != null) pr["country"] = country
        dirty = true
        if (now - lastFlush > 15000) flush(now)
    }

    @Synchronized
    fun session(id: String, name: String, country: String?, now: Long = System.currentTimeMillis()) {
        val pr = child(profiles, id) { jobj("up" to 0, "down" to 0, "secs" to 0, "sessions" to 0, "first" to now) }
        pr["sessions"] = pr.i("sessions") + 1
        pr["name"] = name; pr["last"] = now
        if (country != null) pr["country"] = country
        dirty = true
        flush(now)
    }

    private fun prune(now: Long) {
        val dayLimit = dayKey(cal(now - 400L * 86400000))
        days.keys.filter { it < dayLimit }.forEach { days.remove(it) }
        val hourLimit = hourKey(cal(now - 3L * 86400000))
        hours.keys.filter { it < hourLimit }.forEach { hours.remove(it) }
    }

    @Synchronized
    fun flush(now: Long = System.currentTimeMillis()) {
        lastFlush = now
        if (!dirty) return
        dirty = false
        prune(now)
        try {
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(Json.str(jobj("days" to days, "hours" to hours, "profiles" to profiles)))
            if (!tmp.renameTo(file)) { file.writeText(tmp.readText()); tmp.delete() }
        } catch (_: Exception) {
            // disk full / read-only: keep in memory
        }
    }

    @Synchronized
    fun reset() {
        days = JObj(); hours = JObj(); profiles = JObj()
        dirty = true
        flush()
    }

    @Synchronized
    fun isEmpty(): Boolean = days.isEmpty() && profiles.isEmpty()

    /**
     * @param range today | yesterday | 7 | 30 | all
     * @param names current display name/country of the configs that still exist (id -> name, country)
     */
    @Synchronized
    fun report(range: String, names: Map<String, Pair<String, String?>> = emptyMap(), now: Long = System.currentTimeMillis()): Report {
        val bars = ArrayList<Bar>()
        val by = LinkedHashMap<String, DoubleArray>()
        var up = 0.0
        var down = 0.0
        var secs = 0.0
        var dayCount = 1
        val hourly = range == "today" || range == "yesterday"
        fun addDay(key: String) {
            val d = days.o(key) ?: return
            up += d.d("up"); down += d.d("down"); secs += d.d("secs")
            for ((id, v) in d.o("by") ?: JObj()) {
                val o = v as? JObj ?: continue
                val a = by.getOrPut(id) { DoubleArray(3) }
                a[0] += o.d("up"); a[1] += o.d("down"); a[2] += o.d("secs")
            }
        }
        if (hourly) {
            val c = cal(now - (if (range == "yesterday") 86400000L else 0L))
            val dk = dayKey(c)
            addDay(dk)
            for (h in 0..23) {
                val o = hours.o("${dk}T${p2(h)}")
                bars.add(Bar(p2(h), o?.d("up") ?: 0.0, o?.d("down") ?: 0.0))
            }
        } else if (range == "all") {
            // one bar per month, last 12 months
            val months = LinkedHashMap<String, DoubleArray>()
            val c = cal(now)
            c.set(Calendar.DAY_OF_MONTH, 1)
            c.add(Calendar.MONTH, -11)
            for (i in 0 until 12) { months["${c.get(Calendar.YEAR)}-${p2(c.get(Calendar.MONTH) + 1)}"] = DoubleArray(2); c.add(Calendar.MONTH, 1) }
            for (key in days.keys.sorted()) {
                addDay(key)
                val d = days.o(key) ?: continue
                months[key.take(7)]?.let { it[0] += d.d("up"); it[1] += d.d("down") }
            }
            for ((k, v) in months) bars.add(Bar(k.substring(5), v[0], v[1]))
            dayCount = maxOf(1, days.size)
        } else {
            val n = range.toIntOrNull() ?: 7
            dayCount = n
            for (i in n - 1 downTo 0) {
                val c = cal(now - i * 86400000L)
                val key = dayKey(c)
                addDay(key)
                val d = days.o(key)
                bars.add(Bar("${c.get(Calendar.MONTH) + 1}/${c.get(Calendar.DAY_OF_MONTH)}", d?.d("up") ?: 0.0, d?.d("down") ?: 0.0))
            }
        }
        val peak = bars.maxByOrNull { it.up + it.down }?.takeIf { it.up + it.down > 0 }?.let { if (hourly) "${it.label}:00" else it.label } ?: ""
        val items = by.map { (id, v) ->
            val pr = profiles.o(id)
            val cur = names[id]
            Item(id, cur?.first ?: pr?.s("name")?.ifEmpty { null } ?: id, cur?.second ?: pr?.s("country")?.ifEmpty { null }, v[0], v[1], v[2], pr?.i("sessions") ?: 0)
        }.filter { it.up + it.down > 0 || it.secs > 0 }.sortedByDescending { it.up + it.down }
        return Report(up, down, secs, (up + down) / dayCount, peak, bars, hourly, items)
    }

    @Synchronized
    fun csv(): String {
        val rows = ArrayList<String>()
        rows.add("date,download_bytes,upload_bytes,connected_seconds")
        for (k in days.keys.sorted()) { val d = days.o(k) ?: continue; rows.add("$k,${Math.round(d.d("down"))},${Math.round(d.d("up"))},${Math.round(d.d("secs"))}") }
        rows.add(""); rows.add("config,download_bytes,upload_bytes,connected_seconds,sessions")
        for (pr in profiles.values.mapNotNull { it as? JObj }.sortedByDescending { it.d("up") + it.d("down") }) {
            rows.add("\"${pr.s("name").replace("\"", "\"\"")}\",${Math.round(pr.d("down"))},${Math.round(pr.d("up"))},${Math.round(pr.d("secs"))},${pr.i("sessions")}")
        }
        return "\uFEFF" + rows.joinToString("\r\n") + "\r\n"
    }
}
