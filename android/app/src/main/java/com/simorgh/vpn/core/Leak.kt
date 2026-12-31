package com.simorgh.vpn.core

/**
 * Leak test verdicts: does anything about this device still show while the tunnel is up?
 * Pure logic, mirrors judge() in src/main/leak.js and is checked against the same fixtures.
 */
object Leak {
    private fun isV4(s: String) = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(s)
    private fun isV6(s: String) = Regex("^[0-9a-fA-F:]+$").matches(s) && s.contains(':')

    fun parseV4(body: String): JObj? {
        val t = body.trim()
        if (t.startsWith("{")) {
            val j = try { Json.parse(t) as? JObj } catch (_: Exception) { null } ?: return null
            return if (j.s("status") == "success" && isV4(j.s("query"))) jobj("ip" to j.s("query"), "country" to j.s("country"), "code" to j.s("countryCode").uppercase()) else null
        }
        return if (isV4(t)) jobj("ip" to t, "country" to "", "code" to "") else null
    }

    fun parseV6(body: String): String? { val t = body.trim(); return if (isV6(t)) t.lowercase() else null }

    fun parseDns(body: String): JObj? {
        val j = try { Json.parse(body) as? JObj } catch (_: Exception) { null } ?: return null
        val d = j.o("dns") ?: return null
        if (d.s("ip").isEmpty()) return null
        val geo = d.s("geo"); val i = geo.indexOf(" - ")
        return jobj("ip" to d.s("ip"), "country" to (if (i >= 0) geo.substring(0, i) else geo), "org" to (if (i >= 0) geo.substring(i + 3) else ""))
    }

    /** Expands :: so two spellings of one address compare equal. */
    fun norm6(s: String): String {
        val a = s.lowercase().substringBefore('%')
        val parts: List<String> = if (a.contains("::")) {
            val h = a.substringBefore("::").let { if (it.isEmpty()) emptyList() else it.split(":") }
            val t = a.substringAfter("::").let { if (it.isEmpty()) emptyList() else it.split(":") }
            h + List(maxOf(0, 8 - h.size - t.size)) { "0" } + t
        } else a.split(":")
        return parts.joinToString(":") { it.trimStart('0').ifEmpty { "0" } }
    }

    private fun sameCountry(a: JObj?, b: JObj?): Boolean {
        if (a == null || b == null) return false
        if (a.s("code").isNotEmpty() && b.s("code").isNotEmpty()) return a.s("code").uppercase() == b.s("code").uppercase()
        return a.s("country").isNotEmpty() && b.s("country").isNotEmpty() && a.s("country").lowercase() == b.s("country").lowercase()
    }

    /**
     * @param m { real: {ip,country,code}?, seen: {ip,country,code}?, seenV6: String?, localV6: [String], dns: [{ip,country,org}] }
     * @return { ip:{state,..}, v6:{state,..}, dns:{state,..}, state } with state "ok" | "leak" | "unknown"
     */
    fun judge(m: JObj): JObj {
        val real = m.o("real"); val seen = m.o("seen")
        val ip = jobj("state" to "unknown", "seen" to (seen?.s("ip") ?: ""), "real" to (real?.s("ip") ?: ""), "country" to (seen?.let { it.s("country").ifEmpty { it.s("code") } } ?: ""))
        if (seen != null) ip["state"] = if (real != null && real.s("ip") == seen.s("ip")) "leak" else "ok"

        val mine = (m.a("localV6") ?: JArr()).map { norm6(it.toString()) }
        val seenV6 = m.s("seenV6")
        val v6 = jobj("state" to "ok", "seen" to seenV6, "has" to mine.isNotEmpty())
        if (seenV6.isNotEmpty() && mine.contains(norm6(seenV6))) v6["state"] = "leak"

        val uniq = JArr()
        for (d in (m.a("dns") ?: JArr())) { val o = d as? JObj ?: continue; if (o.s("ip").isEmpty()) continue; if (uniq.none { (it as JObj).s("ip") == o.s("ip") }) uniq.add(o) }
        val dns = jobj("state" to (if (uniq.isNotEmpty()) "ok" else "unknown"), "servers" to uniq)
        // a resolver in the home country only gives the user away when the exit is somewhere else
        val exitHome = sameCountry(seen, real)
        for (d in uniq) {
            val o = d as JObj
            if (real != null && o.s("ip") == real.s("ip") && ip.s("state") != "leak") dns["state"] = "leak"
            if (!exitHome && sameCountry(o, real)) dns["state"] = "leak"
        }
        if (ip.s("state") == "leak" && dns.s("state") == "ok") dns["state"] = "leak"

        val states = listOf(ip.s("state"), v6.s("state"), dns.s("state"))
        val state = if ("leak" in states) "leak" else if ("unknown" in states) "unknown" else "ok"
        return jobj("ip" to ip, "v6" to v6, "dns" to dns, "state" to state)
    }
}
