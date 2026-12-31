package com.simorgh.vpn

import com.simorgh.vpn.core.CoreSelect
import com.simorgh.vpn.core.Geo
import com.simorgh.vpn.core.JArr
import com.simorgh.vpn.core.JObj
import com.simorgh.vpn.core.Json
import com.simorgh.vpn.core.LinkBuilder
import com.simorgh.vpn.core.LinkParser
import com.simorgh.vpn.core.Rules
import com.simorgh.vpn.core.Settings
import com.simorgh.vpn.core.SingboxConfig
import com.simorgh.vpn.core.XrayConfig
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.i
import com.simorgh.vpn.core.o
import com.simorgh.vpn.core.s

/**
 * Compares the Kotlin config logic with fixtures produced by the JavaScript implementation
 * (test/android-fixtures.js). Returns the list of differences; empty means identical behaviour.
 */
object FixtureCheck {
    var checks = 0

    private fun diff(path: String, exp: Any?, act: Any?): String? {
        if (exp is Number && act is Number) return if (exp.toDouble() == act.toDouble()) null else "$path: expected $exp, got $act"
        if (exp is Map<*, *> && act is Map<*, *>) {
            for (k in exp.keys) if (!act.containsKey(k)) return "$path.$k: missing (expected ${Json.str(exp[k]).take(120)})"
            for (k in act.keys) if (!exp.containsKey(k)) return "$path.$k: unexpected ${Json.str(act[k]).take(120)}"
            for (k in exp.keys) diff("$path.$k", exp[k], act[k])?.let { return it }
            return null
        }
        if (exp is List<*> && act is List<*>) {
            if (exp.size != act.size) return "$path: expected ${exp.size} items, got ${act.size}: ${Json.str(act).take(200)}"
            for (i in exp.indices) diff("$path[$i]", exp[i], act[i])?.let { return it }
            return null
        }
        return if (exp == act) null else "$path: expected ${Json.str(exp).take(120)}, got ${Json.str(act).take(120)}"
    }

    private fun strip(p: JObj, dropRaw: Boolean): JObj {
        val c = JObj(p)
        c.remove("id")
        if (dropRaw) c.remove("raw")
        return c
    }

