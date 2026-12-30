package com.simorgh.vpn.core

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.SecureRandom

/**
 * Share-link parser: converts vless/vmess/trojan/ss/hysteria2/tuic/socks/wireguard links
 * (and raw Xray / sing-box JSON) into one normalized profile object. This is a line-by-line
 * port of the desktop parser (src/main/parser.js); both are checked against the same fixtures.
 */
object LinkParser {
    class ParseError(val line: String, val error: String)
    class ParseResult(val profiles: List<JObj>, val errors: List<ParseError>)

    private val rnd = SecureRandom()
    private val INVISIBLE = Regex("[\\uFEFF\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069]")
    private const val SCHEMES = "vless|vmess|trojan|ss|hysteria2|hy2|tuic|socks5?|wireguard|wg"
    val LINK_RE = Regex("^($SCHEMES)://", RegexOption.IGNORE_CASE)
    private val START = Regex("(?:^|[\\s\"'<>(\\[,;])((?:$SCHEMES)://)", RegexOption.IGNORE_CASE)

    fun newId(): String {
        val b = ByteArray(8)
        rnd.nextBytes(b)
        return b.joinToString("") { String.format("%02x", it.toInt() and 0xFF) }
    }

    fun b64decode(str: String?): String = B64.decode((str ?: "").trim())

    private fun looksBase64(s: String): Boolean =
        Regex("^[A-Za-z0-9+/_=\\s-]+$").matches(s) && s.replace(Regex("\\s+"), "").length >= 8

    /** decodeURIComponent that returns its input unchanged when the escapes are malformed. */
    fun dec(s: String?): String {
        if (s == null) return ""
        if (s.indexOf('%') < 0) return s
        try {
            val sb = StringBuilder()
            var i = 0
            while (i < s.length) {
                if (s[i] != '%') { sb.append(s[i]); i++; continue }
                val bytes = ByteArrayOutputStream()
                while (i < s.length && s[i] == '%') {
                    if (i + 3 > s.length) return s
                    val v = s.substring(i + 1, i + 3).toIntOrNull(16) ?: return s
                    if (s[i + 1] == '+' || s[i + 1] == '-') return s
                    bytes.write(v)
                    i += 3
                }
                val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                sb.append(decoder.decode(ByteBuffer.wrap(bytes.toByteArray())))
            }
            return sb.toString()
        } catch (e: Exception) {
            return s
        }
    }

