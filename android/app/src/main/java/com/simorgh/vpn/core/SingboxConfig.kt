package com.simorgh.vpn.core

/** Builds a sing-box (1.12+ / 1.14 format) JSON config from a normalized profile (port of src/main/gen-singbox.js). */
object SingboxConfig {
    private val PROTOCOLS = listOf("vless", "vmess", "trojan", "shadowsocks", "hysteria2", "tuic", "socks", "wireguard")
    private val TRANSPORTS = listOf("tcp", "ws", "grpc", "h2", "httpupgrade", "quic", "udp")

    /**
     * @param ruleSetDir directory with the .srs rule-sets; [haveSet] tells which of them exist
     * @param noAutoDetect an unprivileged Android process may not open netlink sockets, so sing-box must not watch interfaces
     */
    class Options(val mixedPort: Int, val ruleSetDir: String = "", val haveSet: (String) -> Boolean = { false }, val serverDomains: List<String> = emptyList(), val listen: String = "127.0.0.1", val noAutoDetect: Boolean = true,
        /** the first server of a chain */ val front: JObj? = null,
        /** port and password of the local interface that lists open connections (0 = off) */ val apiPort: Int = 0, val apiSecret: String = "",
        /** a second door for other devices on the network: { port, user?, pass? } */ val share: JObj? = null)

    fun supports(p: JObj): Boolean {
        if (p.s("protocol") == "custom") return p.s("customCore") == "singbox"
        if (p.s("protocol") !in PROTOCOLS) return false
        if (p.o("wg")?.b("noise") == true) return false
        val t = p.o("transport") ?: jobj("type" to "tcp")
        val type = t.s("type").ifEmpty { "tcp" }
        if (type !in TRANSPORTS) return false
        if (type == "tcp" && t.s("headerType") == "http") return false
        val enc = p.s("encryption")
        if (p.s("protocol") == "vless" && enc.isNotEmpty() && enc != "none") return false
        if (truthy(p.o("tls")?.get("pqv"))) return false
        return true
    }

    private fun tlsBlock(p: JObj, s: JObj, quic: Boolean = false): JObj? {
        val tls = p.o("tls") ?: jobj("type" to "none")
        val type = tls.s("type")
        if (type == "none" || type.isEmpty()) return null
        val host = p.o("transport")?.s("host") ?: ""
        val alpn = tls.a("alpn")
        val o = jobj(
            "enabled" to true,
            "server_name" to tls.s("sni").ifEmpty { if (host.isNotEmpty()) host.split(',')[0] else "" },
            "insecure" to (if (tls.b("allowInsecure") || s.b("allowInsecure")) true else null),
            "alpn" to (if (alpn != null && alpn.isNotEmpty()) alpn else null),
            "disable_sni" to (if (tls.b("disableSni")) true else null)
        )
        if (!quic) {
            val fp = s.s("fingerprint").ifEmpty { tls.s("fingerprint").ifEmpty { if (type == "reality") "chrome" else "" } }
            if (fp.isNotEmpty()) o["utls"] = jobj("enabled" to true, "fingerprint" to fp)
            if (type == "reality") o["reality"] = jobj("enabled" to true, "public_key" to tls.s("publicKey"), "short_id" to tls.s("shortId"))
            if (s.b("fragment")) o["fragment"] = true
        }
        val out = clean(o)
        if (type == "reality") out.o("reality")?.let { if (!it.containsKey("short_id")) it["short_id"] = "" }
        return out
    }

    private fun transportBlock(p: JObj): JObj? {
        val t = p.o("transport") ?: return null
        val host = t.s("host")
        return when (t.s("type")) {
            "ws" -> {
                var pth = t.s("path").ifEmpty { "/" }
                val o = jobj("type" to "ws")
                val m = Regex("[?&]ed=(\\d+)").find(pth)
                if (m != null) {
                    o["max_early_data"] = m.groupValues[1].toIntOrNull() ?: 0
                    o["early_data_header_name"] = "Sec-WebSocket-Protocol"
                    pth = Regex("([?&])ed=\\d+&?").replaceFirst(pth, "$1").replace(Regex("[?&]$"), "")
                }
                o["path"] = pth.ifEmpty { "/" }
                if (host.isNotEmpty()) o["headers"] = jobj("Host" to host.split(',')[0])
                o
            }
            "grpc" -> clean(jobj("type" to "grpc", "service_name" to t.s("serviceName")))
            "h2" -> clean(jobj("type" to "http", "host" to (if (host.isNotEmpty()) JArr(host.split(',').map { it.trim() }) else null), "path" to t.s("path").ifEmpty { "/" }))
            "httpupgrade" -> clean(jobj("type" to "httpupgrade", "host" to host, "path" to t.s("path").ifEmpty { "/" }))
            "quic" -> jobj("type" to "quic")
            else -> null
        }
    }

