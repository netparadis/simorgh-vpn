package com.simorgh.vpn.core

/** Builds an Xray-core (26.x) JSON config from a normalized profile (port of src/main/gen-xray.js). */
object XrayConfig {
    private val PROTOCOLS = listOf("vless", "vmess", "trojan", "shadowsocks", "socks", "wireguard")
    private val TRANSPORTS = listOf("tcp", "ws", "grpc", "httpupgrade", "xhttp", "kcp", "udp")
    private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    class Options(val mixedPort: Int, val relayPort: Int = 0, val listen: String = "127.0.0.1", val dnsHijack: Boolean = false, val front: JObj? = null, val relayPort2: Int = 0,
        /** a second door for other devices on the network: { port, user?, pass? } */ val share: JObj? = null)
    class BatchItem(val profile: JObj, val port: Int, val relayPort: Int, val front: JObj? = null, val relayPort2: Int = 0)

    private fun ttype(p: JObj): String = p.o("transport")?.s("type")?.ifEmpty { "tcp" } ?: "tcp"

    fun supports(p: JObj): Boolean {
        if (p.s("protocol") == "custom") return p.s("customCore") == "xray"
        if (p.s("protocol") !in PROTOCOLS) return false
        if (truthy(p["plugin"])) return false
        val tt = ttype(p)
        val tls = p.o("tls")
        // Xray 26 removed allowInsecure; such TLS profiles only work on sing-box (unless the transport is Xray-only)
        if (tls != null && tls.s("type") == "tls" && tls.b("allowInsecure") && tt != "xhttp" && tt != "kcp") return false
        return tt in TRANSPORTS
    }

    private fun firstOf(v: String): String = v.split(',')[0]

    private fun streamSettings(p: JObj, s: JObj): JObj {
        val t = p.o("transport") ?: jobj("type" to "tcp")
        val tls = p.o("tls") ?: jobj("type" to "none")
        val type = t.s("type")
        val ss = jobj("network" to (if (type == "tcp") "raw" else type))
        val fp = s.s("fingerprint").ifEmpty { tls.s("fingerprint") }
        val host = t.s("host")
        val alpn = tls.a("alpn")
        when (tls.s("type")) {
            "tls" -> {
                ss["security"] = "tls"
                ss["tlsSettings"] = clean(jobj(
                    "serverName" to tls.s("sni").ifEmpty { if (host.isNotEmpty()) firstOf(host) else "" },
                    "alpn" to (if (alpn != null && alpn.isNotEmpty()) alpn else null),
                    "fingerprint" to fp.ifEmpty { if (type == "tcp") "" else "chrome" },
                    "echConfigList" to tls.s("ech")
                ))
            }
            "reality" -> {
                ss["security"] = "reality"
                val rs = clean(jobj(
                    "serverName" to tls.s("sni"), "fingerprint" to fp.ifEmpty { "chrome" }, "publicKey" to tls.s("publicKey"),
                    "spiderX" to tls.s("spiderX"), "mldsa65Verify" to tls.s("pqv")
                ))
                rs["shortId"] = tls.s("shortId")
                ss["realitySettings"] = rs
            }
            else -> ss["security"] = "none"
        }
        when (type) {
            "ws" -> ss["wsSettings"] = clean(jobj("path" to t.s("path").ifEmpty { "/" }, "host" to host))
            "httpupgrade" -> ss["httpupgradeSettings"] = clean(jobj("path" to t.s("path").ifEmpty { "/" }, "host" to host))
            "xhttp" -> ss["xhttpSettings"] = clean(jobj("path" to t.s("path").ifEmpty { "/" }, "host" to host, "mode" to t.s("mode").ifEmpty { "auto" }, "extra" to (if (truthy(t["extra"])) t["extra"] else null)))
            "grpc" -> ss["grpcSettings"] = clean(jobj("serviceName" to t.s("serviceName"), "multiMode" to t.b("multiMode"), "authority" to t.s("authority")))
            "kcp" -> {
                val ht = t.s("headerType")
                ss["kcpSettings"] = clean(jobj("seed" to t.s("seed"), "header" to (if (ht.isNotEmpty() && ht != "none") jobj("type" to ht) else null)))
            }
            "tcp" -> if (t.s("headerType") == "http") {
                val headers = clean(jobj(
                    "Host" to (if (host.isNotEmpty()) JArr(host.split(',')) else null),
                    "User-Agent" to jarr(UA), "Connection" to jarr("keep-alive")
                ))
                ss["rawSettings"] = jobj("header" to jobj("type" to "http", "request" to jobj("version" to "1.1", "method" to "GET", "path" to JArr(t.s("path").ifEmpty { "/" }.split(',')), "headers" to headers)))
            }
        }
        if (s.b("fragment") && tls.s("type") != "none" && type in listOf("tcp", "ws", "grpc", "httpupgrade", "xhttp")) {
            ss["finalmask"] = jobj("tcp" to jarr(jobj("type" to "fragment", "settings" to jobj("packets" to "tlshello", "length" to s.s("fragmentLength").ifEmpty { "100-200" }, "delay" to s.s("fragmentDelay").ifEmpty { "10-20" }))))
        }
        return ss
    }

