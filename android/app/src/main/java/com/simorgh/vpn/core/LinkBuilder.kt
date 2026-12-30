package com.simorgh.vpn.core

/**
 * The reverse of [LinkParser]: turns a normalized profile back into a share link, and maps a profile
 * to/from the flat "field -> text" form the config editor shows (port of src/main/linkbuild.js).
 * An edited profile is rebuilt as a link and parsed again, so what is stored is always exactly what
 * the parser would produce from that link.
 */
object LinkBuilder {
    private fun enc(s: String) = LinkParser.encodeURIComponent(s)
    private fun hostPort(p: JObj): String = (if (p.s("address").contains(':')) "[${p.s("address")}]" else p.s("address")) + ":" + p.i("port")
    private fun frag(p: JObj): String = if (p.s("name").isNotEmpty()) "#" + enc(p.s("name")) else ""
    private fun query(pairs: List<Pair<String, String>>): String {
        val out = pairs.filter { it.second.isNotEmpty() }.map { it.first + "=" + enc(it.second) }
        return if (out.isEmpty()) "" else "?" + out.joinToString("&")
    }
    private fun flag(b: Boolean) = if (b) "1" else ""
    private fun num(n: Int) = if (n != 0) n.toString() else ""
    private fun list(o: JObj, key: String) = o.strings(key).joinToString(",")

    /** Query parameters describing transport and TLS (the inverse of the parser's stream()). */
    private fun streamPairs(p: JObj): List<Pair<String, String>> {
        val t = p.o("transport") ?: jobj("type" to "tcp")
        val tls = p.o("tls") ?: jobj("type" to "none")
        val type = t.s("type").ifEmpty { "tcp" }
        val q = arrayListOf("type" to (if (type == "h2") "http" else type))
        if (type == "ws" || type == "httpupgrade" || type == "h2" || type == "xhttp" || (type == "tcp" && t.s("headerType") == "http")) { q.add("host" to t.s("host")); q.add("path" to t.s("path").ifEmpty { "/" }) }
        if (type == "xhttp") { q.add("mode" to t.s("mode").ifEmpty { "auto" }); if (t["extra"] is Map<*, *>) q.add("extra" to Json.str(t["extra"])) }
        if (type == "grpc") { q.add("serviceName" to t.s("serviceName")); q.add("mode" to (if (t.b("multiMode")) "multi" else "")); q.add("authority" to t.s("authority")) }
        if ((type == "tcp" || type == "kcp" || type == "quic") && t.s("headerType").isNotEmpty() && t.s("headerType") != "none") q.add("headerType" to t.s("headerType"))
        if (type == "kcp") q.add("seed" to t.s("seed"))
        val sec = tls.s("type").ifEmpty { "none" }
        q.add("security" to sec)
        if (sec != "none") { q.add("sni" to tls.s("sni")); q.add("alpn" to list(tls, "alpn")); q.add("fp" to tls.s("fingerprint")); q.add("allowInsecure" to flag(tls.b("allowInsecure"))); q.add("ech" to tls.s("ech")) }
        if (sec == "reality") { q.add("pbk" to tls.s("publicKey")); q.add("sid" to tls.s("shortId")); q.add("spx" to tls.s("spiderX")); q.add("pqv" to tls.s("pqv")) }
        return q
    }

