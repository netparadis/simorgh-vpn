package com.simorgh.vpn

import android.content.Intent
import android.os.ParcelFileDescriptor
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.s
import com.simorgh.vpn.ui.Nav
import com.simorgh.vpn.ui.Ui
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream

/**
 * Drives the real app on an emulator: taps the power button, connects the VPN with each
 * core and checks that another app's (the shell's) traffic and DNS really travel through
 * the tunnel to a local Xray server. Then walks through every screen and saves screenshots.
 */
@RunWith(AndroidJUnit4::class)
class VpnEndToEndTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val ctx = inst.targetContext
    private val uuid = "8f3a1b2c-1111-4222-8333-444455556666"
    private val serverPort = 18443

    private fun shell(cmd: String): String {
        val pfd = inst.uiAutomation.executeShellCommand(cmd)
        return ParcelFileDescriptor.AutoCloseInputStream(pfd).bufferedReader().use { it.readText() }
    }

    private fun main(block: () -> Unit) = inst.runOnMainSync(block)

    private fun <T> runOnMain(block: () -> T): T {
        var out: T? = null
        inst.runOnMainSync { out = block() }
        @Suppress("UNCHECKED_CAST") return out as T
    }

    private fun waitFor(what: String, timeoutMs: Long, cond: () -> Boolean) {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            if (cond()) return
            Thread.sleep(200)
        }
        throw AssertionError("timeout waiting for: $what | status=${App.status} service=${SimorghVpnService.state}")
    }

    private fun screenshot(name: String) {
        try {
            inst.waitForIdleSync()
            Thread.sleep(900)
            val bmp = inst.uiAutomation.takeScreenshot() ?: return
            val dir = File(ctx.filesDir, "shots").apply { mkdirs() }
            FileOutputStream(File(dir, "$name.png")).use { bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        } catch (_: Throwable) {
        }
    }

    private fun tapPower() {
        inst.waitForIdleSync()
        val b = Ui.powerBounds
        assertTrue("power button is on screen: $b", b.width > 20 && b.height > 20)
        shell("input tap ${b.center.x.toInt()} ${b.center.y.toInt()}")
    }

    private fun swipeToConnect() {
        inst.waitForIdleSync()
        val b = Ui.sliderBounds
        assertTrue("slider is on screen: $b", b.width > 100)
        val y = b.center.y.toInt()
        shell("input swipe ${(b.left + b.height / 2).toInt()} $y ${(b.right - b.height / 2).toInt()} $y 450")
    }

    private fun fetch(): String {
        var out = ""
        for (i in 0 until 4) {
            out = shell("sh /data/local/tmp/simorgh-fetch.sh")
            if (out.contains(" 204")) break
            Thread.sleep(1500)
        }
        return out
    }

    @After
    fun cleanup() {
        SimorghVpnService.stop(ctx, true)
        Cores.stop("server")
        shell("wm size reset")
        shell("wm density reset")
        shell("svc wifi enable"); shell("svc data enable")
    }

    private fun dumpLogs(why: String) {
        android.util.Log.e("SIMORGH", "==== $why")
        for (src in listOf("core", "server", "app")) for (line in Logs.tail(src, 14).split("\n")) android.util.Log.e("SIMORGH", "[$src] $line")
    }

    @Test
    fun connectsAndRoutesTrafficThroughBothCores() {
        try {
            runScenario()
        } catch (e: Throwable) {
            dumpLogs(e.message ?: e.toString())
            screenshot("99-failure")
            throw e
        }
    }

    private fun runScenario() {
        // a slow CI emulator may show "Pixel Launcher isn't responding", which would swallow our taps
        shell("settings put global hide_error_dialogs 1")
        shell("am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS")
        shell("appops set ${ctx.packageName} ACTIVATE_VPN allow")
        Cores.prepareAssets(ctx)
        Cores.awaitAssets()
        assertTrue("geo assets extracted", File(Cores.geoDir(ctx), "geoip.dat").length() > 1000)
        assertTrue("xray binary runs", Cores.version(ctx, "xray").isNotEmpty())
        assertTrue("sing-box binary runs", Cores.version(ctx, "singbox").isNotEmpty())

        // local proxy server (same Xray binary, server config)
        val server = """{"log":{"loglevel":"info"},"inbounds":[{"listen":"127.0.0.1","port":$serverPort,"protocol":"vless","settings":{"clients":[{"id":"$uuid"}],"decryption":"none"},"streamSettings":{"network":"ws","wsSettings":{"path":"/ws"}}},{"listen":"127.0.0.1","port":18444,"protocol":"vmess","settings":{"clients":[{"id":"$uuid"}]}}],"outbounds":[{"protocol":"freedom","settings":{"firewall":[{"action":"allow"}]}}]}"""
        val sp = Cores.start(ctx, "server", "xray", server)
        assertTrue("server started: " + Logs.tail("server", 5), Cores.waitForPort(sp, serverPort, 20000))
        val before = shell("sh /data/local/tmp/simorgh-fetch.sh")
        assertTrue("emulator has internet without VPN: $before", before.contains(" 204"))

        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor("first frame", 30000) { Ui.powerBounds.width > 20 }
            main { App.resetData(); App.resetUsage(); App.setSettings(mapOf("language" to "fa", "theme" to "dark", "reduceMotion" to false, "bypassLan" to true, "bypassIran" to true, "logLevel" to "warning", "splitMode" to "off")) }
            screenshot("01-home-empty")

            val link = "vless://$uuid@127.0.0.1:$serverPort?type=ws&path=%2Fws#%F0%9F%87%A9%F0%9F%87%AA%20Emulator%20Test"
            val imp = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("some text $link\nvmess://broken") }
            assertEquals("config imported", 1, imp.added)
            val p = App.profiles.single()
            assertEquals("DE", p.country)
            assertEquals("Emulator Test", p.name)
            assertEquals("VLESS · WS", p.desc)
            assertEquals("selected automatically", p.id, App.selectedId)
            screenshot("02-home-ready")

            for (core in listOf("xray", "singbox")) {
                main { App.setSetting("core", core) }
                val accepted0 = Regex(" accepted ").findAll(Logs.tail("server", 800)).count()
                // a real touch: tap the "Connect" end for the first core, drag the knob across for the second
                if (core == "xray") tapPower() else {
                    // a busy CI emulator sometimes drops an injected swipe; a second swipe is harmless once the first one worked
                    for (attempt in 1..3) {
                        swipeToConnect()
                        val end = System.currentTimeMillis() + 6000
                        while (System.currentTimeMillis() < end && App.status.state == "disconnected" && App.status.errorCode == null) Thread.sleep(100)
                        if (App.status.state != "disconnected" || App.status.errorCode != null) break
                        Logs.add("app", "[$core] swipe $attempt did not start a connection")
                    }
                }
                waitFor("[$core] connecting or connected after the tap", 8000) { App.status.state != "disconnected" || App.status.errorCode != null }
                waitFor("[$core] connected", 60000) { App.status.connected || App.status.errorCode != null }
                assertTrue("[$core] connect: ${App.status}\n" + Logs.tail("core", 12), App.status.connected)
                assertEquals("[$core] service state", "connected", SimorghVpnService.state)
                assertEquals("[$core] core in use", core, SimorghVpnService.core)
                assertEquals("[$core] status core", core, App.status.core)
                Thread.sleep(1500)
                val out = fetch()
                assertTrue("[$core] other apps reach the internet through the VPN (with DNS): '$out'\n" + Logs.tail("core", 12), out.contains(" 204"))
                Thread.sleep(800)
                val accepted1 = Regex(" accepted ").findAll(Logs.tail("server", 800)).count()
                assertTrue("[$core] traffic passed through the proxy server ($accepted0 -> $accepted1)", accepted1 > accepted0)
                // Iranian destinations stay out of the tunnel, asked by address or by a name that is hosted there
                run {
                    val ir = "79.175.185.115"; val irName = "$ir.sslip.io"
                    val resolvable = try { java.net.InetAddress.getByName(irName).hostAddress == ir } catch (_: Throwable) { false }
                    fun seen() = Logs.tail("server", 1500).lines().count { it.contains(" accepted ") && it.contains(ir) }
                    val before = seen()
                    fun ask(host: String) { try {
                        val c = java.net.URL("http://$host/").openConnection(java.net.Proxy(java.net.Proxy.Type.HTTP, java.net.InetSocketAddress("127.0.0.1", App.status.port))) as java.net.HttpURLConnection
                        c.connectTimeout = 4000; c.readTimeout = 4000; c.responseCode; c.disconnect() } catch (_: Throwable) { } }
                    ask(ir); if (resolvable) ask(irName)
                    Thread.sleep(600)
                    Logs.add("app", "[$core] Iranian destination check: by address" + (if (resolvable) " and by name" else " (name not resolvable here)") + ", seen by the server: ${seen() - before}")
                    assertEquals("[$core] an Iranian destination must not go through the tunnel", before, seen())
                }
                val t = SimorghVpnService.traffic()
                assertTrue("[$core] tunnel counters move: ${t.toList()}", t[0] > 0 && t[1] > 0)
                waitFor("[$core] latency measured through the tunnel", 25000) { App.status.delay > 0 }
                waitFor("[$core] traffic shown on the home screen", 8000) { App.speed.totalDown > 0 }
                assertEquals("[$core] flag stays on the config's country", "DE", App.selected?.country)
                screenshot("03-connected-$core")
                tapPower()
                waitFor("[$core] disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
                val after = shell("sh /data/local/tmp/simorgh-fetch.sh")
                assertTrue("[$core] network restored after disconnect: $after", after.contains(" 204"))
            }

            // history
            val rep = App.usage.report("today", App.usageNames())
            assertTrue("usage recorded: ${rep.total}", rep.total > 0 && rep.items.isNotEmpty() && rep.items[0].sessions >= 2)

            // latency test through a temporary core
            main { App.setSetting("core", "auto"); App.ping(null) }
            waitFor("latency test finished", 60000) { !App.pingRunning }
            assertTrue("latency test result: ${App.pings[p.id]}", (App.pings[p.id] ?: 0) > 0)

            // A plain (no TLS) VLESS + WebSocket config on a public server, the most common kind of free config:
            // Xray refuses to dial it directly, so "auto" runs it on sing-box and Xray needs its loopback relay.
            com.simorgh.vpn.core.XrayConfig.forceRelay = true
            main { App.setSetting("core", "xray"); App.setSetting("core", "auto") }
            assertEquals("auto picks sing-box for plain VLESS", "singbox", App.profiles.single().core)
            assertTrue("marked as unencrypted", App.profiles.single().insecure)
            main { App.pings.remove(p.id); App.ping(null) }
            waitFor("latency test (sing-box) finished", 60000) { !App.pingRunning }
            assertTrue("plain VLESS latency through a temporary sing-box: ${App.pings[p.id]}", (App.pings[p.id] ?: 0) > 0)
            for (core in listOf("auto", "xray")) {
                main { App.setSetting("core", core); App.connect(null) }
                waitFor("[plain/$core] connected", 60000) { App.status.connected || App.status.errorCode != null }
                assertTrue("[plain/$core] connect: ${App.status}\n" + Logs.tail("core", 12), App.status.connected)
                assertEquals("[plain/$core] core", if (core == "auto") "singbox" else "xray", SimorghVpnService.core)
                assertTrue("[plain/$core] traffic", fetch().contains(" 204"))
                waitFor("[plain/$core] latency shown, not \"failed\"", 30000) { App.status.delay > 0 }
                main { App.pings.remove(p.id); App.ping(null) }
                waitFor("[plain/$core] latency test while connected", 60000) { !App.pingRunning }
                assertTrue("[plain/$core] latency test while connected: ${App.pings[p.id]}", (App.pings[p.id] ?: 0) > 0)
                main { App.disconnect() }
                waitFor("[plain/$core] disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
            }
            com.simorgh.vpn.core.XrayConfig.forceRelay = false
            main { App.setSetting("core", "xray"); App.setSetting("core", "auto") }

            // the VPN is started by the system (Always-on VPN): no activity involved
            Logs.add("app", "test: system start")
            ctx.startForegroundService(Intent(ctx, SimorghVpnService::class.java))
            waitFor("connected from a system start", 60000) { App.status.connected || App.status.errorCode != null }
            assertTrue("system start: ${App.status}", App.status.connected)
            assertTrue("traffic after a system start", fetch().contains(" 204"))

            // changing a routing setting while connected reconnects by itself
            val since = App.status.since
            Logs.add("app", "test: settings change while connected")
            main { App.setSetting("blockQuic", true) }
            waitFor("reconnected after a settings change", 60000) { App.status.connected && App.status.since != since }
            main { App.setSetting("blockQuic", false) }
            Thread.sleep(1500)
            waitFor("stable again", 60000) { App.status.connected && App.status.delay != 0 }

            // ---- a subscription served over HTTP: download, parse, merge, refresh
            val links = listOf(
                "vless://$uuid@nl1.example.com:443?security=tls&sni=nl1.example.com&type=ws&path=%2F#%F0%9F%87%B3%F0%9F%87%B1%20Amsterdam%2001",
                "trojan://secret@fi.example.com:443?sni=fi.example.com#Helsinki%20Trojan",
                "hy2://pw@jp.example.com:8443?sni=jp.example.com#%D8%AA%D9%88%DA%A9%DB%8C%D9%88%20Hysteria"
            )
            val body = android.util.Base64.encodeToString(links.joinToString("\n").toByteArray(), android.util.Base64.NO_WRAP)
            val http = java.net.ServerSocket(0, 8, java.net.InetAddress.getByName("127.0.0.1"))
            var served = 0
            val serverThread = Thread {
                try {
                    while (true) {
                        http.accept().use { sock ->
                            val reader = sock.getInputStream().bufferedReader()
                            while (true) { val line = reader.readLine() ?: break; if (line.isEmpty()) break }
                            served++
                            val title = android.util.Base64.encodeToString("اشتراک آزمایشی".toByteArray(), android.util.Base64.NO_WRAP)
                            val head = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nsubscription-userinfo: upload=1073741824; download=5368709120; total=53687091200; expire=1924992000\r\nprofile-title: base64:$title\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n"
                            sock.getOutputStream().write((head + body).toByteArray())
                            sock.getOutputStream().flush()
                        }
                    }
                } catch (_: Exception) {
                }
            }.apply { isDaemon = true; start() }
            val subUrl = "http://127.0.0.1:${http.localPort}/sub"
            val added = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.addSub(subUrl, "") }
            assertTrue("subscription added: ${added.code} ${added.detail}", added.ok)
            assertEquals("configs from the subscription", 3, added.count)
            assertEquals("subscription title from the header", "اشتراک آزمایشی", App.subs.single().name)
            assertEquals("traffic quota from the header", 53687091200L, App.subs.single().total)
            assertEquals("countries of the new configs", listOf("NL", "FI", "JP"), App.profiles.filter { it.subId != null }.map { it.country })
            assertEquals("cores chosen for them", listOf("xray", "xray", "singbox"), App.profiles.filter { it.subId != null }.map { it.core })
            val idsBefore = App.profiles.map { it.id }
            val upd = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.updateSubs(null) }
            assertEquals("subscription refreshed", Pair(1, 0), upd)
            assertEquals("ids are stable across a refresh", idsBefore, App.profiles.map { it.id })
            assertTrue("subscription was fetched twice", served >= 2)
            assertEquals("still connected to the manual config", p.id, App.status.profileId)
            http.close()
            serverThread.interrupt()

            // ---- every screen, while connected
            Logs.add("app", "test: screens")
            main { Nav.go("locations") }; screenshot("04-locations")
            main { Ui.profileSheet = p.id }; screenshot("04b-config-actions")
            main { Ui.profileSheetMode = "qr" }; screenshot("04c-config-qr")
            main { Ui.profileSheet = null; Ui.profileSheetMode = ""; Ui.editId = App.profiles.first { it.name == "Amsterdam 01" }.id; Nav.open("edit") }; screenshot("04d-config-edit")
            main { Nav.back() }
            // field-by-field editing: a subscription config becomes a manual copy, a manual one changes in place
            val subCfg = App.profiles.first { it.name == "Helsinki Trojan" }
            val f1 = HashMap(App.editable(subCfg.id)!!)
            assertEquals("editor shows the stored values", listOf("fi.example.com", "443", "secret", "tls", "fi.example.com"), listOf(f1["address"], f1["port"], f1["password"], f1["tls.type"], f1["tls.sni"]))
            assertEquals("saving without changes does nothing", "SAME", runOnMain { App.editFields(subCfg.id, f1) }.code)
            f1["address"] = "198.51.100.20"; f1["port"] = "8443"; f1["transport.type"] = "ws"; f1["transport.path"] = "/edited"; f1["name"] = "Edited copy"
            val count = App.profiles.size
            assertEquals("a subscription config is saved as a copy", "COPIED", runOnMain { App.editFields(subCfg.id, f1) }.code)
            val copy = App.profiles.first { it.name == "Edited copy" }
            assertEquals("copy: one more config", count + 1, App.profiles.size)
            assertEquals("copy: fields", listOf("198.51.100.20", 8443, "Trojan · WS · TLS", null), listOf(copy.address, copy.port, copy.desc, copy.subId))
            assertEquals("the original is untouched", "fi.example.com", App.profiles.first { it.id == subCfg.id }.address)
            val f2 = HashMap(App.editable(copy.id)!!); f2["port"] = "0"
            assertTrue("an invalid port is rejected", !runOnMain { App.editFields(copy.id, f2) }.ok)
            f2["port"] = "2053"; f2["tls.type"] = "none"
            assertEquals("a manual config is changed in place", "", runOnMain { App.editFields(copy.id, f2) }.code)
            assertEquals("in place: same count, new values", listOf(count + 1, 2053, "Trojan · WS"), listOf(App.profiles.size, App.profile(copy.id)!!.port, App.profile(copy.id)!!.desc))
            assertTrue("the share link follows the edit", App.links(listOf(copy.id)).startsWith("trojan://secret@198.51.100.20:2053?"))
            main { App.delete(listOf(copy.id)) }
            main { Ui.showAdd() }; screenshot("05-add-sheet")
            main { Ui.addSheet = false }; Thread.sleep(600); main { Ui.showAdd("manual") }; screenshot("05b-add-manual")
            main { Ui.addSheet = false }; Thread.sleep(600); main { Ui.showAdd("sub") }; screenshot("05c-add-subscription")
            main { Ui.addSheet = false; Nav.go("subs") }; screenshot("06-subscriptions")
            main { Nav.go("settings") }; screenshot("07-settings")
            // coming back from a page must land on the same place in the list
            val w = ctx.resources.displayMetrics
            shell("input swipe ${w.widthPixels / 2} ${w.heightPixels * 7 / 10} ${w.widthPixels / 2} ${w.heightPixels * 2 / 10} 500"); Thread.sleep(1200)
            shell("input swipe ${w.widthPixels / 2} ${w.heightPixels * 7 / 10} ${w.widthPixels / 2} ${w.heightPixels * 2 / 10} 500"); Thread.sleep(1500)
            val at = Ui.settingsScroll
            assertTrue("settings scrolled: $at", at > 300)
            screenshot("07b-settings-scrolled")
            for (pg in listOf("dns", "appearance", "backup", "killswitch", "shortcuts", "conns", "routing")) {
                main { Nav.open(pg) }; Thread.sleep(500)
                if (pg in listOf("appearance", "backup", "conns", "killswitch")) screenshot("07c-$pg")
                Ui.settingsScroll = -1
                main { Nav.back() }
                // the list reports its position once it is drawn again; a slow emulator needs a moment
                run { val end = System.currentTimeMillis() + 8000; while (Ui.settingsScroll == -1 && System.currentTimeMillis() < end) Thread.sleep(100) }
                Thread.sleep(300)
                assertEquals("settings position after $pg", at, Ui.settingsScroll)
            }
            main { Nav.open("routing"); Nav.open("rules") }; Thread.sleep(500); main { Nav.back(); Nav.back() }; Thread.sleep(700)
            assertEquals("settings position after two pages", at, Ui.settingsScroll)
            main { Nav.open("split"); App.setSetting("splitMode", "exclude") }; Thread.sleep(2500); screenshot("08-split-apps")
            main { App.setSetting("splitMode", "off"); Nav.back(); Nav.open("routing") }; screenshot("09-routing")
            main { Nav.back(); Nav.open("advanced") }; screenshot("10-advanced")
            main { Nav.back(); Nav.open("dns") }; screenshot("11-dns")
            main { Nav.back(); Nav.open("usage") }; screenshot("12-usage")
            main { App.setSetting("logLevel", "info"); Nav.back(); Nav.open("logs") }; Thread.sleep(2500); screenshot("13-logs")
            main { App.setSetting("logLevel", "warning") }
            main { Nav.back(); Nav.open("about") }; screenshot("14-about")
            waitFor("still connected after the walk-through", 60000) { App.status.connected }
            main { Nav.go("home"); App.setSetting("theme", "light") }; screenshot("15-home-light")
            main { App.setSetting("language", "en") }; screenshot("16-home-light-english")
            main { Nav.go("settings") }; screenshot("17-settings-english")
            main { Nav.go("locations") }; screenshot("18-locations-english")
            main { App.setSettings(mapOf("theme" to "dark", "language" to "fa")); Nav.go("home") }

            // a small phone (360 x 640 dp): nothing may overlap or fall off the screen
            shell("wm size 720x1280"); shell("wm density 320")
            Thread.sleep(2500)
            screenshot("19-small-phone-home")
            main { Nav.go("locations") }; screenshot("20-small-phone-locations")
            main { Nav.go("settings"); Nav.open("usage") }; screenshot("21-small-phone-usage")
            main { Nav.go("home") }
            shell("wm size reset"); shell("wm density reset")
            Thread.sleep(2000)

            // a server that does not answer: the tunnel comes up, and the app says that nothing comes back
            val dead = App.profiles.first { it.name == "Amsterdam 01" }
            main { App.select(dead.id) }
            waitFor("switched to the dead server", 60000) { App.status.connected && App.status.profileId == dead.id }
            waitFor("dead server reported as \"server not responding\" (the device's internet is fine)", 90000) { App.health == "server" }
            assertTrue("no exit address for a dead server", App.status.ip.isEmpty())
            screenshot("22-server-not-responding")

            main { App.disconnect() }
            waitFor("disconnected at the end", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }

            // live health: a working server is "ok"; when the device loses its network the app says so, and recovers by itself
            val good = App.profiles.first { it.name == "Emulator Test" }
            main { App.connect(good.id) }
            waitFor("connected to the working server", 60000) { App.status.connected && App.status.delay > 0 }
            assertEquals("healthy while connected", "", App.health)
            shell("svc wifi disable"); shell("svc data disable")
            try {
                waitFor("loss of the device's network noticed while connected", 40000) { App.health == "offline" }
                screenshot("24-offline-while-connected")
                main { App.disconnect() }
                waitFor("disconnected while offline", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
                waitFor("offline shown while disconnected", 20000) { App.health == "offline" }
                screenshot("25-offline")
            } finally {
                shell("svc wifi enable"); shell("svc data enable")
            }
            waitFor("recovery noticed by itself", 120000) { App.health == "" && shell("sh /data/local/tmp/simorgh-fetch.sh").contains(" 204") }

            // ---- backup: restoring your own backup adds nothing; a file from the Windows app merges in and keeps this device's settings
            val backup = App.backupJson()
            val again = runOnMain { App.restoreBackup(backup) }
            assertEquals("own backup: nothing duplicated", listOf(true, 0, "0"), listOf(again.ok, again.count, again.detail))
            val fromPc = """{"app":"paradis","format":1,"platform":"windows","settings":{"mode":"proxy","blockAds":true,"splitMode":"exclude"},"subs":[{"id":"w1","url":"https://sub.example.org/pc","name":"From PC"}],"profiles":[{"raw":"trojan://pw@pc.example.org:443?sni=pc.example.org#PC%20One","favorite":true,"sub":""},{"raw":"ss://YWVzLTI1Ni1nY206cHc@s.example.org:8388#PC%20Sub","sub":"w1"}]}"""
            val merged = runOnMain { App.restoreBackup(fromPc) }
            assertEquals("backup from Windows merged", listOf(true, 2, "1"), listOf(merged.ok, merged.count, merged.detail))
            assertTrue("restored config and subscription", App.profiles.any { it.name == "PC One" && it.favorite } && App.subs.any { it.name == "From PC" && it.count == 1 })
            assertEquals("general settings restored, device-specific ones kept", listOf(true, "off", "vpn"), listOf(App.settings.b("blockAds"), App.settings.s("splitMode"), App.settings.s("mode")))
            assertTrue("a foreign file is refused", !runOnMain { App.restoreBackup("{\"app\":\"x\"}") }.ok)
            main { App.setSetting("blockAds", false); App.deleteSub(App.subs.first { it.name == "From PC" }.id); App.delete(App.profiles.filter { it.name == "PC One" }.map { it.id }) }

            // ---- "connect to the fastest": only one of these configs really works
            var bestOut: Outcome? = null
            main { App.connectBest(App.profiles.map { it.id }) { bestOut = it } }
            waitFor("fastest config found and connected", 150000) { bestOut != null }
            assertEquals("fastest: the working config was chosen", listOf(true, "Emulator Test"), listOf(bestOut!!.ok, bestOut!!.detail))
            assertTrue("fastest: connected with a measured latency", App.status.connected && bestOut!!.count > 0)
            main { Nav.go("locations") }; screenshot("26-fastest-row")

            // ---- speed test through the VPN (the sheet runs it by itself)
            main { Nav.go("home"); Ui.speedSheet = true }
            Thread.sleep(8500)
            screenshot("27-speed-test")
            main { Ui.speedSheet = false }
            val sp = Net.speedTest(App.status.port, 3000) { _, _, _ -> }
            assertTrue("speed test through the tunnel downloads data: ${sp.bytes} bytes\n" + Logs.tail("app", 8), sp.ok && sp.bytesPerSec > 0)

            // ---- quick settings tile and home-screen widget
            val tile = "${ctx.packageName}/${QuickTile::class.java.name}"
            shell("cmd statusbar add-tile $tile"); Thread.sleep(1500)
            shell("cmd statusbar click-tile $tile")
            waitFor("tile tap disconnects", 20000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
            shell("cmd statusbar click-tile $tile")
            waitFor("tile tap connects", 60000) { App.status.connected }
            ctx.sendBroadcast(Intent(ctx, ToggleWidget::class.java).setAction(ToggleWidget.ACTION_TOGGLE))
            waitFor("widget tap disconnects", 20000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
            ctx.sendBroadcast(Intent(ctx, ToggleWidget::class.java).setAction(ToggleWidget.ACTION_TOGGLE))
            waitFor("widget tap connects", 60000) { App.status.connected }
            main { App.disconnect() }
            waitFor("disconnected after the shortcuts", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }

            // ---- two-server chain: the second server is reached through the first one, with both cores
            val vm = android.util.Base64.encodeToString("""{"v":"2","ps":"Second Hop","add":"127.0.0.1","port":"18444","id":"$uuid","aid":"0","scy":"auto","net":"tcp","type":"none"}""".toByteArray(), android.util.Base64.NO_WRAP)
            val hop = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("vmess://$vm") }.firstId!!
            assertTrue("chain stored", runOnMain { App.setVia(hop, good.id) }.ok)
            assertEquals("chain shown in the list", "Emulator Test", App.profile(hop)!!.viaName)
            assertEquals("chain is part of a backup", 1, Regex("\"via\"").findAll(App.backupJson()).count())
            for (core in listOf("xray", "singbox")) {
                main { App.setSettings(mapOf("core" to core, "connNames" to (core == "xray"))); App.connect(hop) }
                waitFor("[chain/$core] connected", 60000) { App.status.connected && App.status.profileId == hop && App.status.core == core }
                val hops0 = Regex("accepted tcp:127\\.0\\.0\\.1:18444").findAll(Logs.tail("server", 800)).count()
                assertTrue("[chain/$core] traffic\n" + Logs.tail("core", 12), fetch().contains(" 204"))
                Thread.sleep(800)
                val hops1 = Regex("accepted tcp:127\\.0\\.0\\.1:18444").findAll(Logs.tail("server", 800)).count()
                assertTrue("[chain/$core] the first server was asked to reach the second one ($hops0 -> $hops1)", hops1 > hops0)
                // the connection list names the site and its route
                main { Nav.go("settings"); Nav.open("conns") }
                // sing-box only lists connections that are open at that moment: ask while traffic is flowing
                val traffic = Thread { repeat(5) { shell("sh /data/local/tmp/simorgh-fetch.sh") } }
                traffic.start()
                var rows = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.connections() }
                val until = System.currentTimeMillis() + 25000
                while (!rows.any { it.route == "proxy" } && System.currentTimeMillis() < until) { Thread.sleep(120); rows = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.connections() } }
                traffic.join(30000)
                Logs.add("app", "connections [$core]: " + rows.take(8).joinToString { "${it.host}:${it.port} ${it.route} x${it.n}" })
                assertTrue("[$core] connection list has entries through the VPN: ${rows.size}", rows.any { it.route == "proxy" })
                if (core == "xray") assertTrue("[$core] sites are shown by name", rows.any { it.host.any { c -> c in 'a'..'z' } })
                screenshot("28-connections-$core")
                if (core == "singbox") {
                    main { App.setConnLog(false) }
                    shell("sh /data/local/tmp/simorgh-fetch.sh")
                    assertEquals("recording off", 0, runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.connections() }.size)
                    screenshot("28c-connections-off")
                    main { App.setConnLog(true) }
                }
                main { Nav.go("home") }
            }
            waitFor("[chain] latency measured", 30000) { App.status.delay > 0 }
            main { App.disconnect() }
            waitFor("[chain] disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
            main { App.setSettings(mapOf("core" to "auto", "connNames" to false)); App.pings.remove(hop); App.ping(listOf(hop)) }
            waitFor("[chain] latency test finished", 60000) { !App.pingRunning }
            assertTrue("[chain] latency test goes through both: ${App.pings[hop]}", (App.pings[hop] ?: 0) > 0)
            main { Nav.go("locations") }; screenshot("29-chain-in-list")
            main { Ui.profileSheet = hop; Ui.profileSheetMode = "chain" }; screenshot("30-chain-picker")
            main { Ui.profileSheet = null; Ui.profileSheetMode = "" }
            assertTrue("chain removed", runOnMain { App.setVia(hop, "") }.ok && App.profile(hop)!!.via == null)
            main { App.delete(listOf(hop)) }

            // ---- sharing with other devices, and the leak test, with both cores
            for (core in listOf("xray", "singbox")) {
                val withPass = core == "singbox"
                main { App.setSettings(mapOf("core" to core)); App.setShare(true); App.setShareAuth(withPass); App.connect(p.id) }
                waitFor("[share/$core] connected with the shared door open", 60000) { App.status.connected && App.status.core == core && App.sharePort > 0 }
                Thread.sleep(1200)
                val addr = App.shareAddresses().firstOrNull() ?: "127.0.0.1"
                val port = App.sharePort
                fun via(auth: String?): Int = try {
                    val c = java.net.URL("http://www.gstatic.com/generate_204").openConnection(java.net.Proxy(java.net.Proxy.Type.HTTP, java.net.InetSocketAddress(addr, port))) as java.net.HttpURLConnection
                    c.connectTimeout = 8000; c.readTimeout = 8000
                    if (auth != null) c.setRequestProperty("Proxy-Authorization", "Basic " + android.util.Base64.encodeToString(auth.toByteArray(), android.util.Base64.NO_WRAP))
                    val code = c.responseCode; c.disconnect(); code
                } catch (e: Throwable) { Logs.add("app", "share request: $e"); -1 }
                val pass = App.settings.s("sharePass")
                val open = via(null); val right = if (withPass) via("paradis:$pass") else 204; val wrong = if (withPass) via("paradis:nope") else 407
                Logs.add("app", "share [$core] on $addr:$port -> without password $open, right $right, wrong $wrong; addresses ${App.shareAddresses()}")
                if (withPass) {
                    assertTrue("[share/$core] a password was made", Regex("^[a-z0-9]{8}$").matches(pass))
                    assertTrue("[share/$core] no password, no entry: $open", open != 204)
                    assertTrue("[share/$core] wrong password refused: $wrong", wrong != 204)
                    assertEquals("[share/$core] right password\n" + Logs.tail("core", 10), 204, right)
                } else assertEquals("[share/$core] another device reaches the internet through $addr:$port\n" + Logs.tail("core", 10), 204, open)
                val shared = com.simorgh.vpn.core.LinkParser.parseLink(App.shareLink(addr))
                assertEquals("[share/$core] QR link", listOf("socks", addr, port, if (withPass) "paradis" else ""), listOf(shared.s("protocol"), shared.s("address"), (shared["port"] as Number).toInt(), shared.s("username")))
                assertTrue("[share/$core] the phone's own apps still go through the VPN", fetch().contains(" 204"))
                main { Nav.go("settings"); Nav.open("share") }; screenshot("32-share-$core")
                // leak test: here the "server" is this very device, so the address seen from outside must be reported as the real one
                main { Nav.back(); Nav.open("leak"); App.runLeak() }
                Thread.sleep(400); screenshot("33-leak-running")
                waitFor("[leak/$core] finished", 60000) { !App.leak.running }
                if (((App.leak.result?.get("dns") as? Map<*, *>)?.get("servers") as? List<*>).isNullOrEmpty()) { main { App.runLeak() }; Thread.sleep(300); waitFor("[leak/$core] second run finished", 60000) { !App.leak.running } }
                val lr = App.leak.result
                Logs.add("app", "leak [$core]: " + (lr?.let { com.simorgh.vpn.core.Json.str(it) } ?: "null"))
                assertNotNull("[leak/$core] a result", lr)
                val lip = lr!!["ip"] as Map<*, *>; val ldns = lr["dns"] as Map<*, *>
                assertTrue("[leak/$core] the address seen through the tunnel was measured: $lip", lip["seen"].toString().isNotEmpty())
                assertEquals("[leak/$core] the real address was measured outside the tunnel and compared: $lip", "leak", lip["state"])
                assertTrue("[leak/$core] DNS resolvers found: $ldns", (ldns["servers"] as List<*>).isNotEmpty())
                screenshot("33-leak-$core")
                main { Nav.go("home"); App.disconnect() }
                waitFor("[share/$core] disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
                assertEquals("[share/$core] door closed", 0, App.sharePort)
            }
            main { App.setShare(false); App.setShareAuth(false); App.setSettings(mapOf("core" to "auto")); App.clearLeak() }
            main { Nav.go("settings"); Nav.open("leak") }; screenshot("33b-leak-needs-connection"); main { Nav.go("home") }

            // ---- the globe: a finger turns it, a tap on a country's dot opens its card, the card connects to the fastest config there
            run {
                val nl = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("vless://$uuid@127.0.0.1:$serverPort?type=ws&path=%2Fws#Netherlands%20A\nvless://$uuid@127.0.0.1:$serverPort?type=ws&path=%2Fws&host=b.example.com#Netherlands%20B\ntrojan://x@192.0.2.9:443#Japan%20X") }
                assertEquals("globe configs imported", 3, nl.added)
                main { App.select(p.id); Nav.go("home") }
                Thread.sleep(2500)
                val lon0 = Ui.mapLon
                val dm = ctx.resources.displayMetrics
                val y = (dm.heightPixels * 0.30f).toInt()
                shell("input swipe ${(dm.widthPixels * 0.75f).toInt()} $y ${(dm.widthPixels * 0.30f).toInt()} $y 500")
                Thread.sleep(900)
                assertTrue("the globe turns with the finger ($lon0 -> ${Ui.mapLon})", Ui.mapLon - lon0 > 15f)
                assertEquals("turning is not a tap", null, Ui.mapPicked)
                screenshot("34-globe-turned")
                val held = Ui.mapLon
                Thread.sleep(2500)
                assertTrue("the globe stays where it was left", kotlin.math.abs(Ui.mapLon - held) < 1f)
                // bring it back and tap the dot of the Netherlands
                shell("input swipe ${(dm.widthPixels * 0.30f).toInt()} $y ${(dm.widthPixels * 0.75f).toInt()} $y 500")
                Thread.sleep(900)
                val dot = Ui.mapLocate?.invoke("NL")
                assertNotNull("the Netherlands is on the visible side", dot)
                shell("input tap ${dot!!.x.toInt()} ${dot.y.toInt()}")
                waitFor("the country card opens", 5000) { Ui.mapPicked == "NL" }
                screenshot("35-globe-country-card")
                assertTrue("several configs in the Netherlands share one dot", App.profiles.count { it.country == "NL" } >= 2)
                // the card's button: connect to the fastest config of that country
                val ids = App.profiles.filter { it.country == "NL" }.map { it.id }
                val outcome = java.util.concurrent.atomic.AtomicReference<Outcome?>(null)
                main { App.connectBest(ids) { outcome.set(it) } }
                waitFor("fastest config of the country connected", 120000) { outcome.get() != null }
                val oc = outcome.get()!!
                assertTrue("connected to a config in the Netherlands: ${oc.code} ${App.status}", oc.ok && App.status.connected && App.profile(App.status.profileId ?: "")?.country == "NL")
                Thread.sleep(1500); screenshot("36-globe-connected-country")
                // a tap on empty space closes the card
                main { App.disconnect() }
                waitFor("globe: disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
                main { App.delete(App.profiles.filter { it.name.startsWith("Netherlands") || it.name.startsWith("Japan") }.map { it.id }); App.select(p.id) }
            }

            // ---- a Clash config
            val clash = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("proxies:\n  - {name: Clash One, type: trojan, server: c1.example.com, port: 443, password: x}\n  - name: Clash Two\n    type: hysteria2\n    server: c2.example.com\n    port: 8443\n    password: y\n") }
            assertEquals("Clash configs imported", 2, clash.added)
            main { App.delete(App.profiles.filter { it.name.startsWith("Clash ") }.map { it.id }) }

            // ---- WARP: the real Cloudflare service; it may refuse this network, so only its behaviour in the app is checked
            main { Nav.go("home"); Ui.warpSheet = true }; screenshot("31-warp")
            main { Ui.warpSheet = false }
            val warp = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.addWarp() }
            Logs.add("app", "WARP result: ok=${warp.ok} code=${warp.code} ${if (warp.ok) "ms=${warp.count}" else warp.detail}")
            if (warp.ok) {
                val w = App.profile(warp.detail)!!
                assertEquals("WARP config", listOf("WARP", "xray"), listOf(w.name, w.core))
                if (warp.count > 0) {
                    main { App.connect(w.id) }
                    waitFor("WARP connected", 60000) { App.status.connected && App.status.profileId == w.id }
                    assertTrue("traffic and DNS through WARP\n" + Logs.tail("core", 12), fetch().contains(" 204"))
                    Logs.add("app", "WARP traffic: ok")
                    main { App.disconnect() }
                    waitFor("WARP disconnected", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
                }
                main { App.select(good.id); App.delete(listOf(w.id)) }
            } else assertEquals("WARP_REGISTER", warp.code)

            // ---- automatic failover: connected to a manual config whose server is gone, the app moves to the working one
            val deadImp = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("vless://$uuid@127.0.0.1:9?type=ws&path=%2Fws#Dead%20Manual") }
            assertEquals(1, deadImp.added)
            main { App.connect(deadImp.firstId) }
            waitFor("connected to the dead config", 60000) { App.status.connected && App.status.profileId == deadImp.firstId }
            waitFor("failover to the working config of the same group", 150000) { App.status.connected && App.status.profileId == good.id && App.status.delay > 0 }
            assertTrue("traffic flows after the failover", fetch().contains(" 204"))
            main { App.disconnect() }
            waitFor("disconnected after the failover", 15000) { App.status.state == "disconnected" && SimorghVpnService.state == "idle" }
            main { App.delete(listOf(deadImp.firstId!!)) }

            // a config the core rejects: a clear error with the core's own message, and no half-open VPN
            val bad = runBlocking(kotlinx.coroutines.Dispatchers.Main) { App.importText("""{"remarks":"Broken","outbounds":[{"protocol":"vless","settings":{"address":"203.0.113.9","port":443,"id":"not-a-uuid"},"streamSettings":{"network":"nope"}}]}""") }
            assertEquals("broken JSON config is accepted as a custom config", 1, bad.added)
            main { App.connect(bad.firstId) }
            waitFor("start failure reported", 60000) { App.status.errorCode != null }
            assertEquals("error code", "START_FAILED", App.status.errorCode)
            assertEquals("service is not left running", "idle", SimorghVpnService.state)
            assertTrue("network still works after a failed start", shell("sh /data/local/tmp/simorgh-fetch.sh").contains(" 204"))
            main { Nav.go("home") }
            screenshot("23-start-error")
            main { App.delete(listOf(bad.firstId!!)) }
            assertNotNull(App.selected)
        }
    }
}