    fun buildOutbound(p: JObj, s: JObj, tag: String): JObj {
        val proto = p.s("protocol")
        val o = jobj("tag" to tag, "protocol" to proto)
        val t = ttype(p)
        val address = p.s("address")
        val port = p.i("port")
        val mux: JObj? = if (s.b("mux") && !truthy(p["flow"]) && t != "xhttp") jobj("maxInnerConns" to (s.i("muxConcurrency").takeIf { it != 0 } ?: 8), "xudpMaxInnerConns" to 16, "xudpProxyUDP443" to "reject") else null
        when (proto) {
            "vless" -> o["settings"] = clean(jobj("address" to address, "port" to port, "id" to p.s("uuid"), "encryption" to p.s("encryption").ifEmpty { "none" }, "flow" to p.s("flow"), "multiplex" to mux))
            "vmess" -> o["settings"] = clean(jobj("address" to address, "port" to port, "id" to p.s("uuid"), "security" to p.s("security").ifEmpty { "auto" }, "multiplex" to mux))
            "trojan" -> o["settings"] = jobj("address" to address, "port" to port, "password" to p.s("password"))
            "shadowsocks" -> o["settings"] = jobj("address" to address, "port" to port, "method" to p.s("method"), "password" to p.s("password"))
            "socks" -> {
                val st = clean(jobj("address" to address, "port" to port, "user" to p.s("username")))
                if (p.s("username").isNotEmpty() && p.s("password").isNotEmpty()) st["pass"] = p.s("password")
                o["settings"] = st
            }
            "wireguard" -> {
                val wg = p.o("wg") ?: JObj()
                val reserved = wg.a("reserved")
                o["settings"] = clean(jobj(
                    "secretKey" to wg.s("privateKey"), "address" to wg.a("addresses"), "mtu" to (wg.i("mtu").takeIf { it != 0 } ?: 1420), "noKernelTun" to true,
                    "reserved" to (if (reserved != null && reserved.size == 3) reserved else null),
                    "peers" to jarr(clean(jobj("publicKey" to wg.s("publicKey"), "preSharedKey" to wg.s("presharedKey"), "endpoint" to ((if (address.contains(':')) "[$address]" else address) + ":" + port))))
                ))
                if (wg.b("noise")) o["streamSettings"] = jobj("finalmask" to jobj("udp" to jarr(jobj("type" to "noise", "settings" to jobj("reset" to "60-120", "noise" to jarr(jobj("rand" to "40-90", "delay" to "5-15"), jobj("rand" to "20-60", "delay" to "5-15")))))))
                return o
            }
            else -> throw IllegalArgumentException("Xray does not support protocol: $proto")
        }
        o["streamSettings"] = streamSettings(p, s)
        return o
    }