    fun buildOutbound(p: JObj, s: JObj, tag: String): JObj {
        val proto = p.s("protocol")
        val b = jobj("type" to proto, "tag" to tag, "server" to p.s("address"), "server_port" to p.i("port"))
        when (proto) {
            "vless" -> { b["uuid"] = p.s("uuid"); b["flow"] = p.s("flow"); b["packet_encoding"] = "xudp"; b["tls"] = tlsBlock(p, s); b["transport"] = transportBlock(p) }
            "vmess" -> { b["uuid"] = p.s("uuid"); b["security"] = p.s("security").ifEmpty { "auto" }; b["alter_id"] = p.i("alterId"); b["packet_encoding"] = "xudp"; b["tls"] = tlsBlock(p, s); b["transport"] = transportBlock(p) }
            "trojan" -> { b["password"] = p.s("password"); b["tls"] = tlsBlock(p, s); b["transport"] = transportBlock(p) }
            "shadowsocks" -> { b["method"] = p.s("method"); b["password"] = p.s("password"); b["plugin"] = p.s("plugin"); b["plugin_opts"] = p.s("pluginOpts") }
            "socks" -> { b["version"] = "5"; b["username"] = p.s("username"); if (p.s("username").isNotEmpty()) b["password"] = p.s("password") }
            "hysteria2" -> {
                val h = p.o("hy2") ?: JObj()
                val ports = h.s("ports")
                b["password"] = p.s("password")
                if (ports.isNotEmpty()) b["server_ports"] = JArr(ports.split(',').map { it.trim() }.filter { it.isNotEmpty() }.map { if (it.contains('-')) it.replaceFirst("-", ":") else "$it:$it" })
                if (h.i("upMbps") != 0) b["up_mbps"] = h.i("upMbps")
                if (h.i("downMbps") != 0) b["down_mbps"] = h.i("downMbps")
                if (h.s("obfs").isNotEmpty()) b["obfs"] = jobj("type" to h.s("obfs"), "password" to h.s("obfsPassword"))
                b["tls"] = tlsBlock(p, s, true) ?: jobj("enabled" to true)
            }
            "tuic" -> {
                val tu = p.o("tuic") ?: JObj()
                b["uuid"] = p.s("uuid"); b["password"] = p.s("password")
                b["congestion_control"] = tu.s("congestion").ifEmpty { "bbr" }
                b["udp_relay_mode"] = tu.s("udpRelayMode").ifEmpty { "native" }
                b["tls"] = tlsBlock(p, s, true) ?: jobj("enabled" to true)
            }
            else -> throw IllegalArgumentException("sing-box does not support protocol: $proto")
        }
        return clean(b)
    }

    private fun wireguardEndpoint(p: JObj, tag: String): JObj {
        val wg = p.o("wg") ?: JObj()
        val reserved = wg.a("reserved")
        return clean(jobj(
            "type" to "wireguard", "tag" to tag, "mtu" to (wg.i("mtu").takeIf { it != 0 } ?: 1408), "address" to wg.a("addresses"), "private_key" to wg.s("privateKey"),
            "peers" to jarr(clean(jobj(
                "address" to p.s("address"), "port" to p.i("port"), "public_key" to wg.s("publicKey"), "pre_shared_key" to wg.s("presharedKey"),
                "allowed_ips" to jarr("0.0.0.0/0", "::/0"), "reserved" to (if (reserved != null && reserved.size == 3) reserved else null)
            )))
        ))
    }

    /** Adds a server; with [front], it is dialled through that other server (a two-hop chain). */
    private fun addServer(outbounds: JArr, endpoints: JArr, p: JObj, s: JObj, tag: String, front: JObj?, frontTag: String) {
        fun put(x: JObj, tg: String, st: JObj): JObj = if (x.s("protocol") == "wireguard") wireguardEndpoint(x, tg).also { endpoints.add(it) } else buildOutbound(x, st, tg).also { outbounds.add(it) }
        val main = put(if (front != null) CoreSelect.inner(p) else p, tag, if (front != null) JObj(s).also { it["fragment"] = false } else s)
        if (front != null) { put(front, frontTag, s); main["detour"] = frontTag }
    }

    private fun matchers(entries: Any?): JObj? {
        val m = jobj("domain" to JArr(), "domain_suffix" to JArr(), "domain_keyword" to JArr(), "domain_regex" to JArr(), "ip_cidr" to JArr())
        for (e in Rules.splitEntries(entries)) {
            when (e.kind) {
                "ip" -> m.a("ip_cidr")!!.add(e.value)
                "domain" -> m.a("domain_suffix")!!.add(e.value)
                "full" -> m.a("domain")!!.add(e.value)
                "keyword" -> m.a("domain_keyword")!!.add(e.value)
                "regexp" -> m.a("domain_regex")!!.add(e.value)
            }
        }
        clean(m)
        return if (m.isEmpty()) null else m
    }

