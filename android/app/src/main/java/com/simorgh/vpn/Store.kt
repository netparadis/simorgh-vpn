package com.simorgh.vpn

import android.os.Handler
import android.os.Looper
import com.simorgh.vpn.core.JArr
import com.simorgh.vpn.core.JObj
import com.simorgh.vpn.core.Json
import com.simorgh.vpn.core.Settings
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.o
import com.simorgh.vpn.core.s
import java.io.File
import java.util.concurrent.Executors

/**
 * Persistent data (config.json): settings, configs and subscriptions. The file layout is the
 * one earlier versions wrote, so existing installations keep their data. Only touched from the main thread.
 */
class Store(private val file: File) {
    var settings: JObj = Settings.defaults()
    val profiles = ArrayList<JObj>()
    val subs = ArrayList<JObj>()
    var selectedId: String? = null
    /** Cloudflare WARP account (device key and what Cloudflare answered), so it is registered only once. */
    var warp: JObj? = null
    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var pending = false
    private val writer = Runnable { saveNow() }

    init {
        try {
            if (file.exists()) {
                val j = Json.parseObj(file.readText())
                j.o("settings")?.let { for ((k, v) in it) if (settings.containsKey(k) && v != null) settings[k] = v }
                for (p in j.a("profiles") ?: JArr()) {
                    @Suppress("UNCHECKED_CAST") val m = p as? JObj ?: continue
                    if (m.s("id").isNotEmpty() && m.s("protocol").isNotEmpty()) profiles.add(m)
                }
                for (x in j.a("subs") ?: JArr()) { @Suppress("UNCHECKED_CAST") (x as? JObj)?.let { subs.add(it) } }
                selectedId = j.s("selectedId").ifEmpty { null }
                warp = j.o("warp")
            }
        } catch (e: Exception) {
            Logs.add("app", "could not read saved data: ${e.message}")
        }
        settings["mode"] = "vpn"
        if (settings.s("directDns").let { it.isEmpty() || it == "local" }) settings["directDns"] = "auto"
    }

    fun find(id: String?): JObj? = if (id == null) null else profiles.firstOrNull { it.s("id") == id }

    fun save() {
        if (pending) return
        pending = true
        handler.postDelayed(writer, 400)
    }

    fun saveNow() {
        handler.removeCallbacks(writer)
        pending = false
        val text = try {
            Json.str(JObj().also {
                it["settings"] = settings; it["profiles"] = profiles; it["subs"] = subs; it["selectedId"] = selectedId; if (warp != null) it["warp"] = warp
            })
        } catch (e: Exception) {
            return
        }
        io.execute {
            try {
                val tmp = File(file.parentFile, file.name + ".tmp")
                tmp.writeText(text)
                if (!tmp.renameTo(file)) { file.writeText(text); tmp.delete() }
            } catch (e: Exception) {
                Logs.add("app", "save failed: ${e.message}")
            }
        }
    }
}
