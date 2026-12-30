package com.simorgh.vpn

import android.content.Context
import android.net.ConnectivityManager
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL

/** Blocking network helpers. Call them from a background dispatcher. */
object Net {
    class Response(val status: Int, val headers: Map<String, String>, val body: String, val ms: Long)

    fun freePort(): Int = try {
        ServerSocket(0).use { it.localPort }
    } catch (e: Exception) {
        20000 + (Math.random() * 20000).toInt()
    }

    /** GET through the local HTTP proxy port of a core (0 = direct). Follows redirects. */
    fun http(url: String, proxyPort: Int = 0, timeoutMs: Int = 8000, headers: Map<String, String> = emptyMap(), body: String? = null): Response {
        val t0 = System.nanoTime()
        var conn: HttpURLConnection? = null
        try {
            var target = URL(url)
            var redirects = 0
            while (true) {
                val proxy = if (proxyPort > 0) Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", proxyPort)) else Proxy.NO_PROXY
                val c = target.openConnection(proxy) as HttpURLConnection
                conn = c
                c.connectTimeout = timeoutMs
                c.readTimeout = timeoutMs
                c.instanceFollowRedirects = false
                c.useCaches = false
                c.setRequestProperty("Connection", "close")
                for ((k, v) in headers) c.setRequestProperty(k, v)
                if (body != null) { c.requestMethod = "POST"; c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
                val code = c.responseCode
                val loc = c.getHeaderField("Location")
                if (code in 300..399 && loc != null && redirects < 5) {
                    c.disconnect()
                    target = URL(target, loc)
                    redirects++
                    continue
                }
                val h = HashMap<String, String>()
                for ((k, v) in c.headerFields) if (k != null && v != null && v.isNotEmpty()) h[k.lowercase()] = v.joinToString(", ")
                val stream = if (code >= 400) c.errorStream else c.inputStream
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
                return Response(code, h, out.toString("UTF-8"), maxOf(1L, (System.nanoTime() - t0) / 1_000_000))
            }
        } finally {
            try { conn?.disconnect() } catch (_: Exception) { }
        }
    }

    /** Time of an HTTP round trip through a proxy port, or -1. */
    fun measure(port: Int, url: String, timeoutMs: Int): Int = try {
        val r = http(url, port, timeoutMs)
        if (r.status in 200..399) r.ms.toInt() else -1
    } catch (e: Throwable) {
        -1
    }

    /**
     * Latency through a proxy port. Some servers cannot reach a particular test address (or cannot
     * resolve names the way the core asks them to), so a working server is not called dead after one
     * failed address: an HTTPS address and finally a plain IP address (no DNS involved) are tried as well.
     */
    fun probe(port: Int, url: String, thorough: Boolean): Int {
        val first = measure(port, url, if (thorough) 7000 else 6000)
        if (first > 0) return first
        for (alt in (if (thorough) listOf("https://www.google.com/generate_204", "http://cp.cloudflare.com/generate_204", "https://8.8.8.8/") else listOf("https://www.google.com/generate_204", "https://8.8.8.8/"))) {
            if (alt == url) continue
            val ms = measure(port, alt, 4500)
            if (ms > 0) return ms
        }
        return -1
    }

    /** One quick round trip through a proxy port, with a second address as a fallback. Used for live health checks. */
    fun quick(port: Int, url: String): Int {
        val a = measure(port, url, 4000)
        return if (a > 0) a else measure(port, "https://www.google.com/generate_204", 3500)
    }

    /**
     * Is the internet reachable without the VPN? The app's own sockets never enter the tunnel, so this
     * tests the device's real connection. Any one of a few well-known addresses (one of them inside Iran)
     * answering is enough; they are tried at the same time.
     */
    fun internetOk(extraHost: String = "", extraPort: Int = 0): Boolean {
        val targets = arrayListOf("1.1.1.1" to 443, "8.8.8.8" to 53, "9.9.9.9" to 53, "178.22.122.100" to 53)
        if (extraHost.isNotEmpty() && extraPort > 0) targets.add(extraHost to extraPort)
        val ok = java.util.concurrent.atomic.AtomicBoolean(false)
        val done = java.util.concurrent.CountDownLatch(targets.size)
        val any = java.util.concurrent.CountDownLatch(1)
        for ((h, p) in targets) Thread {
            try { if (tcpPing(h, p, 2500) > 0) { ok.set(true); any.countDown() } } finally { done.countDown(); if (done.count == 0L) any.countDown() }
        }.apply { isDaemon = true }.start()
        any.await(3500, java.util.concurrent.TimeUnit.MILLISECONDS)
        return ok.get()
    }

    class SpeedResult(val ok: Boolean, val bytesPerSec: Double, val bytes: Long)

    /**
     * Downloads for [durationMs] over three connections (through a proxy port, or directly when [port] is 0)
     * and reports the average rate after a short warm-up. [progress] gets (bytes per second, bytes so far, 0..1).
     */
    fun speedTest(port: Int, durationMs: Long, progress: (Double, Long, Float) -> Unit): SpeedResult {
        // several independent hosts: each connection starts with a different one and moves on when one refuses or runs out
        val sources = listOf("https://speed.cloudflare.com/__down?bytes=50000000", "https://cachefly.cachefly.net/100mb.test", "https://proof.ovh.net/files/100Mb.dat", "http://speedtest.tele2.net/100MB.zip")
        val bytes = java.util.concurrent.atomic.AtomicLong()
        val stop = java.util.concurrent.atomic.AtomicBoolean(false)
        val threads = (0 until 3).map { k ->
            Thread {
                var tries = 0
                while (!stop.get() && tries < 8) {
                    val u = sources[(k + tries) % sources.size]
                    tries++
                    var c: HttpURLConnection? = null
                    try {
                        val proxy = if (port > 0) Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", port)) else Proxy.NO_PROXY
                        c = URL(u).openConnection(proxy) as HttpURLConnection
                        c.connectTimeout = 6000; c.readTimeout = 6000; c.useCaches = false
                        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) Paradis")
                        val code = c.responseCode
                        if (code !in 200..299) { Logs.add("app", "speed test: HTTP $code from ${URL(u).host}"); continue }
                        c.inputStream.use { ins ->
                            val buf = ByteArray(65536)
                            while (!stop.get()) { val n = ins.read(buf); if (n < 0) break; bytes.addAndGet(n.toLong()) }
                        }
                    } catch (e: Throwable) {
                        if (!stop.get()) Logs.add("app", "speed test: ${URL(u).host}: ${e.javaClass.simpleName}")
                    } finally {
                        try { c?.disconnect() } catch (_: Throwable) { }
                    }
                }
            }.apply { isDaemon = true; start() }
        }
        val t0 = System.currentTimeMillis()
        val warm = 1500L
        var warmBytes = -1L
        fun rate(): Double {
            val el = System.currentTimeMillis() - t0
            return if (warmBytes >= 0 && el > warm + 400) (bytes.get() - warmBytes) / ((el - warm) / 1000.0) else bytes.get() / maxOf(0.3, el / 1000.0)
        }
        while (System.currentTimeMillis() - t0 < durationMs && threads.any { it.isAlive }) {
            try { Thread.sleep(250) } catch (e: InterruptedException) { break }
            val el = System.currentTimeMillis() - t0
            if (warmBytes < 0 && el >= warm) warmBytes = bytes.get()
            progress(rate(), bytes.get(), (el.toFloat() / durationMs).coerceIn(0f, 1f))
        }
        val result = SpeedResult(bytes.get() > 20000, rate(), bytes.get())
        stop.set(true)
        return result
    }

    fun tcpPing(host: String, port: Int, timeoutMs: Int): Int = try {
        val t0 = System.nanoTime()
        Socket().use { it.connect(InetSocketAddress(host, port), timeoutMs) }
        maxOf(1L, (System.nanoTime() - t0) / 1_000_000).toInt()
    } catch (e: Throwable) {
        -1
    }

    /** IPv4 DNS servers of the active network: an exec'd core has no Android resolver configuration of its own. */
    fun systemDns(ctx: Context): List<String> = try {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork
        val lp = if (net != null) cm.getLinkProperties(net) else null
        lp?.dnsServers?.filter { it is Inet4Address && !it.isLoopbackAddress }?.mapNotNull { it.hostAddress } ?: emptyList()
    } catch (e: Exception) {
        emptyList()
    }

    fun online(ctx: Context): Boolean = try {
        val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        cm.activeNetwork != null
    } catch (e: Exception) {
        true
    }
}
