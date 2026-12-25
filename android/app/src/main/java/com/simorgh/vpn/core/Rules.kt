package com.simorgh.vpn.core

/** Helpers for user-defined routing entries and DNS addresses (port of src/main/rules.js). */
object Rules {
    class Entry(val kind: String, val value: String)
    class Dns(val type: String, val host: String = "", val port: Int = 0, val path: String = "")

    fun isIPv4(s: String): Boolean {
        val parts = s.split('.')
        return parts.size == 4 && parts.all { it.isNotEmpty() && it.length <= 3 && it.all { c -> c in '0'..'9' } && it.toInt() <= 255 && (it.length == 1 || it[0] != '0') }
    }

    fun isIPv6(s: String): Boolean = s.contains(':') && Regex("^[0-9a-fA-F:.]+(%[\\w.-]+)?$").matches(s) && s.count { it == ':' } >= 2

    fun isIp(s: String): Boolean = isIPv4(s) || isIPv6(s)

    fun classify(entry: String?): Entry? {
        val e = (entry ?: "").trim()
        if (e.isEmpty() || e.startsWith("#")) return null
        val m = Regex("^(geosite|geoip|regexp|full|keyword|domain|ext):(.+)$", RegexOption.IGNORE_CASE).find(e)
        if (m != null) return Entry(m.groupValues[1].lowercase(), m.groupValues[2].trim())
        if (isIp(e.split('/')[0])) return Entry("ip", e)
        return Entry("domain", e.replace(Regex("^\\*\\."), "").replace(Regex("^https?://", RegexOption.IGNORE_CASE), "").replace(Regex("/.*$"), "").lowercase())
    }

    fun splitEntries(v: Any?): List<Entry> {
        val arr: List<String> = if (v is List<*>) v.map { it?.toString() ?: "" } else (v?.toString() ?: "").split(Regex("[\\s,;]+"))
        return arr.mapNotNull { classify(it) }
    }

    fun parseDns(addr: String?): Dns {
        val a = (addr ?: "").trim()
        if (a.isEmpty() || Regex("^(local|localhost|system)$", RegexOption.IGNORE_CASE).matches(a)) return Dns("local")
        var m = Regex("^(https|h3|tls|tcp|udp|quic)://(\\[[^\\]]+\\]|[^/:]+)(?::(\\d+))?(/.*)?$", RegexOption.IGNORE_CASE).find(a)
        if (m != null) {
            val type = m.groupValues[1].lowercase()
            val path = m.groupValues[4].ifEmpty { if (type == "https" || type == "h3") "/dns-query" else "" }
            return Dns(type, m.groupValues[2].removePrefix("[").removeSuffix("]"), m.groupValues[3].toIntOrNull() ?: 0, path)
        }
        m = Regex("^(\\[[^\\]]+\\]|[^/:]+)(?::(\\d+))?$").find(a)
        if (m != null) return Dns("udp", m.groupValues[1].removePrefix("[").removeSuffix("]"), m.groupValues[2].toIntOrNull() ?: 0)
        return Dns("udp", a)
    }
}