    /** Xray 26.x removed the nested "vnext"/"servers" outbound format; upgrade old JSON configs on the fly. */
    fun migrateLegacy(ob: JObj): JObj {
        val proto = ob.s("protocol")
        val st = ob.o("settings")
        if (st != null) {
            val vnext = st.a("vnext")?.firstOrNull() as? JObj
            val servers = st.a("servers")?.firstOrNull() as? JObj
            if (vnext != null) {
                val u = (vnext.a("users")?.firstOrNull() as? JObj) ?: JObj()
                val flat = JObj()
                vnext["address"]?.let { flat["address"] = it }
                vnext["port"]?.let { flat["port"] = it }
                u["id"]?.let { flat["id"] = it }
                if (proto == "vless") {
                    flat["encryption"] = u.s("encryption").ifEmpty { "none" }
                    if (truthy(u["flow"])) flat["flow"] = u["flow"]
                } else flat["security"] = u.s("security").ifEmpty { "auto" }
                ob["settings"] = flat
            } else if (servers != null && proto in listOf("trojan", "shadowsocks", "socks", "http")) {
                val u = (servers.a("users")?.firstOrNull() as? JObj) ?: JObj()
                val flat = JObj()
                servers["address"]?.let { flat["address"] = it }
                servers["port"]?.let { flat["port"] = it }
                if (servers.containsKey("password") && servers["password"] != null) flat["password"] = servers["password"]
                if (truthy(servers["method"])) flat["method"] = servers["method"]
                if (truthy(u["user"])) { flat["user"] = u["user"]; flat["pass"] = if (truthy(u["pass"])) u["pass"] else "" }
                ob["settings"] = flat
            }
        }
        val mux = ob.o("mux")
        if (ob.containsKey("mux") && truthy(ob["mux"])) {
            val cur = ob.o("settings")
            if (mux != null && mux.b("enabled") && cur != null && (proto == "vless" || proto == "vmess") && !truthy(cur["flow"])) {
                cur["multiplex"] = jobj("maxInnerConns" to (if (mux.d("concurrency") > 0) mux["concurrency"] else 8))
            }
            ob.remove("mux")
        }
        if (ob.s("protocol") == "blackhole") { ob["protocol"] = "freedom"; ob["settings"] = jobj("firewall" to jarr(jobj("action" to "block"))) }
        if (ob.s("protocol") == "freedom") ob.o("settings")?.let { it.remove("domainStrategy"); it.remove("fragment") }
        val ss = ob.o("streamSettings")
        if (ss != null) {
            ss.o("tlsSettings")?.remove("allowInsecure")
            if (ss.s("network") == "tcp") ss["network"] = "raw"
            if (truthy(ss["tcpSettings"]) && !truthy(ss["rawSettings"])) { ss["rawSettings"] = ss["tcpSettings"]; ss.remove("tcpSettings") }
            if (ss.s("network") == "splithttp") ss["network"] = "xhttp"
            if (truthy(ss["splithttpSettings"]) && !truthy(ss["xhttpSettings"])) { ss["xhttpSettings"] = ss["splithttpSettings"]; ss.remove("splithttpSettings") }
        }
        return ob
    }

    fun isPrivateHost(host: String?): Boolean {
        val h = (host ?: "").lowercase()
        if (Regex("^(localhost|.*\\.local|.*\\.lan|.*\\.localhost)$").matches(h)) return true
        if (Regex("^(127\\.|10\\.|192\\.168\\.|169\\.254\\.)").containsMatchIn(h)) return true
        val m = Regex("^172\\.(\\d+)\\.").find(h)
        if (m != null) { val n = m.groupValues[1].toIntOrNull() ?: 0; if (n in 16..31) return true }
        return h == "::1" || (Regex("^f[cd]").containsMatchIn(h) && h.contains(':'))
    }