    private fun domainOnly(m: JObj?): JObj? {
        if (m == null) return null
        val c = JObj(m)
        c.remove("ip_cidr")
        return if (c.isEmpty()) null else c
    }

    private fun with(base: JObj, vararg extra: Pair<String, Any?>): JObj {
        val o = JObj(base)
        for ((k, v) in extra) o[k] = v
        return o
    }

    private fun dnsServer(tag: String, addr: String, detour: String? = null): JObj {
        val d = Rules.parseDns(addr)
        if (d.type == "local") return jobj("tag" to tag, "type" to "local")
        val o = jobj("tag" to tag, "type" to d.type, "server" to d.host)
        if (d.port != 0) o["server_port"] = d.port
        if ((d.type == "https" || d.type == "h3") && d.path.isNotEmpty() && d.path != "/dns-query") o["path"] = d.path
        if (detour != null) o["detour"] = detour
        return o
    }

    private fun isIpLike(h: String): Boolean = Regex("^[\\d.]+$").matches(h) || h.contains(':')

    fun build(profile: JObj, s: JObj, o: Options): JObj {
        // sing-box always logs at "info" (or finer); the app hides lines below the level the user chose
        val lvl = s.s("logLevel").let { if (it == "debug" || it == "trace") it else "info" }
        val cfg = jobj("log" to jobj("level" to lvl, "timestamp" to true), "dns" to JObj(), "inbounds" to JArr(), "outbounds" to JArr(), "route" to JObj())
        val used = LinkedHashSet<String>()
        val useSet = { n: String -> if (o.ruleSetDir.isNotEmpty() && o.haveSet(n)) { used.add(n); true } else false }

        if (o.mixedPort != 0) cfg.a("inbounds")!!.add(jobj("type" to "mixed", "tag" to "mixed-in", "listen" to o.listen, "listen_port" to o.mixedPort))
        if (o.share != null && o.share.i("port") > 0) {
            // a second door for other devices on the network; same rules as the local one
            val inb = jobj("type" to "mixed", "tag" to "share-in", "listen" to "0.0.0.0", "listen_port" to o.share.i("port"))
            if (o.share.s("user").isNotEmpty()) inb["users"] = jarr(jobj("username" to o.share.s("user"), "password" to o.share.s("pass")))
            cfg.a("inbounds")!!.add(inb)
        }

        // ---- outbounds
        val outbounds = cfg.a("outbounds")!!
        when (profile.s("protocol")) {
            "custom" -> {
                val custom = profile.o("custom")!!
                @Suppress("UNCHECKED_CAST")
                val obs = (deepCopy(custom.a("outbounds")) as JArr).map { it as JObj }.filter { it.s("type") != "dns" && it.s("type") != "block" }
                val orig = obs[0]["tag"]
                obs[0]["tag"] = "proxy"
                for (x in obs.drop(1)) {
                    if (orig != null && x["detour"] == orig) x["detour"] = "proxy"
                    x.a("outbounds")?.let { l -> for (i in l.indices) if (orig != null && l[i] == orig) l[i] = "proxy" }
                }
                outbounds.addAll(obs.filter { it.s("tag") != "direct" })
                custom.a("endpoints")?.let { cfg["endpoints"] = it }
            }
            else -> { val eps = JArr(); addServer(outbounds, eps, profile, s, "proxy", o.front, "front"); if (eps.isNotEmpty()) cfg["endpoints"] = eps }
        }
        outbounds.add(jobj("type" to "direct", "tag" to "direct"))

        // ---- dns
        val remoteAddr = s.s("remoteDns").ifEmpty { "https://1.1.1.1/dns-query" }
        val remote = Rules.parseDns(remoteAddr)
        val remoteSrv = dnsServer("dns-remote", remoteAddr, "proxy")
        if (remote.type == "local") remoteSrv.remove("detour")
        if (remote.host.isNotEmpty() && !isIpLike(remote.host)) remoteSrv["domain_resolver"] = "dns-direct"
        val directSrv = dnsServer("dns-direct", s.s("directDns").ifEmpty { "local" })
        val dnsRules = JArr()
        val serverDomains = o.serverDomains.filter { it.isNotEmpty() && !isIpLike(it) }
        if (serverDomains.isNotEmpty()) dnsRules.add(jobj("domain" to JArr(serverDomains), "server" to "dns-direct"))
        val blockM = matchers(s["blockDomains"])
        val proxyM = matchers(s["proxyDomains"])
        val directM = matchers(s["directDomains"])
        domainOnly(blockM)?.let { dnsRules.add(with(it, "action" to "reject")) }
        if (s.b("blockAds") && useSet("geosite-category-ads-all")) dnsRules.add(jobj("rule_set" to jarr("geosite-category-ads-all"), "action" to "reject"))
        domainOnly(proxyM)?.let { dnsRules.add(with(it, "server" to "dns-remote")) }
        domainOnly(directM)?.let { dnsRules.add(with(it, "server" to "dns-direct")) }
        if (s.b("bypassIran")) {
            dnsRules.add(jobj("domain_suffix" to jarr(".ir"), "server" to "dns-direct"))
            if (useSet("geosite-category-ir")) dnsRules.add(jobj("rule_set" to jarr("geosite-category-ir"), "server" to "dns-direct"))
        }
        cfg["dns"] = jobj("servers" to jarr(remoteSrv, directSrv), "rules" to dnsRules, "final" to "dns-remote", "strategy" to (if (s.b("ipv6")) "prefer_ipv4" else "ipv4_only"))

        // ---- route
        val rules = JArr()
        if (!(s.containsKey("sniffing") && s["sniffing"] == false)) rules.add(jobj("action" to "sniff"))
        rules.add(jobj("protocol" to "dns", "action" to "hijack-dns"))
        blockM?.let { rules.add(with(it, "action" to "reject")) }
        if (s.b("blockAds") && useSet("geosite-category-ads-all")) rules.add(jobj("rule_set" to jarr("geosite-category-ads-all"), "action" to "reject"))
        if (s.b("blockQuic")) rules.add(jobj("network" to "udp", "port" to 443, "action" to "reject"))
        proxyM?.let { rules.add(with(it, "outbound" to "proxy")) }
        directM?.let { rules.add(with(it, "outbound" to "direct")) }
        // name rules first
        if (s.b("bypassIran")) {
            rules.add(jobj("domain_suffix" to jarr(".ir"), "outbound" to "direct"))
            if (useSet("geosite-category-ir")) rules.add(jobj("rule_set" to jarr("geosite-category-ir"), "outbound" to "direct"))
        }
        // Connections made by name (the shared door, apps that use the local port): look the name up through the
        // tunnel so the address rules below apply to them as well. Connections that carry an address are untouched.
        val ipRules = s.b("bypassLan") || (s.b("bypassIran") && useSet("geoip-ir"))
        if (ipRules && remote.type != "local") rules.add(jobj("action" to "resolve"))
        if (s.b("bypassLan")) rules.add(jobj("ip_is_private" to true, "outbound" to "direct"))
        if (s.b("bypassIran") && useSet("geoip-ir")) rules.add(jobj("rule_set" to jarr("geoip-ir"), "outbound" to "direct"))
        val route = jobj("rules" to rules)
        if (used.isNotEmpty()) route["rule_set"] = JArr(used.map { jobj("type" to "local", "tag" to it, "format" to "binary", "path" to o.ruleSetDir.trimEnd('/') + "/" + it + ".srs") })
        route["final"] = "proxy"
        route["auto_detect_interface"] = !o.noAutoDetect
        route["default_domain_resolver"] = "dns-direct"
        cfg["route"] = route
        if (o.apiPort != 0) cfg["experimental"] = jobj("clash_api" to jobj("external_controller" to "127.0.0.1:${o.apiPort}", "secret" to o.apiSecret))
        return cfg
    }

