package com.simorgh.vpn

import android.os.ParcelFileDescriptor
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Drives the real app on an emulator: imports a config through the UI layer, connects the
 * VPN with each core and checks that another app's (the shell's) traffic and DNS really
 * travel through the tunnel to a local Xray server.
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

    private fun eval(sc: ActivityScenario<MainActivity>, js: String): String {
        val latch = CountDownLatch(1)
        var out = ""
        sc.onActivity { a -> a.webView.evaluateJavascript(js) { r -> out = r ?: ""; latch.countDown() } }
        latch.await(15, TimeUnit.SECONDS)
        return out
    }

    /** Runs an async channel call in the page and returns its JSON result. */
    private fun invoke(sc: ActivityScenario<MainActivity>, expr: String, timeoutSec: Int = 70): JSONObject {
        eval(sc, "window.__t = null; ($expr).then(function (r) { window.__t = JSON.stringify(r === undefined ? null : r); }, function (e) { window.__t = JSON.stringify({ error: String(e && e.message || e) }); }); 1")
        val end = System.currentTimeMillis() + timeoutSec * 1000L
        while (System.currentTimeMillis() < end) {
            val r = eval(sc, "window.__t")
            if (r != "null" && r.isNotEmpty()) {
                val text = org.json.JSONTokener(r).nextValue() as String
                return if (text.startsWith("{")) JSONObject(text) else JSONObject().put("value", text)
            }
            Thread.sleep(400)
        }
        val dbg = eval(sc, "JSON.stringify({ t: typeof window.__t, st: window.__ui && window.__ui.state.status, err: window.__errors, native: JSON.parse(Native.vpnState()) })")
        throw AssertionError("timeout waiting for: $expr | page state: $dbg")
    }

    private fun screenshot(name: String) {
        try {
            val bmp = inst.uiAutomation.takeScreenshot() ?: return
            val dir = File(ctx.filesDir, "shots").apply { mkdirs() }
            FileOutputStream(File(dir, "$name.png")).use { bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        } catch (_: Throwable) {
        }
    }

    @After
    fun cleanup() {
        SimorghVpnService.stop(ctx)
        Cores.stop("server")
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
        shell("appops set ${ctx.packageName} ACTIVATE_VPN allow")
        Cores.prepareAssets(ctx)
        Cores.awaitAssets()
        assertTrue("geo assets extracted", File(Cores.geoDir(ctx), "geoip.dat").length() > 1000)
        assertTrue("xray binary runs", Cores.version(ctx, "xray").isNotEmpty())
        assertTrue("sing-box binary runs", Cores.version(ctx, "singbox").isNotEmpty())

        // local proxy server (same Xray binary, server config)
        val server = """{"log":{"loglevel":"info"},"inbounds":[{"listen":"127.0.0.1","port":$serverPort,"protocol":"vless","settings":{"clients":[{"id":"$uuid"}],"decryption":"none"},"streamSettings":{"network":"ws","wsSettings":{"path":"/ws"}}}],"outbounds":[{"protocol":"freedom"}]}"""
        val sp = Cores.start(ctx, "server", "xray", server)
        assertTrue("server started: " + Logs.tail("server", 5), Cores.waitForPort(sp, serverPort, 20000))
        val before = shell("sh /data/local/tmp/simorgh-fetch.sh")
        assertTrue("emulator has internet without VPN: $before", before.contains(" 204"))

        ActivityScenario.launch(MainActivity::class.java).use { sc ->
            val end = System.currentTimeMillis() + 40000
            while (System.currentTimeMillis() < end && eval(sc, "typeof window.api === 'object' && !!document.querySelector('#power') ? 1 : 0") != "1") Thread.sleep(500)
            assertEquals("UI loaded", "1", eval(sc, "typeof window.api === 'object' && !!document.querySelector('#power') ? 1 : 0"))
            assertEquals("no script errors", "0", eval(sc, "(window.__errors || []).length"))
            Thread.sleep(1500)
            screenshot("01-home-empty")

            val link = "vless://$uuid@127.0.0.1:$serverPort?type=ws&path=%2Fws#%F0%9F%87%A9%F0%9F%87%AA%20Emulator%20Test"
            invoke(sc, "window.api.invoke('data:reset')")
            val imp = invoke(sc, "window.api.invoke('import:text', ${JSONObject.quote(link)})")
            assertEquals("config imported: $imp", 1, imp.optInt("added"))
            val st = invoke(sc, "window.api.invoke('state:get')")
            assertEquals("android", st.getString("platform"))
            assertEquals("DE", st.getJSONArray("profiles").getJSONObject(0).getString("country"))
            invoke(sc, "window.api.invoke('settings:set', { bypassLan: true, bypassIran: true, logLevel: 'warning' })")

            for (core in listOf("xray", "singbox")) {
                invoke(sc, "window.api.invoke('settings:set', { core: '$core' })")
                val accepted0 = Regex(" accepted ").findAll(Logs.tail("server", 800)).count()
                val r = invoke(sc, "window.api.invoke('conn:connect')")
                assertTrue("[$core] connect: $r\n" + Logs.tail("core", 12), r.optBoolean("ok"))
                assertEquals("[$core] service state", "connected", SimorghVpnService.state)
                assertEquals("[$core] core in use", core, SimorghVpnService.core)
                Thread.sleep(1500)
                var out = ""
                for (i in 0 until 4) {
                    out = shell("sh /data/local/tmp/simorgh-fetch.sh")
                    if (out.contains(" 204")) break
                    Thread.sleep(1500)
                }
                assertTrue("[$core] other apps reach the internet through the VPN (with DNS): '$out'\n" + Logs.tail("core", 12), out.contains(" 204"))
                Thread.sleep(800)
                val accepted1 = Regex(" accepted ").findAll(Logs.tail("server", 800)).count()
                assertTrue("[$core] traffic passed through the proxy server ($accepted0 -> $accepted1)", accepted1 > accepted0)
                val vs = JSONObject(SimorghVpnService.stateJson())
                assertTrue("[$core] tunnel counters move: $vs", vs.getLong("up") > 0 && vs.getLong("down") > 0)
                Thread.sleep(2500)
                val status = JSONObject(org.json.JSONTokener(eval(sc, "JSON.stringify(window.__ui.state.status)")).nextValue() as String)
                assertEquals("[$core] UI shows connected", "connected", status.getString("state"))
                assertTrue("[$core] delay measured through the tunnel: $status", status.optInt("delay") > 0)
                screenshot("02-connected-$core")
                val d = invoke(sc, "window.api.invoke('conn:disconnect')")
                assertTrue("[$core] disconnect", d.optBoolean("ok"))
                Thread.sleep(1200)
                assertEquals("[$core] service stopped", "idle", SimorghVpnService.state)
                val after = shell("sh /data/local/tmp/simorgh-fetch.sh")
                assertTrue("[$core] network restored after disconnect: $after", after.contains(" 204"))
            }

            val usage = invoke(sc, "window.api.invoke('usage:get')")
            assertTrue("usage recorded: $usage", usage.getJSONObject("days").length() > 0)
            val ping = invoke(sc, "window.api.invoke('ping:run', null).then(function () { return window.api.invoke('state:get'); })", 60)
            assertTrue("latency test through a temporary core: " + ping.getJSONArray("profiles"), ping.getJSONArray("profiles").getJSONObject(0).optInt("ping") > 0)
            eval(sc, "window.__ui.go('locations')"); Thread.sleep(1200); screenshot("03-locations")
            eval(sc, "window.__ui.go('usage')"); Thread.sleep(1200); screenshot("04-usage")
            eval(sc, "window.__ui.go('settings')"); Thread.sleep(1200); screenshot("05-settings")
            eval(sc, "window.__ui.openSub('split')"); Thread.sleep(2500); screenshot("06-split-apps")
            assertEquals("no script errors at the end: " + eval(sc, "JSON.stringify(window.__errors || [])"), "0", eval(sc, "(window.__errors || []).length"))
        }
    }
}