    fun encodeURIComponent(s: String): String {
        val sb = StringBuilder()
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = (b.toInt() and 0xFF).toChar()
            if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || "-_.!~*'()".indexOf(c) >= 0) sb.append(c)
            else sb.append(String.format("%%%02X", b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun parseQuery(q: String): LinkedHashMap<String, String> {
        val out = LinkedHashMap<String, String>()
        if (q.isEmpty()) return out
        for (part in q.split('&')) {
            if (part.isEmpty()) continue
            val i = part.indexOf('=')
            val k = dec(if (i < 0) part else part.substring(0, i)).trim()
            val v = if (i < 0) "" else dec(part.substring(i + 1))
            if (k.isNotEmpty()) out[k] = v
        }
        return out
    }

    private class Uri(val scheme: String, val userinfo: String, val host: String, val port: String, val path: String, val query: Map<String, String>, val fragment: String)

    /** Splits scheme://userinfo@host:port/path?query#fragment without a strict URL parser. */
    private fun splitUri(link: String): Uri {
        val m = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://(.*)$", RegexOption.DOT_MATCHES_ALL).find(link.trim()) ?: throw IllegalArgumentException("not a link")
        var rest = m.groupValues[2]
        var fragment = ""
        val hi = rest.indexOf('#')
        if (hi >= 0) { fragment = dec(rest.substring(hi + 1)); rest = rest.substring(0, hi) }
        var query = ""
        val qi = rest.indexOf('?')
        if (qi >= 0) { query = rest.substring(qi + 1); rest = rest.substring(0, qi) }
        var path = ""
        val at = rest.lastIndexOf('@')
        val si = rest.indexOf('/', if (at < 0) 0 else at)
        if (si >= 0) { path = rest.substring(si); rest = rest.substring(0, si) }
        var userinfo = ""
        var hostport = rest
        if (at >= 0) { userinfo = rest.substring(0, at); hostport = rest.substring(at + 1) }
        var host = hostport
        var port = ""
        if (hostport.startsWith("[")) {
            val e = hostport.indexOf(']')
            if (e < 0) throw IllegalArgumentException("invalid host")
            host = hostport.substring(1, e)
            port = hostport.substring(e + 1).removePrefix(":")
        } else {
            val ci = hostport.lastIndexOf(':')
            if (ci >= 0) { host = hostport.substring(0, ci); port = hostport.substring(ci + 1) }
        }
        return Uri(m.groupValues[1].lowercase(), userinfo, dec(host), port, path, parseQuery(query), fragment.trim())
    }

    private fun toPort(p: String?, def: Int = 0): Int {
        val n = parseIntJs((p ?: "").split(',')[0].split('-')[0])
        if (n != null && n > 0 && n < 65536) return n
        if (def != 0) return def
        throw IllegalArgumentException("invalid port")
    }

    private fun isTrue(v: String?): Boolean = v == "1" || v == "true"
    private fun list(v: String?): JArr = JArr((v ?: "").split(',').map { it.trim() }.filter { it.isNotEmpty() })

    private fun normNet(type: String?): String {
        val t = (if (type.isNullOrEmpty()) "tcp" else type).lowercase()
        return when (t) {
            "raw", "tcp", "" -> "tcp"
            "http", "h2" -> "h2"
            "splithttp", "xhttp" -> "xhttp"
            "mkcp", "kcp" -> "kcp"
            "gun" -> "grpc"
            else -> t
        }
    }

    private fun orEmpty(q: Map<String, String>, vararg keys: String): String {
        for (k in keys) { val v = q[k]; if (!v.isNullOrEmpty()) return v }
        return ""
    }

    /** Fills p.transport and p.tls from link query parameters. */
    private fun stream(p: JObj, q: Map<String, String>, defSecurity: String) {
        val net = normNet(orEmpty(q, "type", "net"))
        val transport = jobj("type" to net)
        val host = q["host"] ?: ""
        val path = q["path"] ?: ""
        if (net == "ws" || net == "httpupgrade" || net == "h2" || net == "xhttp") {
            transport["host"] = host; transport["path"] = path.ifEmpty { "/" }
        }
        if (net == "xhttp") {
            transport["mode"] = orEmpty(q, "mode").ifEmpty { "auto" }
            val extra = q["extra"]
            if (!extra.isNullOrEmpty()) { try { transport["extra"] = Json.parse(extra) } catch (_: Exception) { } }
        }
        if (net == "grpc") {
            transport["serviceName"] = orEmpty(q, "serviceName", "servicename").ifEmpty { path }
            transport["multiMode"] = q["mode"] == "multi"
            transport["authority"] = q["authority"] ?: ""
        }
        if (net == "tcp") {
            transport["headerType"] = orEmpty(q, "headerType").ifEmpty { "none" }
            if (transport["headerType"] == "http") { transport["host"] = host; transport["path"] = path.ifEmpty { "/" } }
        }
        if (net == "kcp") { transport["headerType"] = orEmpty(q, "headerType").ifEmpty { "none" }; transport["seed"] = q["seed"] ?: "" }
        if (net == "quic") transport["headerType"] = orEmpty(q, "headerType").ifEmpty { "none" }

        var sec = orEmpty(q, "security").ifEmpty { defSecurity.ifEmpty { "none" } }.lowercase()
        if (sec == "xtls") sec = "tls"
        if (sec != "none" && sec != "tls" && sec != "reality") sec = "none"
        val tls = jobj("type" to sec)
        if (sec != "none") {
            tls["sni"] = orEmpty(q, "sni", "peer")
            tls["alpn"] = list(q["alpn"])
            tls["fingerprint"] = q["fp"] ?: ""
            tls["allowInsecure"] = isTrue(q["allowInsecure"]) || isTrue(q["insecure"]) || isTrue(q["allow_insecure"])
            if (!q["ech"].isNullOrEmpty()) tls["ech"] = q["ech"]
        }
        if (sec == "reality") {
            tls["publicKey"] = q["pbk"] ?: ""
            tls["shortId"] = q["sid"] ?: ""
            tls["spiderX"] = q["spx"] ?: ""
            if (!q["pqv"].isNullOrEmpty()) tls["pqv"] = q["pqv"]
            if (tls.s("fingerprint").isEmpty()) tls["fingerprint"] = "chrome"
        }
        p["transport"] = transport
        p["tls"] = tls
    }

    private fun base(protocol: String, u: Uri): JObj =
        jobj("id" to newId(), "protocol" to protocol, "name" to u.fragment.ifEmpty { "${u.host}:${u.port}" }, "address" to u.host, "port" to toPort(u.port))

    private fun parseVless(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        val p = base("vless", u)
        p["uuid"] = dec(u.userinfo)
        if (p.s("uuid").isEmpty()) throw IllegalArgumentException("missing uuid")
        p["encryption"] = orEmpty(u.query, "encryption").ifEmpty { "none" }
        p["flow"] = u.query["flow"] ?: ""
        stream(p, u.query, "none")
        return p
    }

    private fun parseTrojan(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        val p = base("trojan", u)
        p["password"] = dec(u.userinfo)
        if (p.s("password").isEmpty()) throw IllegalArgumentException("missing password")
        p["flow"] = u.query["flow"] ?: ""
        stream(p, u.query, "tls")
        return p
    }

    private fun jsString(v: Any?): String? = when (v) {
        null -> null
        is String -> v
        is Double -> if (v == Math.floor(v)) v.toLong().toString() else v.toString()
        else -> v.toString()
    }

    private fun parseVmess(link: String): JObj {
        val body = link.trim().substring("vmess://".length)
        var j: JObj? = null
        val head = body.split(Regex("[?#]"))[0]
        if (looksBase64(head)) {
            try {
                val t = b64decode(head)
                if (t.trim().startsWith("{")) j = Json.parse(t.trim()) as? JObj
            } catch (_: Exception) {
            }
        }
        if (j != null) {
            if (!truthy(j["add"]) || !truthy(j["id"])) throw IllegalArgumentException("invalid vmess json")
            val net = jsString(j["net"]) ?: ""
            val q = LinkedHashMap<String, String>()
            fun put(k: String, v: Any?) { val s = jsString(v); if (!s.isNullOrEmpty()) q[k] = s }
            put("type", j["net"]); put("host", j["host"]); put("path", j["path"]); put("headerType", j["type"])
            val tlsVal = jsString(j["tls"]) ?: ""
            q["security"] = if (truthy(j["tls"]) && tlsVal != "none") tlsVal else "none"
            put("sni", j["sni"]); put("alpn", j["alpn"]); put("fp", j["fp"])
            val insecure = listOf(j["allowInsecure"], j["skipCertVerify"], j["skip-cert-verify"]).firstOrNull { truthy(it) }
            if (insecure != null) q["allowInsecure"] = if (insecure == true) "1" else (jsString(insecure) ?: "")
            if (net == "grpc") { put("serviceName", j["path"]); put("authority", j["host"]) }
            put("mode", if (net == "grpc") j["type"] else j["mode"])
            if (net == "kcp") put("seed", j["path"])
            val add = (jsString(j["add"]) ?: "").trim()
            val p = jobj(
                "id" to newId(), "protocol" to "vmess",
                "name" to (jsString(j["ps"]) ?: "").trim().ifEmpty { "$add:${jsString(j["port"]) ?: ""}" },
                "address" to add, "port" to toPort(jsString(j["port"])),
                "uuid" to (jsString(j["id"]) ?: "").trim(), "alterId" to (parseIntJs(jsString(j["aid"])) ?: 0),
                "security" to (listOf(j["scy"], j["security"]).firstOrNull { truthy(it) }?.let { jsString(it) } ?: "auto")
            )
            stream(p, q, "none")
            val tls = p.o("tls")!!
            val jhost = jsString(j["host"]) ?: ""
            if (tls.s("type") != "none" && tls.s("sni").isEmpty() && jhost.isNotEmpty() && !Regex("^\\d+\\.\\d+\\.\\d+\\.\\d+$").matches(jhost)) tls["sni"] = jhost.split(',')[0]
            return p
        }
        // URI style vmess://uuid@host:port?...
        val u = splitUri(link)
        if (u.host.isEmpty() || u.userinfo.isEmpty()) throw IllegalArgumentException("invalid vmess link")
        val p = base("vmess", u)
        p["uuid"] = dec(u.userinfo)
        p["alterId"] = parseIntJs(orEmpty(u.query, "aid", "alterId")) ?: 0
        p["security"] = orEmpty(u.query, "encryption", "scy").ifEmpty { "auto" }
        stream(p, u.query, "none")
        return p
    }

    private val HOSTPORT = Regex("^\\[?([^\\]]+?)\\]?:(\\d+)$")

    private fun parseSs(link: String): JObj {
        var s = link.trim()
        var fragment = ""
        val hi = s.indexOf('#')
        if (hi >= 0) { fragment = dec(s.substring(hi + 1)).trim(); s = s.substring(0, hi) }
        var body = s.substring("ss://".length)
        var queryStr = ""
        val qi = body.indexOf('?')
        if (qi >= 0) { queryStr = body.substring(qi + 1); body = body.substring(0, qi) }
        body = body.replace(Regex("/+$"), "")
        val method: String
        val password: String
        val host: String
        val port: String
        val at = body.lastIndexOf('@')
        if (at < 0) {
            // legacy: base64(method:password@host:port)
            val d = b64decode(body)
            val a2 = d.lastIndexOf('@')
            if (a2 < 0) throw IllegalArgumentException("invalid ss link")
            val cred = d.substring(0, a2)
            val hp = d.substring(a2 + 1)
            val ci = cred.indexOf(':')
            if (ci < 0) throw IllegalArgumentException("invalid ss credentials")
            method = cred.substring(0, ci); password = cred.substring(ci + 1)
            val m = HOSTPORT.find(hp) ?: throw IllegalArgumentException("invalid ss host")
            host = m.groupValues[1]; port = m.groupValues[2]
        } else {
            var cred = body.substring(0, at)
            val hp = body.substring(at + 1)
            cred = if (cred.contains(':') || cred.contains("%3A") || cred.contains("%3a")) dec(cred) else b64decode(cred)
            val ci = cred.indexOf(':')
            if (ci < 0) throw IllegalArgumentException("invalid ss credentials")
            method = cred.substring(0, ci); password = cred.substring(ci + 1)
            val m = HOSTPORT.find(hp) ?: throw IllegalArgumentException("invalid ss host")
            host = m.groupValues[1]; port = m.groupValues[2]
        }
        val q = parseQuery(queryStr)
        val p = jobj(
            "id" to newId(), "protocol" to "shadowsocks", "name" to fragment.ifEmpty { "$host:$port" },
            "address" to host, "port" to toPort(port), "method" to method.lowercase(), "password" to password,
            "transport" to jobj("type" to "tcp", "headerType" to "none"), "tls" to jobj("type" to "none")
        )
        val plugin = q["plugin"]
        if (!plugin.isNullOrEmpty()) {
            // only the v2ray-plugin / xray-plugin websocket form can be mapped
            val parts = plugin.split(';')
            val name = parts[0]
            val opts = LinkedHashMap<String, String>()
            for (x in parts.drop(1)) { val i = x.indexOf('='); if (i < 0) opts[x] = "true" else opts[x.substring(0, i)] = x.substring(i + 1) }
            if (Regex("v2ray-plugin|xray-plugin").containsMatchIn(name)) {
                p["transport"] = jobj("type" to "ws", "host" to (opts["host"] ?: ""), "path" to (opts["path"] ?: "").ifEmpty { "/" })
                if (opts.containsKey("tls")) p["tls"] = jobj("type" to "tls", "sni" to (opts["host"] ?: ""), "alpn" to JArr(), "fingerprint" to "", "allowInsecure" to false)
            } else {
                p["plugin"] = name; p["pluginOpts"] = parts.drop(1).joinToString(";")
            }
        }
        val type = q["type"]
        if (!type.isNullOrEmpty() && type != "tcp") stream(p, q, "none")
        return p
    }

    private fun parseHysteria2(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        val q = u.query
        val obfs = q["obfs"] ?: ""
        return jobj(
            "id" to newId(), "protocol" to "hysteria2", "name" to u.fragment.ifEmpty { "${u.host}:${u.port}" },
            "address" to u.host, "port" to toPort(u.port, 443), "password" to dec(u.userinfo),
            "hy2" to jobj(
                "obfs" to (if (obfs.isNotEmpty() && obfs != "none") obfs else ""), "obfsPassword" to orEmpty(q, "obfs-password", "obfsParam"),
                "ports" to orEmpty(q, "mport").ifEmpty { if (Regex("[,-]").containsMatchIn(u.port)) u.port else "" },
                "upMbps" to (parseIntJs(orEmpty(q, "upmbps", "up")) ?: 0), "downMbps" to (parseIntJs(orEmpty(q, "downmbps", "down")) ?: 0)
            ),
            "transport" to jobj("type" to "udp"),
            "tls" to jobj("type" to "tls", "sni" to orEmpty(q, "sni", "peer"), "alpn" to list(q["alpn"]), "allowInsecure" to (isTrue(q["insecure"]) || isTrue(q["allowInsecure"])), "fingerprint" to "", "pinSHA256" to (q["pinSHA256"] ?: ""))
        )
    }

    private fun parseTuic(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        val q = u.query
        val ui = dec(u.userinfo)
        val ci = ui.indexOf(':')
        return jobj(
            "id" to newId(), "protocol" to "tuic", "name" to u.fragment.ifEmpty { "${u.host}:${u.port}" },
            "address" to u.host, "port" to toPort(u.port), "uuid" to (if (ci < 0) ui else ui.substring(0, ci)), "password" to (if (ci < 0) "" else ui.substring(ci + 1)),
            "tuic" to jobj("congestion" to orEmpty(q, "congestion_control", "congestion").ifEmpty { "bbr" }, "udpRelayMode" to orEmpty(q, "udp_relay_mode").ifEmpty { "native" }),
            "transport" to jobj("type" to "udp"),
            "tls" to jobj("type" to "tls", "sni" to (q["sni"] ?: ""), "alpn" to list(q["alpn"]), "allowInsecure" to (isTrue(q["allow_insecure"]) || isTrue(q["insecure"]) || isTrue(q["allowInsecure"])), "fingerprint" to "", "disableSni" to isTrue(q["disable_sni"]))
        )
    }

    private fun parseSocks(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        var user = ""
        var pass = ""
        if (u.userinfo.isNotEmpty()) {
            var ui = dec(u.userinfo)
            if (!ui.contains(':') && looksBase64(ui)) { try { ui = b64decode(ui) } catch (_: Exception) { } }
            val ci = ui.indexOf(':')
            user = if (ci < 0) ui else ui.substring(0, ci)
            pass = if (ci < 0) "" else ui.substring(ci + 1)
        }
        return jobj(
            "id" to newId(), "protocol" to "socks", "name" to u.fragment.ifEmpty { "${u.host}:${u.port}" },
            "address" to u.host, "port" to toPort(u.port), "username" to user, "password" to pass,
            "transport" to jobj("type" to "tcp", "headerType" to "none"), "tls" to jobj("type" to "none")
        )
    }

    private fun parseWireguard(link: String): JObj {
        val u = splitUri(link)
        if (u.host.isEmpty()) throw IllegalArgumentException("missing host")
        val q = u.query
        val reserved = list(q["reserved"]).mapNotNull { parseIntJs(it.toString()) }
        val addresses = JArr(list(orEmpty(q, "address", "ip").ifEmpty { "10.0.0.2/32" }).map { a -> val s = a.toString(); if (s.contains('/')) s else s + (if (s.contains(':')) "/128" else "/32") })
        val p = jobj(
            "id" to newId(), "protocol" to "wireguard", "name" to u.fragment.ifEmpty { "${u.host}:${u.port}" },
            "address" to u.host, "port" to toPort(u.port, 51820),
            "wg" to jobj(
                "privateKey" to dec(u.userinfo), "publicKey" to orEmpty(q, "publickey", "publicKey"), "presharedKey" to orEmpty(q, "presharedkey", "psk"),
                "addresses" to addresses, "mtu" to (parseIntJs(q["mtu"])?.takeIf { it != 0 } ?: 1420), "reserved" to (if (reserved.size == 3) JArr(reserved) else JArr())
            ),
            "transport" to jobj("type" to "udp"), "tls" to jobj("type" to "none")
        )
        // random packets before the handshake, so it is not recognised as WireGuard (used for WARP)
        if (isTrue(q["noise"])) p.o("wg")!!["noise"] = true
        return p
    }

    fun parseCustomJson(text: String, name: String? = null): JObj {
        val j = Json.parse(text) as? JObj ?: throw IllegalArgumentException("invalid json")
        val outbounds: JArr = j.a("outbounds") ?: (if (truthy(j["protocol"]) || truthy(j["type"])) jarr(j) else null) ?: throw IllegalArgumentException("json has no outbounds")
        if (outbounds.isEmpty()) throw IllegalArgumentException("json has no outbounds")
        val first = outbounds[0] as? JObj ?: throw IllegalArgumentException("invalid outbound")
        val isXray = first.containsKey("protocol")
        var address = ""
        var port = 0
        try {
            if (isXray) {
                val st = first.o("settings") ?: JObj()
                val srv = (st.a("vnext")?.firstOrNull() as? JObj) ?: (st.a("servers")?.firstOrNull() as? JObj) ?: st
                address = srv.s("address"); port = srv.i("port")
            } else {
                address = first.s("server"); port = first.i("server_port")
            }
        } catch (_: Exception) {
        }
        val p = jobj(
            "id" to newId(), "protocol" to "custom",
            "name" to (name?.takeIf { it.isNotEmpty() } ?: listOf(j["remarks"], j["tag"], first["tag"]).firstOrNull { truthy(it) }?.toString() ?: "Custom config"),
            "address" to address, "port" to port, "customCore" to (if (isXray) "xray" else "singbox")
        )
        val custom = jobj("outbounds" to outbounds)
        j.a("endpoints")?.let { custom["endpoints"] = it }
        p["custom"] = custom
        (if (isXray) first["protocol"] else first["type"])?.let { p["proto2"] = it }
        p["transport"] = jobj("type" to "tcp")
        p["tls"] = jobj("type" to "none")
        return p
    }

    /** Xray configs are often shared as JSON with comments or trailing commas. */
    fun stripJsonComments(src: String): String {
        val out = StringBuilder()
        var inStr = false
        var i = 0
        while (i < src.length) {
            val c = src[i]
            val n = if (i + 1 < src.length) src[i + 1] else '\u0000'
            if (inStr) {
                out.append(c)
                if (c == '\\') { if (i + 1 < src.length) out.append(n); i += 2; continue }
                if (c == '"') inStr = false
                i++; continue
            }
            if (c == '"') { inStr = true; out.append(c); i++; continue }
            if (c == '/' && n == '/') { while (i < src.length && src[i] != '\n') i++; continue }
            if (c == '/' && n == '*') { i += 2; while (i < src.length && !(src[i] == '*' && i + 1 < src.length && src[i + 1] == '/')) i++; i += 2; continue }
            out.append(c); i++
        }
        return out.toString().replace(Regex(",(\\s*[}\\]])"), "$1")
    }

    fun parseLink(input: String?): JObj {
        val link = INVISIBLE.replace(input ?: "", "").trim()
        val m = LINK_RE.find(link) ?: throw IllegalArgumentException("unsupported link")
        val p = when (m.groupValues[1].lowercase()) {
            "vless" -> parseVless(link)
            "vmess" -> parseVmess(link)
            "trojan" -> parseTrojan(link)
            "ss" -> parseSs(link)
            "hysteria2", "hy2" -> parseHysteria2(link)
            "tuic" -> parseTuic(link)
            "socks", "socks5" -> parseSocks(link)
            else -> parseWireguard(link)
        }
        p["name"] = p.s("name").replace(Regex("[\\r\\n\\t]+"), " ").trim().take(120).ifEmpty { "${p.s("address")}:${p.s("port")}" }
        if (p.s("address").isEmpty()) throw IllegalArgumentException("missing host")
        p["raw"] = link
        return p
    }

    fun isSubscriptionUrl(s: String?): Boolean = Regex("^https?://\\S+$", RegexOption.IGNORE_CASE).matches((s ?: "").trim())

    /** Accepts many links (any text around them), base64 of the same, a JSON config or an array of configs. */
    fun parseMany(text: String?): ParseResult {
        val profiles = ArrayList<JObj>()
        val errors = ArrayList<ParseError>()
        var t = INVISIBLE.replace(text ?: "", "").trim()
        if (t.isEmpty()) return ParseResult(profiles, errors)
        if (!LINK_RE.containsMatchIn(t) && !t.startsWith("{") && !t.startsWith("[") && looksBase64(t)) {
            try {
                val d = b64decode(t)
                if (d.contains("://") || d.trim().startsWith("{")) t = d.trim()
            } catch (_: Exception) {
            }
        }
        if (t.startsWith("//") || t.startsWith("/*")) {
            val c = stripJsonComments(t).trim()
            if (c.startsWith("{") || c.startsWith("[")) t = c
        }
        if (t.startsWith("{") || t.startsWith("[")) {
            try {
                val j = try { Json.parse(t) } catch (e: Exception) { Json.parse(stripJsonComments(t)) }
                ((j as? Map<*, *>)?.get("proxies") as? List<*>)?.let { return Clash.toProfiles(it) }
                val arr: List<Any?> = if (j is List<*>) j else listOf(j)
                for (item in arr) {
                    try {
                        val raw = Json.str(item)
                        val p = parseCustomJson(raw)
                        p["raw"] = raw
                        profiles.add(p)
                    } catch (e: Exception) {
                        errors.add(ParseError("(json)", e.message ?: "invalid"))
                    }
                }
            } catch (e: Exception) {
                errors.add(ParseError("(json)", "invalid JSON: " + (e.message ?: "")))
            }
            return ParseResult(profiles, errors)
        }
        // a Clash / mihomo YAML config: take the servers from its "proxies" list
        if (Regex("^proxies[ \\t]*:", RegexOption.MULTILINE).containsMatchIn(t)) {
            return try { Clash.parse(t) } catch (e: Exception) { errors.add(ParseError("(clash)", e.message ?: "invalid")); ParseResult(profiles, errors) }
        }
        // links may be embedded in other text; each one runs up to the next link or the end of its line
        for (rawLine in t.split(Regex("[\\r\\n]+"))) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            val starts = START.findAll(line).map { it.groups[1]!!.range.first }.toList()
            if (starts.isEmpty()) {
                val other = Regex("^([a-z][a-z0-9+.-]*)://", RegexOption.IGNORE_CASE).find(line)
                if (other != null && !Regex("^https?$", RegexOption.IGNORE_CASE).matches(other.groupValues[1])) errors.add(ParseError(line.take(60), "unsupported protocol: " + other.groupValues[1]))
                continue
            }
            for (i in starts.indices) {
                var tok = line.substring(starts[i], if (i + 1 < starts.size) starts[i + 1] else line.length).trim().replace(Regex("[\"'<>)\\],;]+$"), "")
                // a name after "#" may contain spaces; anything before it may not
                val hash = tok.indexOf('#')
                val sp = tok.indexOfFirst { it.isWhitespace() }
                if (sp >= 0 && (hash < 0 || sp < hash)) tok = tok.substring(0, sp)
                try {
                    profiles.add(parseLink(tok))
                } catch (e: Exception) {
                    errors.add(ParseError(tok.take(60), e.message ?: "invalid"))
                }
            }
        }
        return ParseResult(profiles, errors)
    }

    /** Replaces the display name inside a share link. */
    fun renameRaw(profile: JObj, name: String): String {
        val raw = profile.s("raw")
        if (raw.isEmpty() || profile.s("protocol") == "custom") return raw
        if (raw.startsWith("vmess://", ignoreCase = true)) {
            val body = raw.substring(8).split(Regex("[?#]"))[0]
            try {
                val t = b64decode(body)
                if (t.trim().startsWith("{")) {
                    val j = Json.parseObj(t.trim())
                    j["ps"] = name
                    return "vmess://" + B64.encode(Json.str(j))
                }
            } catch (_: Exception) {
            }
        }
        val hi = raw.indexOf('#')
        return (if (hi >= 0) raw.substring(0, hi) else raw) + "#" + encodeURIComponent(name)
    }

    fun describe(p: JObj): String {
        val proto = p.s("protocol")
        val label = mapOf("vless" to "VLESS", "vmess" to "VMess", "trojan" to "Trojan", "shadowsocks" to "Shadowsocks", "hysteria2" to "Hysteria2", "tuic" to "TUIC", "socks" to "SOCKS", "wireguard" to "WireGuard", "custom" to "Custom")[proto] ?: proto
        val parts = arrayListOf(label)
        if (proto == "custom") {
            if (truthy(p["proto2"])) parts.add(p.s("proto2"))
            parts.add(if (p.s("customCore") == "xray") "Xray JSON" else "sing-box JSON")
            return parts.joinToString(" · ")
        }
        mapOf("ws" to "WS", "grpc" to "gRPC", "h2" to "H2", "httpupgrade" to "HTTPUpgrade", "xhttp" to "XHTTP", "kcp" to "mKCP", "quic" to "QUIC")[p.o("transport")?.s("type")]?.let { parts.add(it) }
        val sec = p.o("tls")?.s("type")
        if (sec == "reality") parts.add("Reality")
        else if (sec == "tls" && proto != "hysteria2" && proto != "tuic") parts.add("TLS")
        return parts.joinToString(" · ")
    }
}
