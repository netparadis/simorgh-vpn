package com.simorgh.vpn.core

import java.util.Locale

/** Guesses the country of a server from its name: flag emoji, country/city words or an ISO code. */
object Geo {
    @Volatile private var codes: Set<String> = setOf("DE", "NL", "FI", "TR", "RU", "US", "GB", "FR", "SG", "JP", "AE", "CA", "SE", "CH", "IR")
    @Volatile private var coords: Map<String, DoubleArray> = emptyMap()
    @Volatile private var nameMap: List<Pair<String, String>>? = null
    private val LATE = setOf("GB", "TR", "IN", "IT", "AT", "BE", "NO", "IS", "MY", "ID", "AM", "MD", "HR", "ZA")
    private val SEPARATORS = Regex("[_|/\\\\\\[\\](){}:;,.·•\\-–—]+")

    /** @param countriesJson {"DE":[lat,lon],...} */
    fun init(countriesJson: String) {
        try {
            val j = Json.parseObj(countriesJson)
            val c = HashMap<String, DoubleArray>()
            for ((k, v) in j) {
                val l = v as? List<*> ?: continue
                if (l.size >= 2) c[k] = doubleArrayOf((l[0] as Number).toDouble(), (l[1] as Number).toDouble())
            }
            coords = c
            codes = c.keys.toSet()
            nameMap = null
        } catch (_: Exception) {
        }
    }

    fun isCountry(code: String?): Boolean = code != null && codes.contains(code)

    /** [lat, lon] of the country's centre, or null. */
    fun position(code: String?): DoubleArray? = if (code == null) null else coords[code.uppercase()]

    fun displayName(code: String?, lang: String): String {
        if (code.isNullOrEmpty()) return ""
        return try {
            val n = Locale("", code.uppercase()).getDisplayCountry(Locale(lang))
            if (n.isNullOrEmpty()) code.uppercase() else n
        } catch (_: Exception) {
            code.uppercase()
        }
    }

    private fun names(): List<Pair<String, String>> {
        nameMap?.let { return it }
        val m = LinkedHashMap<String, String>()
        for (loc in listOf(Locale.ENGLISH, Locale("fa"))) {
            for (c in codes) {
                try {
                    val n = Locale("", c).getDisplayCountry(loc)
                    if (!n.isNullOrEmpty() && n != c) m[n.lowercase(Locale.ROOT)] = c
                } catch (_: Exception) {
                }
            }
        }
        for ((k, v) in GeoData.ALIASES) m[k] = v
        val list = m.entries.map { it.key to it.value }
        nameMap = list
        return list
    }

    private fun boundary(ch: Char): Boolean = !(ch in 'a'..'z' || ch in '\u0600'..'\u06ff')

    fun fromName(name: String?): String? {
        val s = name ?: ""
        // regional-indicator pair (flag emoji)
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            val n = Character.charCount(cp)
            if (cp in 0x1F1E6..0x1F1FF && i + n < s.length) {
                val cp2 = s.codePointAt(i + n)
                if (cp2 in 0x1F1E6..0x1F1FF) {
                    val code = "" + (cp - 0x1F1E6 + 65).toChar() + (cp2 - 0x1F1E6 + 65).toChar()
                    if (codes.contains(code)) return code
                    break
                }
            }
            i += n
        }
        val low = s.lowercase(Locale.ROOT).replace(SEPARATORS, " ").replace(Regex("\\s+"), " ")
        var best: String? = null
        var bestLen = 0
        for ((n, c) in names()) {
            if (n.length < 3 || n.length <= bestLen) continue
            val at = low.indexOf(n)
            if (at < 0) continue
            val before = if (at == 0) ' ' else low[at - 1]
            val after = if (at + n.length >= low.length) ' ' else low[at + n.length]
            if (boundary(before) && boundary(after)) { best = c; bestLen = n.length }
        }
        if (best != null) return best
        val toks = s.split(Regex("[^A-Za-z]+")).filter { it.length == 2 && it == it.uppercase(Locale.ROOT) }
        for (t in toks) if (codes.contains(t) && !GeoData.AMBIGUOUS.contains(t)) return t
        for (t in toks) if (codes.contains(t) && LATE.contains(t)) return t
        return null
    }

    /** Removes flag emojis and leading separators from a config name for display. */
    fun cleanName(name: String?): String {
        val s = name ?: ""
        val sb = StringBuilder()
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            val n = Character.charCount(cp)
            if (cp !in 0x1F1E6..0x1F1FF) sb.appendCodePoint(cp)
            i += n
        }
        val out = sb.toString().replace(Regex("^[\\s|·\\-_]+"), "").trim()
        return out.ifEmpty { s }
    }
}