    /**
     * Xray 26 refuses plaintext VLESS to public servers. Such (legacy, unencrypted) configs are
     * still common, so they are dialed through a loopback relay inside the same process.
     */
    fun needsRelay(p: JObj): Boolean {
        if (p.s("protocol") != "vless") return false
        val tls = p.o("tls")
        if (tls != null && tls.s("type") != "none") return false
        val enc = p.s("encryption")
        if (enc.isNotEmpty() && enc != "none") return false
        return forceRelay || !isPrivateHost(p.s("address"))
    }

    /** Test hook: also relay configs that point at a private address. */
    @Volatile var forceRelay = false

    /** The outbound(s) of a server; with [front], it is dialled through that other server (a two-hop chain). */
    private fun serverOutbounds(p: JObj, s: JObj, tag: String, front: JObj?, frontTag: String): List<JObj> {
        if (front == null) return listOf(buildOutbound(p, s, tag))
        val main = buildOutbound(CoreSelect.inner(p), JObj(s).also { it["fragment"] = false }, tag)
        val ss = main.o("streamSettings") ?: JObj().also { main["streamSettings"] = it }
        ss["sockopt"] = jobj("dialerProxy" to frontTag)
        return listOf(main, buildOutbound(front, s, frontTag))
    }

    /** Relays for whichever of the two needs one. The relay of the second server leaves through the first. */
    private fun relays(cfg: JObj, obs: List<JObj>, p: JObj, front: JObj?, relayPort: Int, relayPort2: Int) {
        if (needsRelay(p) && relayPort != 0) { applyRelay(cfg, obs[0], p, relayPort, if (front != null) obs[1].s("tag") else null); if (front != null) obs[0].o("streamSettings")?.remove("sockopt") }
        if (front != null && needsRelay(front) && relayPort2 != 0) applyRelay(cfg, obs[1], front, relayPort2, null)
    }

    private fun applyRelay(cfg: JObj, ob: JObj, p: JObj, relayPort: Int, via: String?) {
        val t = ttype(p)
        val tag = "relay$relayPort"
        cfg.a("inbounds")!!.add(jobj("tag" to "$tag-in", "listen" to "127.0.0.1", "port" to relayPort, "protocol" to "dokodemo-door", "settings" to jobj("address" to p.s("address"), "port" to p.i("port"), "network" to (if (t == "kcp") "udp" else "tcp"))))
        if (via == null) cfg.a("outbounds")!!.add(jobj("tag" to "$tag-out", "protocol" to "freedom"))
        cfg.o("routing")!!.a("rules")!!.add(0, jobj("type" to "field", "inboundTag" to jarr("$tag-in"), "outboundTag" to (via ?: "$tag-out")))
        val st = ob.o("settings")!!
        st["address"] = "127.0.0.1"; st["port"] = relayPort
        val ss = ob.o("streamSettings") ?: return
        for (k in listOf("wsSettings", "httpupgradeSettings", "xhttpSettings")) ss.o(k)?.let { if (!truthy(it["host"])) it["host"] = p.s("address") }
    }

    private fun block(): JObj = jobj("tag" to "block", "protocol" to "freedom", "settings" to jobj("firewall" to jarr(jobj("action" to "block"))))

    private fun fixDialer(x: Any?, orig: String) {
        if (x is MutableMap<*, *>) {
            @Suppress("UNCHECKED_CAST") val m = x as MutableMap<String, Any?>
            for (k in m.keys.toList()) { if (k == "dialerProxy" && m[k] == orig) m[k] = "proxy" else fixDialer(m[k], orig) }
        } else if (x is List<*>) for (y in x) fixDialer(y, orig)
    }