    private fun vmess(p: JObj): String {
        val t = p.o("transport") ?: jobj("type" to "tcp")
        val tls = p.o("tls") ?: jobj("type" to "none")
        val type = t.s("type").ifEmpty { "tcp" }
        // the classic base64-JSON form cannot carry Reality keys or XHTTP "extra"; use the URI form for those
        if (tls.s("type") == "reality" || (type == "xhttp" && truthy(t["extra"]))) {
            return "vmess://${enc(p.s("uuid"))}@${hostPort(p)}" + query(listOf("encryption" to p.s("security").ifEmpty { "auto" }, "aid" to num(p.i("alterId"))) + streamPairs(p)) + frag(p)
        }
        val j = jobj("v" to "2", "ps" to p.s("name"), "add" to p.s("address"), "port" to p.i("port").toString(), "id" to p.s("uuid"), "aid" to p.i("alterId").toString(), "scy" to p.s("security").ifEmpty { "auto" }, "net" to type, "type" to "none", "host" to "", "path" to "", "tls" to (if (tls.s("type") == "tls") "tls" else ""))
        when (type) {
            "grpc" -> { j["path"] = t.s("serviceName"); j["host"] = t.s("authority"); j["type"] = if (t.b("multiMode")) "multi" else "gun" }
            "kcp" -> { j["path"] = t.s("seed"); j["type"] = t.s("headerType").ifEmpty { "none" } }
            else -> {
                j["host"] = t.s("host"); j["path"] = t.s("path")
                if (type == "tcp" || type == "quic") j["type"] = t.s("headerType").ifEmpty { "none" }
                if (type == "xhttp") j["mode"] = t.s("mode").ifEmpty { "auto" }
            }
        }
        if (tls.s("type") == "tls") { j["sni"] = tls.s("sni"); j["alpn"] = list(tls, "alpn"); j["fp"] = tls.s("fingerprint"); if (tls.b("allowInsecure")) j["allowInsecure"] = "1" }
        return "vmess://" + B64.encode(Json.str(j))
    }

    private fun shadowsocks(p: JObj): String {
        val t = p.o("transport") ?: jobj("type" to "tcp")
        val tls = p.o("tls") ?: jobj("type" to "none")
        val type = t.s("type").ifEmpty { "tcp" }
        val base = "ss://${B64.encode(p.s("method") + ":" + p.s("password")).trimEnd('=')}@${hostPort(p)}"
        if (p.s("plugin").isNotEmpty()) return base + query(listOf("plugin" to (p.s("plugin") + (if (p.s("pluginOpts").isNotEmpty()) ";" + p.s("pluginOpts") else "")))) + frag(p)
        if (type == "tcp") return base + frag(p)
        // websocket: the widely understood v2ray-plugin form, when it can express this config
        val sec = tls.s("type").ifEmpty { "none" }
        val simpleTls = sec == "none" || (sec == "tls" && tls.s("sni") == t.s("host") && tls.strings("alpn").isEmpty() && tls.s("fingerprint").isEmpty() && !tls.b("allowInsecure"))
        if (type == "ws" && simpleTls && !Regex("[;=]").containsMatchIn(t.s("host") + t.s("path"))) {
            return base + query(listOf("plugin" to ("v2ray-plugin" + (if (sec == "tls") ";tls" else "") + ";host=" + t.s("host") + ";path=" + t.s("path").ifEmpty { "/" }))) + frag(p)
        }
        return base + query(streamPairs(p)) + frag(p)
    }

    fun build(p: JObj): String = when (p.s("protocol")) {
        "vless" -> "vless://${enc(p.s("uuid"))}@${hostPort(p)}" + query(listOf("encryption" to p.s("encryption").ifEmpty { "none" }, "flow" to p.s("flow")) + streamPairs(p)) + frag(p)
        "trojan" -> "trojan://${enc(p.s("password"))}@${hostPort(p)}" + query(listOf("flow" to p.s("flow")) + streamPairs(p)) + frag(p)
        "vmess" -> vmess(p)
        "shadowsocks" -> shadowsocks(p)
        "hysteria2" -> {
            val h = p.o("hy2") ?: JObj()
            val tls = p.o("tls") ?: JObj()
            "hysteria2://${enc(p.s("password"))}@${hostPort(p)}" + query(listOf("sni" to tls.s("sni"), "alpn" to list(tls, "alpn"), "insecure" to flag(tls.b("allowInsecure")), "pinSHA256" to tls.s("pinSHA256"), "obfs" to h.s("obfs"), "obfs-password" to (if (h.s("obfs").isNotEmpty()) h.s("obfsPassword") else ""), "mport" to h.s("ports"), "upmbps" to num(h.i("upMbps")), "downmbps" to num(h.i("downMbps")))) + frag(p)
        }
        "tuic" -> {
            val u = p.o("tuic") ?: JObj()
            val tls = p.o("tls") ?: JObj()
            "tuic://${enc(p.s("uuid"))}:${enc(p.s("password"))}@${hostPort(p)}" + query(listOf("congestion_control" to u.s("congestion").ifEmpty { "bbr" }, "udp_relay_mode" to u.s("udpRelayMode").ifEmpty { "native" }, "sni" to tls.s("sni"), "alpn" to list(tls, "alpn"), "allow_insecure" to flag(tls.b("allowInsecure")), "disable_sni" to flag(tls.b("disableSni")))) + frag(p)
        }
        "socks" -> "socks://" + (if (p.s("username").isNotEmpty()) enc(p.s("username")) + ":" + enc(p.s("password")) + "@" else "") + hostPort(p) + frag(p)
        "wireguard" -> {
            val w = p.o("wg") ?: JObj()
            "wireguard://${enc(w.s("privateKey"))}@${hostPort(p)}" + query(listOf("publickey" to w.s("publicKey"), "presharedkey" to w.s("presharedKey"), "address" to list(w, "addresses"), "mtu" to num(w.i("mtu")), "noise" to flag(w.b("noise")), "reserved" to (if ((w.a("reserved")?.size ?: 0) == 3) list(w, "reserved") else ""))) + frag(p)
        }
        else -> throw IllegalArgumentException("this kind of config cannot be edited field by field")
    }