    fun run(fixtures: String, countriesJson: String): List<String> {
        val fails = ArrayList<String>()
        fun check(label: String, exp: Any?, act: Any?) {
            checks++
            diff(label, exp, act)?.let { fails.add(it) }
        }
        val fx = Json.parseObj(fixtures)
        Geo.init(countriesJson)
        val have = fx.a("ruleSets")!!.map { it.toString() }.toSet()
        val ruleSetDir = fx.s("ruleSetDir")
        val settings = fx.a("settings")!!.map { it as JObj }

        for ((n, item) in fx.a("links")!!.withIndex()) {
            item as JObj
            val input = item.s("input")
            val label = "link#$n(${input.take(28)})"
            val r = LinkParser.parseMany(input)
            if (r.profiles.size != 1) { fails.add("$label: parsed ${r.profiles.size} profiles, errors=${r.errors.map { it.error }}"); continue }
            val p = r.profiles[0]
            val isJson = input.trim().startsWith("{")
            check("$label.profile", item["profile"], strip(p, isJson))
            check("$label.describe", item.s("describe"), LinkParser.describe(p))
            check("$label.needsRelay", item.b("needsRelay"), p.s("protocol") != "custom" && XrayConfig.needsRelay(p))
            check("$label.xraySupports", item.b("xraySupports"), XrayConfig.supports(p))
            check("$label.singboxSupports", item.b("singboxSupports"), SingboxConfig.supports(p))
            if (!isJson) check("$label.renamed", unvmess(item.s("renamed")), unvmess(LinkParser.renameRaw(p, "نام تازه & new/name")))
            if (!isJson) {
                val want = JObj(item.o("profile")!!).also { it.remove("raw") }
                check("$label.rebuilt", want, strip(LinkParser.parseLink(LinkBuilder.build(p)), true))
                check("$label.flat", item["flat"], LinkBuilder.toFlat(p))
                check("$label.flatRoundTrip", want, strip(LinkBuilder.apply(p, LinkBuilder.toFlat(p)), true))
                val patch = item.o("patch")!!.mapValues { it.value.toString() }
                check("$label.edited", item["edited"], strip(LinkBuilder.apply(p, patch), true))
            }
            for (st in settings) {
                val name = st.s("name")
                val s = Settings.defaults()
                s["directDns"] = "10.0.2.3"
                for ((k, v) in st.o("s")!!) s[k] = v
                val exp = item.o("bySettings")!!.o(name)!!
                val core = try { CoreSelect.resolve(p, s) } catch (e: CoreSelect.Unsupported) { null }
                check("$label[$name].core", exp["core"], core?.core)
                if (core != null) check("$label[$name].fallback", exp.b("fallback"), core.fallback)
                if (exp.containsKey("xray")) check("$label[$name].xray", exp["xray"], XrayConfig.build(p, s, XrayConfig.Options(mixedPort = 20001, relayPort = 20002, listen = "127.0.0.1", dnsHijack = true)))
                if (exp.containsKey("singbox")) check("$label[$name].singbox", exp["singbox"], SingboxConfig.build(p, s, SingboxConfig.Options(mixedPort = 20001, ruleSetDir = ruleSetDir, haveSet = { have.contains(it) }, serverDomains = listOf(p.s("address")), listen = "127.0.0.1", noAutoDetect = true)))
            }
        }

        for ((n, item) in fx.a("texts")!!.withIndex()) {
            item as JObj
            val r = LinkParser.parseMany(item.s("input"))
            check("text#$n.profiles", item["profiles"], JArr(r.profiles.map { strip(it, it.s("protocol") == "custom") }))
            check("text#$n.errorCount", item.i("errorCount"), r.errors.size)
        }

        val batch = fx.o("batch")!!
        val s = Settings.defaults().also { it["directDns"] = "10.0.2.3" }
        val xs = batch.a("xrayInputs")!!.mapIndexed { i, raw -> XrayConfig.BatchItem(LinkParser.parseMany(raw.toString()).profiles[0], 21000 + i, 22000 + i) }
        check("batch.xray", batch["xray"], XrayConfig.buildBatch(xs, s))
        val sb = batch.a("singboxInputs")!!.mapIndexed { i, raw -> XrayConfig.BatchItem(LinkParser.parseMany(raw.toString()).profiles[0], 23000 + i, 24000 + i) }
        check("batch.singbox", batch["singbox"], SingboxConfig.buildBatch(sb, s, "10.0.2.3"))

        // sharing with other devices
        for ((n, item) in fx.a("share")!!.withIndex()) {
            item as JObj
            val p = LinkParser.parseMany(item.s("p")).profiles[0]
            val front = if (item.s("front").isEmpty()) null else LinkParser.parseMany(item.s("front")).profiles[0]
            val ss = JObj(Settings.defaults()); ss["directDns"] = "10.0.2.3"; for ((k, v) in item.o("settings")!!) ss[k] = v
            val label = "share#$n"
            val opt = com.simorgh.vpn.core.Share.option(ss)
            check("$label.option", item["option"], opt)
            if (item.containsKey("xray")) check("$label.xray", item["xray"], XrayConfig.build(p, ss, XrayConfig.Options(mixedPort = 20001, relayPort = 20002, relayPort2 = 20003, listen = "127.0.0.1", dnsHijack = true, front = front, share = opt)))
            if (item.containsKey("singbox")) check("$label.singbox", item["singbox"], SingboxConfig.build(p, ss, SingboxConfig.Options(mixedPort = 20001, ruleSetDir = ruleSetDir, haveSet = { have.contains(it) }, serverDomains = listOf((front ?: p).s("address")), listen = "127.0.0.1", noAutoDetect = true, front = front, share = opt)))
        }
        for (item in fx.a("shareLinks")!!) {
            item as JObj; val a = item.a("args")!!
            val link = com.simorgh.vpn.core.Share.link(a[0].toString(), (a[1] as Number).toInt(), a[2].toString(), a[3].toString(), a[4].toString())
            check("shareLink(${a[0]})", item.s("link"), link)
            val q = LinkParser.parseLink(link)
            check("shareLink(${a[0]}).parsed", item["parsed"], com.simorgh.vpn.core.jarr(q.s("protocol"), q.s("address"), q.i("port"), q.s("username"), q.s("password"), q.s("name")))
        }
        for (item in fx.a("shareRank")!!) { item as JObj; check("shareRank", item["want"], JArr(com.simorgh.vpn.core.Share.rank(item.a("list")!!.map { (it as JArr)[0].toString() to it[1].toString() }))) }
        check("share password", true, Regex("^[a-hj-km-np-z2-9]{8}$").matches(com.simorgh.vpn.core.Share.newPassword()))
        // leak test verdicts
        for ((n, item) in fx.a("leak")!!.withIndex()) { item as JObj; check("leak#$n", item["want"], com.simorgh.vpn.core.Leak.judge(item.o("m")!!)) }
        fx.o("leakParse")!!.let { lp ->
            for (item in lp.a("v4")!!) { item as JObj; check("leak.v4(${item.s("input").take(20)})", item["want"], com.simorgh.vpn.core.Leak.parseV4(item.s("input"))) }
            for (item in lp.a("v6")!!) { item as JObj; check("leak.v6(${item.s("input").take(20)})", item["want"], com.simorgh.vpn.core.Leak.parseV6(item.s("input"))) }
            for (item in lp.a("dns")!!) { item as JObj; check("leak.dns(${item.s("input").take(20)})", item["want"], com.simorgh.vpn.core.Leak.parseDns(item.s("input"))) }
            for (item in lp.a("norm")!!) { item as JObj; check("leak.norm(${item.s("input")})", item.s("want"), com.simorgh.vpn.core.Leak.norm6(item.s("input"))) }
        }

        for ((n, item) in fx.a("chains")!!.withIndex()) {
            item as JObj
            val p = LinkParser.parseLink(item.s("p"))
            val front = LinkParser.parseLink(item.s("front"))
            val cs = Settings.defaults().also { it["directDns"] = "10.0.2.3"; it["fragment"] = true }
            val label = "chain#$n"
            check("$label.core", item["core"], try { CoreSelect.resolve(p, cs, front).core } catch (e: CoreSelect.ChainUnsupported) { null })
            if (item.containsKey("xray")) check("$label.xray", item["xray"], XrayConfig.build(p, cs, XrayConfig.Options(mixedPort = 20001, relayPort = 20002, relayPort2 = 20003, listen = "127.0.0.1", dnsHijack = true, front = front)))
            if (item.containsKey("xrayBatch")) check("$label.xrayBatch", item["xrayBatch"], XrayConfig.buildBatch(listOf(XrayConfig.BatchItem(p, 21000, 22000, front, 23000)), cs))
            if (item.containsKey("singbox")) check("$label.singbox", item["singbox"], SingboxConfig.build(p, cs, SingboxConfig.Options(mixedPort = 20001, ruleSetDir = ruleSetDir, haveSet = { have.contains(it) }, serverDomains = listOf(front.s("address")), front = front)))
        }
        for (item in fx.a("access")!!) {
            item as JObj
            val r = com.simorgh.vpn.core.ConnLog.parseAccess(item.s("input"))
            check("access(${item.s("input").take(40)})", item["row"], if (r == null) null else com.simorgh.vpn.core.jobj("host" to r.host, "port" to r.port, "net" to r.net, "route" to r.route))
        }
        run {
            val hex = { h: String -> ByteArray(h.length / 2) { h.substring(it * 2, it * 2 + 2).toInt(16).toByte() } }
            // RFC 7748 section 5.2, and a key pair made by Node
            check("x25519 vector", "c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552", com.simorgh.vpn.core.Warp.x25519(hex("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4"), hex("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c")).joinToString("") { "%02x".format(it) })
            check("x25519 public key", "3c599924d05d5ea7973e21269a01f8d245228df09f55d978c85beb7bf2705542", com.simorgh.vpn.core.Warp.x25519(hex("f587e16112740e8d8bc1d3dd164c2fd9560203e95f769ad7553f4fbc492adfea"), ByteArray(32).also { it[0] = 9 }).joinToString("") { "%02x".format(it) })
            val log = com.simorgh.vpn.core.ConnLog()
            log.xray("x [Info] [1] app/dispatcher: taking detour [direct] for [tcp:a.direct.test:443]", true)
            log.xray("x [Info] [1] app/dispatcher: default route for tcp:my.example.com:443", true)
            log.xray("x [Info] [1] app/dispatcher: default route for tcp:my.example.com:443", true)
            log.xray("x from tcp:1 accepted tcp:1.2.3.4:443 [mixed-in >> proxy]", true)
            log.xray("x [Info] [1] app/dispatcher: taking detour [dns-out] for [udp:1.1.1.1:53]", true)
            check("names in the connection list", "my.example.com/proxy/2 a.direct.test/direct/1", log.list().joinToString(" ") { "${it.host}/${it.route}/${it.n}" })
        }

        for (item in fx.a("names")!!) { item as JObj; check("country(${item.s("name")})", item["country"], Geo.fromName(item.s("name"))) }
        for (item in fx.a("dns")!!) {
            item as JObj
            val d = Rules.parseDns(item.s("input"))
            check("dns(${item.s("input")})", listOf(item.s("type"), item.s("host"), item.i("port"), item.s("path")), listOf(d.type, d.host, d.port, d.path))
        }
        for (item in fx.a("entries")!!) {
            item as JObj
            val c = Rules.classify(item.s("input"))
            check("entry(${item.s("input")})", listOf(item["kind"], item["value"]), listOf(c?.kind, c?.value))
        }
        return fails
    }

    /** vmess links carry base64 JSON whose key order may differ; compare the decoded object instead. */
    private fun unvmess(link: String): Any? =
        if (link.startsWith("vmess://") && !link.contains("@")) try { Json.parse(LinkParser.b64decode(link.substring(8))) } catch (e: Exception) { link } else link
}