    private fun customOutbounds(p: JObj): JArr {
        @Suppress("UNCHECKED_CAST")
        val obs = (deepCopy(p.o("custom")!!.a("outbounds")) as JArr).map { migrateLegacy(it as JObj) }.toMutableList()
        val origTag = obs[0].s("tag")
        obs[0]["tag"] = "proxy"
        if (origTag.isNotEmpty() && origTag != "proxy") for (x in obs.drop(1)) fixDialer(x, origTag)
        val tags = obs.map { it.s("tag") }.toSet()
        if ("direct" !in tags) obs.add(jobj("tag" to "direct", "protocol" to "freedom"))
        if ("block" !in tags) obs.add(block())
        return JArr(obs.filter { it.s("protocol") != "dns" })
    }

    private fun userRules(entries: Any?, outboundTag: String): List<JObj> {
        val dom = JArr()
        val ips = JArr()
        for (e in Rules.splitEntries(entries)) {
            when (e.kind) {
                "ip" -> ips.add(e.value)
                "geoip" -> ips.add("geoip:" + e.value)
                "domain" -> dom.add("domain:" + e.value)
                else -> dom.add(e.kind + ":" + e.value)
            }
        }
        val r = ArrayList<JObj>()
        if (dom.isNotEmpty()) r.add(jobj("type" to "field", "domain" to dom, "outboundTag" to outboundTag))
        if (ips.isNotEmpty()) r.add(jobj("type" to "field", "ip" to ips, "outboundTag" to outboundTag))
        return r
    }

    private fun routingRules(s: JObj): JArr {
        val rules = JArr()
        rules.addAll(userRules(s["blockDomains"], "block"))
        rules.addAll(userRules(s["proxyDomains"], "proxy"))
        rules.addAll(userRules(s["directDomains"], "direct"))
        if (s.b("blockAds")) rules.add(jobj("type" to "field", "domain" to jarr("geosite:category-ads-all"), "outboundTag" to "block"))
        if (s.b("blockQuic")) rules.add(jobj("type" to "field", "network" to "udp", "port" to "443", "outboundTag" to "block"))
        if (s.b("bypassLan")) {
            rules.add(jobj("type" to "field", "ip" to jarr("geoip:private"), "outboundTag" to "direct"))
            rules.add(jobj("type" to "field", "domain" to jarr("geosite:private"), "outboundTag" to "direct"))
        }
        if (s.b("bypassIran")) {
            rules.add(jobj("type" to "field", "domain" to jarr("geosite:category-ir", "regexp:.+\\.ir$"), "outboundTag" to "direct"))
            rules.add(jobj("type" to "field", "ip" to jarr("geoip:ir"), "outboundTag" to "direct"))
        }
        return rules
    }