    // ---- the editor's flat form: "tls.sni" -> text
    private val INT = setOf("port", "alterId", "hy2.upMbps", "hy2.downMbps", "wg.mtu")
    private val BOOL = setOf("wg.noise", "transport.multiMode", "tls.allowInsecure", "tls.disableSni")
    private val LIST = setOf("tls.alpn", "wg.addresses", "wg.reserved")
    val KEYS = listOf(
        "name", "address", "port", "uuid", "encryption", "flow", "password", "alterId", "security", "method", "username",
        "hy2.obfs", "hy2.obfsPassword", "hy2.ports", "hy2.upMbps", "hy2.downMbps", "tuic.congestion", "tuic.udpRelayMode",
        "wg.privateKey", "wg.publicKey", "wg.presharedKey", "wg.addresses", "wg.mtu", "wg.reserved", "wg.noise",
        "transport.type", "transport.host", "transport.path", "transport.mode", "transport.extra", "transport.serviceName", "transport.authority", "transport.multiMode", "transport.headerType", "transport.seed",
        "tls.type", "tls.sni", "tls.alpn", "tls.fingerprint", "tls.allowInsecure", "tls.publicKey", "tls.shortId", "tls.spiderX", "tls.disableSni", "tls.pinSHA256"
    )

    fun toFlat(p: JObj): LinkedHashMap<String, String> {
        val out = LinkedHashMap<String, String>()
        out["protocol"] = p.s("protocol")
        for (key in KEYS) {
            val parts = key.split('.')
            val holder: JObj? = if (parts.size == 2) p.o(parts[0]) else p
            val name = parts.last()
            out[key] = when (val v = holder?.get(name)) {
                null, false -> ""
                true -> "1"
                is List<*> -> v.joinToString(",") { x -> if (x is Double && x == Math.floor(x)) x.toLong().toString() else x.toString() }
                is Map<*, *> -> Json.str(v)
                else -> holder!!.s(name)
            }
        }
        return out
    }

    /** Applies edited fields to a profile and returns the freshly parsed result (throws on invalid input). */
    fun apply(orig: JObj, flat: Map<String, String>): JObj {
        @Suppress("UNCHECKED_CAST") val p = deepCopy(orig) as JObj
        for (key in KEYS) {
            if (!flat.containsKey(key)) continue
            val text = (flat[key] ?: "").trim()
            var remove = false
            val v: Any? = when {
                key in INT -> parseIntJs(text) ?: 0
                key in BOOL -> text == "1" || text == "true"
                key in LIST -> {
                    val items = text.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }
                    if (key == "wg.reserved") JArr(items.mapNotNull { parseIntJs(it) }) else JArr(items)
                }
                key == "transport.extra" -> if (text.isEmpty()) { remove = true; null } else try { Json.parse(text) } catch (e: Exception) { throw IllegalArgumentException("extra is not valid JSON") }
                else -> text
            }
            val parts = key.split('.')
            if (parts.size == 2) {
                val holder = p.o(parts[0]) ?: JObj().also { p[parts[0]] = it }
                if (remove) holder.remove(parts[1]) else holder[parts[1]] = v
            } else p[key] = v
        }
        if (p.i("port") !in 1..65535) throw IllegalArgumentException("invalid port")
        val np = LinkParser.parseLink(build(p))
        np["id"] = orig.s("id")
        return np
    }
}
