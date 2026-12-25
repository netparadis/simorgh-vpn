package com.simorgh.vpn

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.ConnectivityManager
import android.net.Uri
import android.net.VpnService
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.util.concurrent.Executors

/**
 * The object exposed to the WebView as `Native`. Everything the shared JavaScript layer
 * cannot do by itself (files, sockets, processes, the VPN) goes through here.
 * Asynchronous calls take an id and answer through window.__nativeCb(id, json).
 */
class NativeBridge(private val activity: MainActivity) {
    private val ctx: Context = activity.applicationContext
    private val pool = Executors.newFixedThreadPool(12)
    @Volatile private var versions: JSONObject = JSONObject()

    init {
        pool.execute {
            Cores.awaitAssets()
            versions = JSONObject().put("xray", Cores.version(ctx, "xray")).put("singbox", Cores.version(ctx, "singbox"))
        }
    }

    private fun reply(id: Int, obj: Any) = activity.callback(id, obj.toString())

    // ---------- info / storage ----------
    @JavascriptInterface
    fun info(): String {
        val dns = JSONArray()
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val net = cm.activeNetwork
            val lp = if (net != null) cm.getLinkProperties(net) else null
            lp?.dnsServers?.filter { it is Inet4Address && !it.isLoopbackAddress }?.forEach { dns.put(it.hostAddress) }
        } catch (_: Exception) {
        }
        val pi = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        return JSONObject()
            .put("version", pi.versionName ?: "")
            .put("sdk", android.os.Build.VERSION.SDK_INT)
            .put("dataDir", Cores.dataDir(ctx).absolutePath)
            .put("geoDir", Cores.geoDir(ctx).absolutePath)
            .put("dns", dns)
            .put("vpnPrepared", VpnService.prepare(ctx) == null)
            .put("versions", versions)
            .toString()
    }

    private fun dataFile(name: String): File = File(Cores.dataDir(ctx), File(name).name)

    @JavascriptInterface
    fun readFile(name: String): String = try {
        val f = dataFile(name)
        if (f.exists()) f.readText() else ""
    } catch (e: Exception) {
        ""
    }

    @JavascriptInterface
    fun writeFile(name: String, text: String) {
        try {
            val f = dataFile(name)
            val tmp = File(f.parentFile, f.name + ".tmp")
            tmp.writeText(text)
            if (!tmp.renameTo(f)) { f.writeText(text); tmp.delete() }
        } catch (e: Exception) {
            Logs.add("app", "write ${name} failed: ${e.message}")
        }
    }

    @JavascriptInterface
    fun exists(path: String): Boolean = try {
        File(path).exists()
    } catch (e: Exception) {
        false
    }

    @JavascriptInterface
    fun freePort(): Int = try {
        ServerSocket(0).use { it.localPort }
    } catch (e: Exception) {
        20000 + (Math.random() * 20000).toInt()
    }

    // ---------- network ----------
    @JavascriptInterface
    fun http(id: Int, url: String, proxyPort: Int, headersJson: String, timeoutMs: Int) {
        pool.execute {
            var conn: HttpURLConnection? = null
            try {
                var target = URL(url)
                var redirects = 0
                while (true) {
                    val proxy = if (proxyPort > 0) Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", proxyPort)) else Proxy.NO_PROXY
                    conn = target.openConnection(proxy) as HttpURLConnection
                    conn.connectTimeout = timeoutMs
                    conn.readTimeout = timeoutMs
                    conn.instanceFollowRedirects = false
                    conn.useCaches = false
                    conn.setRequestProperty("Connection", "close")
                    val h = JSONObject(if (headersJson.isEmpty()) "{}" else headersJson)
                    for (k in h.keys()) conn.setRequestProperty(k, h.getString(k))
                    val code = conn.responseCode
                    val loc = conn.getHeaderField("Location")
                    if (code in 300..399 && loc != null && redirects < 5) {
                        conn.disconnect()
                        target = URL(target, loc)
                        redirects++
                        continue
                    }
                    val headers = JSONObject()
                    for ((k, v) in conn.headerFields) if (k != null && v.isNotEmpty()) headers.put(k.lowercase(), v.joinToString(", "))
                    val stream = if (code >= 400) conn.errorStream else conn.inputStream
                    val out = ByteArrayOutputStream()
                    if (stream != null) {
                        val buf = ByteArray(16384)
                        while (true) {
                            val n = stream.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            if (out.size() > 8 * 1024 * 1024) throw IllegalStateException("response too large")
                        }
                        stream.close()
                    }
                    reply(id, JSONObject().put("status", code).put("headers", headers).put("body", out.toString("UTF-8")))
                    break
                }
            } catch (e: Throwable) {
                reply(id, JSONObject().put("error", e.message ?: e.toString()))
            } finally {
                try { conn?.disconnect() } catch (_: Exception) { }
            }
        }
    }

    @JavascriptInterface
    fun tcpPing(id: Int, host: String, port: Int, timeoutMs: Int) {
        pool.execute {
            var ms = -1L
            try {
                val t0 = System.nanoTime()
                Socket().use { it.connect(InetSocketAddress(host, port), timeoutMs) }
                ms = maxOf(1L, (System.nanoTime() - t0) / 1_000_000)
            } catch (_: Throwable) {
            }
            reply(id, JSONObject().put("ms", ms))
        }
    }

    // ---------- VPN / cores ----------
    @JavascriptInterface
    fun startVpn(json: String) {
        activity.runOnUiThread { activity.requestVpn(json) }
    }

    @JavascriptInterface
    fun stopVpn() {
        SimorghVpnService.stop(ctx)
    }

    @JavascriptInterface
    fun vpnState(): String = SimorghVpnService.stateJson()

    @JavascriptInterface
    fun startCore(tag: String, core: String, config: String): Boolean = try {
        Cores.start(ctx, tag, core, config)
        true
    } catch (e: Throwable) {
        Logs.add("app", "start $tag failed: $e")
        false
    }

    @JavascriptInterface
    fun stopCore(tag: String) {
        pool.execute { Cores.stop(tag) }
    }

    @JavascriptInterface
    fun logs(): String = Logs.toJson()

    @JavascriptInterface
    fun clearLogs() = Logs.clear()

    // ---------- system ----------
    @JavascriptInterface
    fun clipRead(): String = try {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip
        if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(ctx).toString() else ""
    } catch (e: Throwable) {
        ""
    }

    @JavascriptInterface
    fun clipWrite(text: String) {
        activity.runOnUiThread {
            try {
                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Simorgh", text))
            } catch (_: Throwable) {
            }
        }
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun openVpnSettings() {
        try {
            activity.startActivity(Intent(Settings.ACTION_VPN_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun shareText(title: String, text: String) {
        try {
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text)
            activity.startActivity(Intent.createChooser(send, title))
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun listApps(id: Int) {
        pool.execute {
            val arr = JSONArray()
            try {
                val pm = ctx.packageManager
                for (ai in pm.getInstalledApplications(0)) {
                    if (ai.packageName == ctx.packageName) continue
                    val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0
                    if (system && pm.getLaunchIntentForPackage(ai.packageName) == null) continue
                    arr.put(JSONObject().put("pkg", ai.packageName).put("name", pm.getApplicationLabel(ai).toString()).put("system", if (system) 1 else 0))
                }
            } catch (e: Throwable) {
                Logs.add("app", "list apps failed: ${e.message}")
            }
            reply(id, arr)
        }
    }

    @JavascriptInterface
    fun scanQr(id: Int) {
        activity.runOnUiThread { activity.scanQr(id) }
    }
}
