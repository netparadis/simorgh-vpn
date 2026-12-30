package com.simorgh.vpn

import android.content.Context
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Runs the proxy cores. Xray and sing-box are shipped as executables inside the APK's
 * native library directory (libxray.so / libsingbox.so) and started as child processes.
 */
object Cores {
    private val running = ConcurrentHashMap<String, Process>()
    private val geoReady = CountDownLatch(1)

    fun geoDir(ctx: Context): File = File(ctx.filesDir, "geo")
    fun runDir(ctx: Context): File = File(ctx.filesDir, "run").apply { mkdirs() }
    fun dataDir(ctx: Context): File = File(ctx.filesDir, "data").apply { mkdirs() }

    private fun binary(ctx: Context, core: String): String {
        val name = if (core == "xray") "libxray.so" else "libsingbox.so"
        return File(ctx.applicationInfo.nativeLibraryDir, name).absolutePath
    }

    /** Copies geoip/geosite/rule-set files from the APK assets to app storage (once per app version). */
    fun prepareAssets(ctx: Context) {
        Thread {
            try {
                val dir = geoDir(ctx)
                val marker = File(dir, ".version")
                val ver = ctx.packageManager.getPackageInfo(ctx.packageName, 0).let {
                    if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode.toString() else @Suppress("DEPRECATION") it.versionCode.toString()
                } + "-" + File(ctx.applicationInfo.sourceDir).lastModified()
                if (!marker.exists() || marker.readText() != ver) {
                    copyAssetDir(ctx, "geo", dir)
                    marker.writeText(ver)
                }
            } catch (e: Exception) {
                Logs.add("app", "asset copy failed: ${e.message}")
            } finally {
                geoReady.countDown()
            }
        }.start()
    }

    fun awaitAssets() {
        geoReady.await(60, TimeUnit.SECONDS)
    }

    private fun copyAssetDir(ctx: Context, assetPath: String, target: File) {
        val children = ctx.assets.list(assetPath) ?: return
        if (children.isEmpty()) {
            target.parentFile?.mkdirs()
            ctx.assets.open(assetPath).use { input -> target.outputStream().use { input.copyTo(it) } }
            return
        }
        target.mkdirs()
        for (c in children) copyAssetDir(ctx, "$assetPath/$c", File(target, c))
    }

    /** Starts a core with the given JSON config. [onLine] sees every line first and decides whether it is kept. Output goes to [Logs] under the source name [tag]. */
    fun start(ctx: Context, tag: String, core: String, config: String, onLine: ((String) -> Boolean)? = null): Process {
        stop(tag)
        awaitAssets()
        val run = runDir(ctx)
        val cfg = File(run, "$tag.json")
        cfg.writeText(config)
        val cmd = if (core == "xray") listOf(binary(ctx, core), "run", "-c", cfg.absolutePath)
        else listOf(binary(ctx, core), "run", "-c", cfg.absolutePath, "-D", run.absolutePath, "--disable-color")
        val pb = ProcessBuilder(cmd).directory(run).redirectErrorStream(true)
        pb.environment()["XRAY_LOCATION_ASSET"] = geoDir(ctx).absolutePath
        pb.environment()["HOME"] = run.absolutePath
        val p = pb.start()
        running[tag] = p
        Thread {
            try {
                p.inputStream.bufferedReader().forEachLine { if (onLine == null || onLine(it)) Logs.add(tag, it) }
            } catch (_: Exception) {
            }
        }.apply { isDaemon = true }.start()
        return p
    }

    fun stop(tag: String) {
        val p = running.remove(tag) ?: return
        try {
            p.destroy()
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                if (!p.waitFor(1500, TimeUnit.MILLISECONDS)) p.destroyForcibly()
            }
        } catch (_: Exception) {
        }
    }

    fun isAlive(p: Process): Boolean = try {
        p.exitValue(); false
    } catch (_: IllegalThreadStateException) {
        true
    }

    fun portOpen(port: Int, timeoutMs: Int = 300): Boolean = try {
        Socket().use { it.connect(InetSocketAddress("127.0.0.1", port), timeoutMs) }
        true
    } catch (_: Exception) {
        false
    }

    /** Waits until something listens on 127.0.0.1:[port] or the process dies. */
    fun waitForPort(p: Process, port: Int, timeoutMs: Long): Boolean {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            if (!isAlive(p)) return false
            if (portOpen(port)) return true
            Thread.sleep(120)
        }
        return false
    }

    fun version(ctx: Context, core: String): String = try {
        val p = ProcessBuilder(listOf(binary(ctx, core), "version")).redirectErrorStream(true).start()
        val out = p.inputStream.bufferedReader().readText()
        p.waitFor()
        Regex("(?:Xray|version)\\s+v?(\\d+\\.\\d+\\.\\d+[\\w.-]*)", RegexOption.IGNORE_CASE).find(out)?.groupValues?.get(1) ?: ""
    } catch (e: Exception) {
        ""
    }
}