    fun build(profile: JObj, s: JObj, o: Options): JObj {
        val sniffing = !(s.containsKey("sniffing") && s["sniffing"] == false)
        val cfg = jobj(
            "log" to jobj("loglevel" to s.s("logLevel").ifEmpty { "warning" }),
            "inbounds" to jarr(jobj(
                "tag" to "mixed-in", "listen" to o.listen, "port" to o.mixedPort, "protocol" to "mixed",
                "settings" to jobj("auth" to "noauth", "udp" to true),
                "sniffing" to jobj("enabled" to sniffing, "destOverride" to jarr("http", "tls", "quic"), "routeOnly" to true)
            )),
            "outbounds" to JArr(),
            // "IPIfNonMatch": a name that no name rule fits is looked up, so the address rules (Iranian and local
            // addresses) apply to connections made by name too. The name itself is still what travels.
            "routing" to jobj("domainStrategy" to "IPIfNonMatch", "rules" to routingRules(s))
        )
        val custom = profile.s("protocol") == "custom"
        if (custom) cfg["outbounds"] = customOutbounds(profile)
        val servers = if (custom) emptyList() else serverOutbounds(profile, s, "proxy", o.front, "front")
        if (!custom) cfg["outbounds"] = JArr(servers + listOf(
            if (s.b("ipv6")) jobj("tag" to "direct", "protocol" to "freedom") else jobj("tag" to "direct", "protocol" to "freedom", "streamSettings" to jobj("sockopt" to jobj("domainStrategy" to "UseIPv4"))),
            block()
        ))
        if (!custom) relays(cfg, servers, profile, o.front, o.relayPort, o.relayPort2)
        if (o.share != null && o.share.i("port") > 0) {
            // a second door for other devices on the network; same rules as the local one
            val auth = if (o.share.s("user").isNotEmpty()) jobj("auth" to "password", "accounts" to jarr(jobj("user" to o.share.s("user"), "pass" to o.share.s("pass"))), "udp" to true) else jobj("auth" to "noauth", "udp" to true)
            cfg.a("inbounds")!!.add(jobj("tag" to "share-in", "listen" to "0.0.0.0", "port" to o.share.i("port"), "protocol" to "mixed", "settings" to auth,
                "sniffing" to jobj("enabled" to sniffing, "destOverride" to jarr("http", "tls", "quic"), "routeOnly" to true)))
        }
        if (o.dnsHijack) {
            // Android VPN: answer the apps' plain DNS queries with Xray's own resolver (DoH through the proxy),
            // so servers without UDP support still resolve names.
            val remote = s.s("remoteDns").ifEmpty { "https://1.1.1.1/dns-query" }
            val server = if (Regex("^(local|localhost|system)$", RegexOption.IGNORE_CASE).matches(remote)) "localhost" else remote.replace(Regex("^tls://"), "tcp://").replace(Regex("^udp://"), "")
            cfg["dns"] = jobj("servers" to jarr(server), "queryStrategy" to (if (s.b("ipv6")) "UseIP" else "UseIPv4"))
            cfg.a("outbounds")!!.add(jobj("tag" to "dns-out", "protocol" to "dns"))
            cfg.o("routing")!!.a("rules")!!.add(0, jobj("type" to "field", "inboundTag" to jarr("mixed-in"), "port" to "53", "outboundTag" to "dns-out"))
        }
        run {
            // a DNS server given by name must never need a lookup of its own name to be routed
            val host = Regex("^(?:[a-z0-9+]+://)?([^/:\\s]+)", RegexOption.IGNORE_CASE).find(s.s("remoteDns"))?.groupValues?.get(1) ?: ""
            if (cfg.containsKey("dns") && host.isNotEmpty() && !Regex("^[\\d.]+$").matches(host) && !Regex("^(local|localhost|system)$", RegexOption.IGNORE_CASE).matches(host))
                cfg.o("routing")!!.a("rules")!!.add(jobj("type" to "field", "domain" to jarr("full:$host"), "outboundTag" to "proxy"))
        }
        return cfg
    }

    /** One process, many profiles: inbound i -> outbound i. Used for latency tests. */
    fun buildBatch(items: List<BatchItem>, s: JObj): JObj {
        val cfg = jobj("log" to jobj("loglevel" to "none"), "inbounds" to JArr(), "outbounds" to JArr(), "routing" to jobj("domainStrategy" to "AsIs", "rules" to JArr()))
        val ts = JObj(s).also { it["mux"] = false }
        for (item in items) {
            val tag = "o${item.port}"
            val custom = item.profile.s("protocol") == "custom"
            val obs = if (custom) listOf(migrateLegacy(deepCopy(item.profile.o("custom")!!.a("outbounds")!![0]) as JObj).also { it["tag"] = tag }) else serverOutbounds(item.profile, ts, tag, item.front, "f${item.port}")
            if (!custom) relays(cfg, obs, item.profile, item.front, item.relayPort, item.relayPort2)
            cfg.a("inbounds")!!.add(jobj("tag" to "i${item.port}", "listen" to "127.0.0.1", "port" to item.port, "protocol" to "mixed", "settings" to jobj("auth" to "noauth", "udp" to false)))
            cfg.a("outbounds")!!.addAll(obs)
            cfg.o("routing")!!.a("rules")!!.add(jobj("type" to "field", "inboundTag" to jarr("i${item.port}"), "outboundTag" to tag))
        }
        cfg.a("outbounds")!!.add(block())
        return cfg
    }
}
