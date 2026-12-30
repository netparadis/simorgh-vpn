package com.simorgh.vpn.core

/**
 * Reads the servers out of a Clash / mihomo config (port of src/main/clash.js). Only the "proxies" section is
 * needed, so this is a small reader for the YAML such files really use (block and flow style, quotes,
 * comments), not a full YAML implementation. Every scalar is returned as text.
 */
object Clash {
    private class Line(var ind: Int, var text: String)
    private class Bad(msg: String) : Exception(msg)

    // ---------------------------------------------------------------- YAML subset
    private fun quoteStart(s: String, i: Int) = (s[i] == '"' || s[i] == '\'') && (i == 0 || s[i - 1] in " \t,[{:-")

    private fun stripComment(s: String): String {
        var q = '\u0000'
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (q != '\u0000') { if (c == '\\' && q == '"') i++ else if (c == q) q = '\u0000' }
            else if (quoteStart(s, i)) q = c
            else if (c == '#' && (i == 0 || s[i - 1] == ' ' || s[i - 1] == '\t')) return s.substring(0, i)
            i++
        }
        return s
    }

    /** How many brackets stay open at the end of a line (quotes respected). */
    private fun openBrackets(s: String): Int {
        var q = '\u0000'
        var d = 0
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (q != '\u0000') { if (c == '\\' && q == '"') i++ else if (c == q) q = '\u0000' }
            else if (quoteStart(s, i)) q = c
            else if (c == '{' || c == '[') d++
            else if (c == '}' || c == ']') d--
            i++
        }
        return d
    }

    private val FLOW = Regex("(^|[:\\-]\\s+)[{\\[]")
    private fun bracketValue(t: String): Int = if (FLOW.containsMatchIn(t)) openBrackets(t) else 0
    private val HEAD = Regex("^proxies\\s*:(.*)$")

    /** The lines of the proxies section. */
    private fun section(text: String): ArrayList<Line> {
        val out = ArrayList<Line>()
        var inside = false
        var open = 0
        for (raw in text.split(Regex("\\r\\n|\\r|\\n"))) {
            val line = stripComment(raw.replace("\t", "  ")).trimEnd()
            if (line.isBlank()) continue
            val ind = line.length - line.trimStart().length
            val body = line.trim()
            if (open > 0) { val last = out.last(); last.text += " $body"; open = openBrackets(last.text); continue }
            if (ind == 0 && !body.startsWith("- ") && body != "-") {
                if (inside) break
                val m = HEAD.find(body) ?: continue
                inside = true
                if (m.groupValues[1].isBlank()) continue
                out.add(Line(0, m.groupValues[1].trim()))
            } else {
                if (!inside) continue
                out.add(Line(ind, body))
            }
            open = maxOf(0, bracketValue(out.last().text))
        }
        return out
    }

    private fun quoted(s: String, start: Int): Pair<String, Int> {
        var i = start
        val q = s[i++]
        val v = StringBuilder()
        while (i < s.length) {
            val c = s[i]
            if (q == '\'') {
                if (c == '\'') { if (i + 1 < s.length && s[i + 1] == '\'') { v.append('\''); i += 2; continue }; return Pair(v.toString(), i + 1) }
                v.append(c); i++; continue
            }
            if (c == '"') return Pair(v.toString(), i + 1)
            if (c == '\\') {
                val n = if (i + 1 < s.length) s[i + 1] else '\u0000'
                val len = when (n) { 'x' -> 2; 'u' -> 4; 'U' -> 8; else -> 0 }
                if (len > 0) {
                    val cp = s.substring(minOf(s.length, i + 2), minOf(s.length, i + 2 + len)).toLongOrNull(16) ?: -1
                    if (cp in 0..0x10ffff) v.appendCodePoint(cp.toInt())
                    i += 2 + len
                } else {
                    when (n) { 'n' -> v.append('\n'); 't' -> v.append('\t'); 'r' -> v.append('\r'); '0' -> v.append('\u0000'); 'b' -> v.append('\b'); 'e' -> v.append('\u001b'); '\u0000' -> { }; else -> v.append(n) }
                    i += 2
                }
                continue
            }
            v.append(c); i++
        }
        throw Bad("unclosed quote")
    }

    private val TAG = Regex("^(?:&\\S+|!!?\\w+)\\s+")
    private fun plain(text: String): String { val s = TAG.replace(text.trim(), ""); return if (s == "~" || s == "null") "" else s }

    private class Flow(val s: String, var i: Int) {
        private fun ws() { while (i < s.length && s[i] == ' ') i++ }

        private fun scalar(stopColon: Boolean): String {
            ws()
            if (i < s.length && (s[i] == '"' || s[i] == '\'')) { val r = quoted(s, i); i = r.second; ws(); return r.first }
            val st = i
            while (i < s.length && s[i] !in ",[]{}") { if (stopColon && s[i] == ':' && (i + 1 >= s.length || s[i + 1] in " ,[]{}")) break; i++ }
            return plain(s.substring(st, i))
        }

        fun value(depth: Int = 0): Any? {
            if (depth > 40) throw Bad("nested too deeply")
            ws()
            if (i < s.length && s[i] == '[') {
                val arr = JArr()
                i++
                while (true) {
                    ws()
                    if (i >= s.length) throw Bad("unclosed [")
                    if (s[i] == ']') { i++; return arr }
                    if (s[i] == ',') { i++; continue }
                    val at = i
                    arr.add(value(depth + 1))
                    if (i <= at) throw Bad("bad list")
                }
            }
            if (i < s.length && s[i] == '{') {
                val obj = JObj()
                i++
                while (true) {
                    ws()
                    if (i >= s.length) throw Bad("unclosed {")
                    if (s[i] == '}') { i++; return obj }
                    if (s[i] == ',') { i++; continue }
                    val at = i
                    val k = scalar(true)
                    ws()
                    if (i < s.length && s[i] == ':') { i++; ws(); obj[k] = if (i < s.length && s[i] in ",}") "" else value(depth + 1) } else obj[k] = ""
                    if (i <= at) throw Bad("bad mapping")
                }
            }
            return scalar(false)
        }
    }

    private fun value(text: String): Any? = when (text[0]) {
        '{', '[' -> Flow(text, 0).value()
        '"', '\'' -> quoted(text, 0).first
        else -> plain(text)
    }

    /** "key: value" -> (key, value text), or null when the text is not a mapping entry. */
    private fun splitKey(text: String): Pair<String, String>? {
        if (text[0] == '{' || text[0] == '[') return null
        if (text[0] == '"' || text[0] == '\'') {
            val r = try { quoted(text, 0) } catch (e: Exception) { return null }
            val rest = text.substring(r.second).trimStart()
            return if (rest.startsWith(":")) Pair(r.first, rest.substring(1).trim()) else null
        }
        for (i in text.indices) if (text[i] == ':' && (i + 1 == text.length || text[i + 1] == ' ')) return Pair(text.substring(0, i).trim(), text.substring(i + 1).trim())
        return null
    }

    private fun isItem(t: String) = t == "-" || t.startsWith("- ")
    private val ANCHOR = Regex("^&\\S+$")
    private val BLOCK_TEXT = Regex("^[|>][+-]?$")

    private fun block(lines: ArrayList<Line>, from: Int, ind: Int): Pair<Any?, Int> {
        var at = from
        if (at >= lines.size) return Pair("", at)
        if (isItem(lines[at].text)) {
            val arr = JArr()
            while (at < lines.size && lines[at].ind == ind && isItem(lines[at].text)) {
                val full = lines[at].text
                val rest = full.substring(1).trimStart()
                if (rest.isEmpty()) {
                    at++
                    if (at < lines.size && lines[at].ind > ind) { val r = block(lines, at, lines[at].ind); arr.add(r.first); at = r.second } else arr.add("")
                } else if (rest.startsWith("- ") || splitKey(rest) != null) {
                    lines[at] = Line(ind + full.length - rest.length, rest)
                    val r = block(lines, at, lines[at].ind)
                    arr.add(r.first); at = r.second
                } else { arr.add(value(rest)); at++ }
                while (at < lines.size && lines[at].ind > ind) at++ // leftovers of a shape this reader does not know
            }
            return Pair(arr, at)
        }
        val obj = JObj()
        while (at < lines.size && lines[at].ind == ind) {
            if (lines[at].text.startsWith("- ")) break
            val kv = splitKey(lines[at].text)
            at++
            if (kv == null) continue
            val (k, v) = kv
            if (v.isEmpty() || ANCHOR.matches(v)) {
                if (at < lines.size && (lines[at].ind > ind || (lines[at].ind == ind && lines[at].text.startsWith("- ")))) { val r = block(lines, at, lines[at].ind); obj[k] = r.first; at = r.second } else obj[k] = ""
            } else if (BLOCK_TEXT.matches(v)) {
                val parts = ArrayList<String>()
                while (at < lines.size && lines[at].ind > ind) parts.add(lines[at++].text)
                obj[k] = parts.joinToString("\n")
            } else obj[k] = value(v)
            while (at < lines.size && lines[at].ind > ind) at++
        }
        return Pair(obj, at)
    }

    private fun parseProxies(text: String): List<Any?> {
        val lines = section(text)
        if (lines.isEmpty()) return emptyList()
        val r = if (lines.size == 1 && lines[0].text[0] == '[') Flow(lines[0].text, 0).value() else block(lines, 0, lines[0].ind).first
        return r as? List<*> ?: emptyList<Any?>()
    }

    // ---------------------------------------------------------------- Clash proxy -> profile
    private fun str(o: Any?, k: String): String = when (val v = (o as? Map<*, *>)?.get(k)) {
        null -> ""
        is List<*> -> v.firstOrNull()?.let { if (it is Map<*, *> || it is List<*>) "" else it.toString() } ?: ""
        is Map<*, *> -> ""
        else -> v.toString()
    }
    private fun obj(o: Any?, k: String): Map<*, *> = (o as? Map<*, *>)?.get(k) as? Map<*, *> ?: emptyMap<String, Any?>()
    private fun lst(o: Any?, k: String): List<String> = when (val v = (o as? Map<*, *>)?.get(k)) {
        null -> emptyList()
        is List<*> -> v.map { it?.toString() ?: "" }.filter { it.isNotEmpty() }
        else -> v.toString().split(',').map { it.trim() }.filter { it.isNotEmpty() }
    }
    private val YES = Regex("^(true|1|yes|on)$", RegexOption.IGNORE_CASE)
    private fun yes(o: Any?, k: String) = YES.matches(str(o, k))
    private fun num(v: String): Int = parseIntJs(v) ?: 0
    private fun hostOf(h: Any?): String = str(h, "Host").ifEmpty { str(h, "host").ifEmpty { str(h, "HOST") } }

    private fun stream(p: JObj, x: Any?, tlsDefault: Boolean = false) {
        val t: JObj = when (val net = str(x, "network").ifEmpty { "tcp" }.lowercase()) {
            "ws" -> {
                val w = obj(x, "ws-opts")
                var path = str(w, "path").ifEmpty { str(x, "ws-path").ifEmpty { "/" } }
                val ed = num(str(w, "max-early-data"))
                if (ed > 0 && !Regex("[?&]ed=").containsMatchIn(path)) path += (if (path.contains('?')) "&" else "?") + "ed=" + ed
                jobj("type" to (if (yes(w, "v2ray-http-upgrade")) "httpupgrade" else "ws"), "host" to hostOf(obj(w, "headers")).ifEmpty { hostOf(obj(x, "ws-headers")) }, "path" to path)
            }
            "grpc" -> jobj("type" to "grpc", "serviceName" to str(obj(x, "grpc-opts"), "grpc-service-name"), "multiMode" to false, "authority" to "")
            "h2" -> { val h = obj(x, "h2-opts"); jobj("type" to "h2", "host" to lst(h, "host").joinToString(","), "path" to str(h, "path").ifEmpty { "/" }) }
            "http" -> { val h = obj(x, "http-opts"); jobj("type" to "tcp", "headerType" to "http", "host" to hostOf(obj(h, "headers")), "path" to lst(h, "path").joinToString(",").ifEmpty { "/" }) }
            "xhttp", "splithttp" -> { val h = obj(x, "xhttp-opts"); jobj("type" to "xhttp", "host" to str(h, "host").ifEmpty { hostOf(obj(h, "headers")) }, "path" to str(h, "path").ifEmpty { "/" }, "mode" to str(h, "mode").ifEmpty { "auto" }) }
            "tcp", "raw" -> jobj("type" to "tcp", "headerType" to "none")
            else -> throw Bad("unsupported network: $net")
        }
        val r = obj(x, "reality-opts")
        val reality = str(r, "public-key")
        val tls = jobj("type" to (if (reality.isNotEmpty()) "reality" else if (yes(x, "tls") || tlsDefault) "tls" else "none"))
        if (tls.s("type") != "none") {
            tls["sni"] = str(x, "servername").ifEmpty { str(x, "sni") }; tls["alpn"] = JArr(lst(x, "alpn")); tls["fingerprint"] = str(x, "client-fingerprint"); tls["allowInsecure"] = yes(x, "skip-cert-verify")
            if (reality.isNotEmpty()) { tls["publicKey"] = reality; tls["shortId"] = str(r, "short-id"); tls["spiderX"] = "" }
        }
        p["transport"] = t; p["tls"] = tls
    }

    private fun toProfile(x: Any?): JObj {
        val p = jobj("name" to str(x, "name").trim(), "address" to str(x, "server").trim(), "port" to num(str(x, "port")))
        fun set(vararg pairs: Pair<String, Any?>) { for ((k, v) in pairs) p[k] = v }
        when (val type = str(x, "type").lowercase()) {
            "vless" -> { set("protocol" to "vless", "uuid" to str(x, "uuid"), "flow" to str(x, "flow"), "encryption" to str(x, "encryption").ifEmpty { "none" }); stream(p, x) }
            "vmess" -> { set("protocol" to "vmess", "uuid" to str(x, "uuid"), "alterId" to num(str(x, "alterId")), "security" to str(x, "cipher").ifEmpty { "auto" }); stream(p, x) }
            "trojan" -> { set("protocol" to "trojan", "password" to str(x, "password"), "flow" to str(x, "flow")); stream(p, x, true) }
            "ss" -> {
                set("protocol" to "shadowsocks", "method" to str(x, "cipher").lowercase(), "password" to str(x, "password"), "transport" to jobj("type" to "tcp", "headerType" to "none"), "tls" to jobj("type" to "none"))
                val plug = str(x, "plugin")
                val o = obj(x, "plugin-opts")
                if (plug == "v2ray-plugin") {
                    p["transport"] = jobj("type" to "ws", "host" to str(o, "host"), "path" to str(o, "path").ifEmpty { "/" })
                    if (yes(o, "tls")) p["tls"] = jobj("type" to "tls", "sni" to str(o, "host"), "alpn" to JArr(), "fingerprint" to "", "allowInsecure" to yes(o, "skip-cert-verify"))
                } else if (plug == "obfs") { p["plugin"] = "obfs-local"; p["pluginOpts"] = "obfs=" + str(o, "mode").ifEmpty { "http" } + (if (str(o, "host").isNotEmpty()) ";obfs-host=" + str(o, "host") else "") }
                else if (plug.isNotEmpty()) throw Bad("unsupported plugin: $plug")
            }
            "hysteria2", "hy2" -> {
                if (p.i("port") == 0) p["port"] = num(str(x, "ports"))
                set("protocol" to "hysteria2", "password" to str(x, "password").ifEmpty { str(x, "auth") },
                    "hy2" to jobj("obfs" to str(x, "obfs"), "obfsPassword" to str(x, "obfs-password"), "ports" to str(x, "ports").replace("/", ","), "upMbps" to num(str(x, "up")), "downMbps" to num(str(x, "down"))),
                    "transport" to jobj("type" to "udp"), "tls" to jobj("type" to "tls", "sni" to str(x, "sni"), "alpn" to JArr(lst(x, "alpn")), "allowInsecure" to yes(x, "skip-cert-verify")))
            }
            "tuic" -> set("protocol" to "tuic", "uuid" to str(x, "uuid"), "password" to str(x, "password"), "tuic" to jobj("congestion" to str(x, "congestion-controller").ifEmpty { "bbr" }, "udpRelayMode" to str(x, "udp-relay-mode").ifEmpty { "native" }),
                "transport" to jobj("type" to "udp"), "tls" to jobj("type" to "tls", "sni" to str(x, "sni"), "alpn" to JArr(lst(x, "alpn")), "allowInsecure" to yes(x, "skip-cert-verify"), "disableSni" to yes(x, "disable-sni")))
            "socks5" -> { if (yes(x, "tls")) throw Bad("unsupported: socks5 over tls"); set("protocol" to "socks", "username" to str(x, "username"), "password" to str(x, "password")) }
            "wireguard" -> {
                val peer: Any? = ((x as? Map<*, *>)?.get("peers") as? List<*>)?.firstOrNull() ?: x
                fun pick(k: String) = str(peer, k).ifEmpty { str(x, k) }
                val own = (peer as? Map<*, *>)?.get("reserved")
                var res = (if (own is List<*>) lst(peer, "reserved") else lst(x, "reserved")).map { num(it) }
                val rs = str(peer, "reserved")
                if (own !is List<*> && Regex("[A-Za-z+/=]").containsMatchIn(rs)) res = B64.decodeBytes(rs).map { it.toInt() and 255 }
                p["address"] = pick("server").trim(); p["port"] = num(pick("port"))
                set("protocol" to "wireguard", "wg" to jobj("privateKey" to str(x, "private-key"), "publicKey" to pick("public-key"), "presharedKey" to pick("pre-shared-key"),
                    "addresses" to JArr(listOf(str(x, "ip"), str(x, "ipv6")).filter { it.isNotEmpty() }), "mtu" to num(str(x, "mtu")), "reserved" to (if (res.size == 3) JArr(res) else JArr())))
            }
            else -> throw Bad("unsupported protocol: " + type.ifEmpty { "?" })
        }
        if (p.s("address").isEmpty() || p.i("port") !in 1..65535) throw Bad("missing server")
        // through a share link, so the stored profile is exactly what the link parser produces
        return LinkParser.parseLink(LinkBuilder.build(p))
    }

    fun toProfiles(list: List<Any?>): LinkParser.ParseResult {
        val profiles = ArrayList<JObj>()
        val errors = ArrayList<LinkParser.ParseError>()
        for (x in list) try { profiles.add(toProfile(x)) } catch (e: Exception) { errors.add(LinkParser.ParseError(str(x, "name").take(60).ifEmpty { "(clash)" }, e.message ?: "invalid")) }
        return LinkParser.ParseResult(profiles, errors)
    }

    fun parse(text: String): LinkParser.ParseResult = toProfiles(parseProxies(text))
}
