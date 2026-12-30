package com.simorgh.vpn.core

/**
 * Which sites are being used right now, and by which route (port of src/main/connlog.js). sing-box is asked for
 * its open connections only while the page is open; Xray has no such list, so its log lines are read instead.
 */
class ConnLog {
    class Row(val host: String, val port: Int, val net: String, val route: String) { var n = 0; var live = 0; var up = 0L; var down = 0L; var last = 0L }

    private val rows = LinkedHashMap<String, Row>()
    private val ids = HashMap<String, LongArray>()

    @Synchronized fun reset() { rows.clear(); ids.clear() }
    @Synchronized fun list(): List<Row> = rows.values.map { r -> Row(r.host, r.port, r.net, r.route).also { it.n = r.n; it.live = r.live; it.up = r.up; it.down = r.down; it.last = r.last } }.reversed()

    private fun touch(host: String, port: Int, net: String, route: String, now: Long): Row {
        val key = "$host:$port|$route"
        val r = rows.remove(key) ?: Row(host, port, net, route)
        r.last = now
        rows[key] = r // newest at the end
        if (rows.size > 300) rows.remove(rows.keys.first())
        return r
    }

    /** [names]: Xray logs at "info", where its routing lines carry the site's name instead of the bare address. */
    fun xray(line: String, names: Boolean, now: Long = System.currentTimeMillis()) {
        val c = (if (names) parseRoute(line) else parseAccess(line)) ?: return
        synchronized(this) { touch(c.host, c.port, c.net, c.route, now).n++ }
    }

    /** Takes sing-box's /connections answer. */
    @Synchronized
    fun live(json: JObj, now: Long = System.currentTimeMillis()) {
        for (r in rows.values) r.live = 0
        val seen = HashSet<String>()
        for (x in json.a("connections") ?: JArr()) {
            @Suppress("UNCHECKED_CAST") val c = x as? JObj ?: continue
            val m = c.o("metadata") ?: continue
            val port = m.i("destinationPort")
            val host = m.s("host").ifEmpty { m.s("destinationIP") }.lowercase()
            if (port == 53 || host.isEmpty()) continue
            val id = c.s("id")
            seen.add(id)
            val old = ids[id]
            val r = touch(host, port, m.s("network").ifEmpty { "tcp" }, if (c.strings("chains").contains("direct")) "direct" else "proxy", now)
            if (old == null) r.n++
            r.live++
            r.up += maxOf(0L, c.l("upload") - (old?.get(0) ?: 0L)); r.down += maxOf(0L, c.l("download") - (old?.get(1) ?: 0L))
            ids[id] = longArrayOf(c.l("upload"), c.l("download"))
        }
        ids.keys.retainAll(seen)
    }

    companion object {
        private val ROUTES = setOf("proxy", "direct", "block")
        private val ACCESS = Regex(" accepted (\\S+) \\[(\\S+) (?:->|>>|==) (\\S+)\\]")
        private val DETOUR = Regex("taking detour \\[(\\S+)\\] for \\[(tcp|udp):(\\S+)\\]")
        private val DEFAULT = Regex("default route for (tcp|udp):(\\S+)")
        private val HOSTPORT = Regex("^(.*):(\\d+)$")

        private fun row(target: String, net: String, route: String, def: Int = 0): Row? {
            val m = HOSTPORT.find(target)
            val port = m?.groupValues?.get(2)?.toIntOrNull() ?: def
            val host = (m?.groupValues?.get(1) ?: target).removePrefix("[").removeSuffix("]").lowercase()
            return if (host.isEmpty() || port == 0 || port == 53 || route !in ROUTES) null else Row(host, port, net, route)
        }

        fun parseAccess(line: String): Row? {
            val m = ACCESS.find(line) ?: return null
            if (m.groupValues[2] != "mixed-in") return null
            var to = m.groupValues[1]
            var net = "tcp"
            var def = 0
            when {
                to.startsWith("tcp:") || to.startsWith("udp:") -> { net = to.take(3); to = to.substring(4) }
                to.startsWith("http://", true) -> { to = to.substring(7); def = 80 }
                to.startsWith("https://", true) -> { to = to.substring(8); def = 443 }
                else -> to = to.removePrefix("//")
            }
            return row(to.substringBefore('/'), net, m.groupValues[3], def)
        }

        fun parseRoute(line: String): Row? {
            if (!line.contains("app/dispatcher")) return null
            DETOUR.find(line)?.let { return row(it.groupValues[3], it.groupValues[2], it.groupValues[1]) }
            DEFAULT.find(line)?.let { return row(it.groupValues[2], it.groupValues[1], "proxy") }
            return null
        }
    }
}