    /** One process, many profiles: inbound i -> outbound i. Used for latency tests. */
    fun buildBatch(items: List<XrayConfig.BatchItem>, s: JObj, directDns: String): JObj {
        val inbounds = JArr()
        val outbounds = JArr()
        val endpoints = JArr()
        val rules = JArr()
        for (item in items) {
            val tag = "o${item.port}"
            val p = item.profile
            when (p.s("protocol")) {
                "custom" -> outbounds.add((deepCopy(p.o("custom")!!.a("outbounds")!![0]) as JObj).also { it["tag"] = tag })
                else -> addServer(outbounds, endpoints, p, s, tag, item.front, "f${item.port}")
            }
            inbounds.add(jobj("type" to "mixed", "tag" to "i${item.port}", "listen" to "127.0.0.1", "listen_port" to item.port))
            rules.add(jobj("inbound" to jarr("i${item.port}"), "outbound" to tag))
        }
        outbounds.add(jobj("type" to "direct", "tag" to "direct"))
        val cfg = jobj(
            "log" to jobj("disabled" to true),
            "dns" to jobj("servers" to jarr(dnsServer("dns-direct", directDns))),
            "inbounds" to inbounds, "outbounds" to outbounds
        )
        if (endpoints.isNotEmpty()) cfg["endpoints"] = endpoints
        cfg["route"] = jobj("rules" to rules, "auto_detect_interface" to false, "default_domain_resolver" to "dns-direct", "final" to "direct")
        return cfg
    }
}
