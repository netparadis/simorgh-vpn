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
