package com.simorgh.vpn

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.VpnService
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import com.simorgh.vpn.core.ConnLog
import com.simorgh.vpn.core.CoreSelect
import com.simorgh.vpn.core.Geo
import com.simorgh.vpn.core.JArr
import com.simorgh.vpn.core.JObj
import com.simorgh.vpn.core.Json
import com.simorgh.vpn.core.LinkBuilder
import com.simorgh.vpn.core.LinkParser
import com.simorgh.vpn.core.Settings
import com.simorgh.vpn.core.SingboxConfig
import com.simorgh.vpn.core.UsageStore
import com.simorgh.vpn.core.Warp
import com.simorgh.vpn.core.XrayConfig
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.i
import com.simorgh.vpn.core.jobj
import com.simorgh.vpn.core.l
import com.simorgh.vpn.core.o
import com.simorgh.vpn.core.s
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URI

/** What the screens show for one config. Immutable; rebuilt when the stored data changes. */
class ProfileView(
    val id: String, val name: String, val rawName: String, val protocol: String, val address: String, val port: Int,
    val desc: String, val subId: String?, val favorite: Boolean, val country: String?, val core: String?,
    val supported: Boolean, val insecure: Boolean,
    /** id and name of the first server of its chain; the name is null when that server was deleted */
    val via: String? = null, val viaName: String? = null
)

class SubView(
    val id: String, val name: String, val url: String, val count: Int, val updatedAt: Long,
    val used: Long, val total: Long, val expire: Long, val error: String?, val webUrl: String
)

data class Status(
    val state: String = "disconnected", val profileId: String? = null, val core: String? = null, val since: Long = 0,
    val errorCode: String? = null, val errorDetail: String = "", val port: Int = 0, val stage: String = "",
    val fallback: Boolean = false, val delay: Int = 0, val ip: String = "", val ipCountry: String = "", val ipCity: String = "", val isp: String = ""
) {
    val connected: Boolean get() = state == "connected"
    val busy: Boolean get() = state == "connecting" || state == "disconnecting"
}

class Speed(val up: Double = 0.0, val down: Double = 0.0, val totalUp: Long = 0, val totalDown: Long = 0, val upHistory: FloatArray = FloatArray(0), val downHistory: FloatArray = FloatArray(0))

class ImportResult(val added: Int = 0, val dup: Int = 0, val errors: Int = 0, val firstId: String? = null, val subscriptionUrl: String? = null, val firstError: String = "")
class Outcome(val ok: Boolean, val code: String = "", val detail: String = "", val count: Int = 0)
class ClipPeek(val kind: String, val count: Int = 0, val name: String = "", val desc: String = "", val country: String? = null, val url: String = "")
/** [hidden]: a system component without a launcher icon; listed only when the user asks for system apps. */
class AppEntry(val pkg: String, val name: String, val system: Boolean, val hidden: Boolean)

/**
 * The app's single source of truth. It lives as long as the process does, so the VPN keeps
 * being tracked (traffic, usage history) while no screen is open. All state is changed on the
 * main thread; slow work runs on background dispatchers.
 */
object App {
    private val UDP_ONLY = listOf("hysteria2", "tuic", "wireguard")
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    @Volatile private var inited = false

    lateinit var ctx: Context
        private set
    lateinit var store: Store
        private set
    lateinit var usage: UsageStore
        private set

    // ---- observable state ----
    var settings by mutableStateOf(Settings.defaults())
        private set
    var profiles by mutableStateOf<List<ProfileView>>(emptyList())
        private set
    var subs by mutableStateOf<List<SubView>>(emptyList())
        private set
    var selectedId by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf(Status())
        private set
    var speed by mutableStateOf(Speed())
        private set
    /** Latency per config id: >0 ms, -1 failed, -2 unsupported. Absent = never tested. */
    val pings = mutableStateMapOf<String, Int>()
    var pinging by mutableStateOf<Set<String>>(emptySet())
        private set
    var pingRunning by mutableStateOf(false)
        private set
    var subsUpdating by mutableStateOf<Set<String>>(emptySet())
        private set
    var versions by mutableStateOf(Pair("", ""))
        private set
    /** Changes whenever the usage history grows, so the report can refresh itself. */
    var usageVersion by mutableStateOf(0)
        private set

    /**
     * Live connection health: "" (fine or not known yet), "offline" (this device has no working internet),
     * "server" (the internet works but nothing comes back through the VPN server).
     */
    var health by mutableStateOf("")
        private set

    /** Set by the visible activity: shows the system VPN consent dialog and returns the answer. */
    @Volatile var vpnPermission: (suspend () -> Boolean)? = null

    val lang: String get() = settings.s("language", "fa")
    val appVersion: String by lazy { try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "" } catch (e: Exception) { "" } }

    fun init(context: Context) {
        if (inited) return
        synchronized(this) {
            if (inited) return
            ctx = context.applicationContext
            val t0 = System.currentTimeMillis()
            try { Geo.init(ctx.assets.open("map/countries.json").bufferedReader().use { it.readText() }) } catch (e: Exception) { Logs.add("app", "countries: ${e.message}") }
            store = Store(File(Cores.dataDir(ctx), "config.json"))
            usage = UsageStore(File(Cores.dataDir(ctx), "usage.json"))
            Cores.prepareAssets(ctx)
            SimorghVpnService.listener = { ev -> handler.post { onVpnEvent(ev) } }
            inited = true
            settings = JObj(store.settings)
            for (p in store.profiles) if (p.containsKey("ping") && p["ping"] != null) pings[p.s("id")] = p.i("ping")
            fillCountries(store.profiles, false)
            refresh()
            Logs.add("app", "started in ${System.currentTimeMillis() - t0} ms, ${store.profiles.size} configs")
            scope.launch(Dispatchers.IO) {
                Cores.awaitAssets()
                val v = Pair(Cores.version(ctx, "xray"), Cores.version(ctx, "singbox"))
                withContext(Dispatchers.Main) { versions = v }
            }
            syncFromService()
            scope.launch { delay(1500); autoUpdateSubs() }
            startHealth()
            // keep the Quick Settings tile and home-screen widgets in step with the connection
            scope.launch {
                snapshotFlow { listOf(status.state, selectedId ?: "", lang, profiles.size.toString()) }.collect {
                    QuickTile.refresh(ctx)
                    ToggleWidget.refresh(ctx)
                }
            }
        }
    }

    // ---------------------------------------------------------------- data
    private fun frontOf(p: JObj): JObj? = p.s("via").let { if (it.isEmpty()) null else store.find(it) }

    private fun view(p: JObj): ProfileView {
        val front = frontOf(p)
        var core: String? = null
        var supported = true
        try { core = CoreSelect.resolve(p, store.settings, front).core } catch (e: Exception) { supported = false }
        return ProfileView(
            id = p.s("id"), name = Geo.cleanName(p.s("name")), rawName = p.s("name"), protocol = p.s("protocol"), address = p.s("address"), port = p.i("port"),
            desc = LinkParser.describe(p), subId = p.s("subId").ifEmpty { null }, favorite = p.b("favorite"), country = p.s("country").ifEmpty { null }, core = core,
            supported = supported, insecure = p.s("protocol") != "custom" && XrayConfig.needsRelay(p),
            via = p.s("via").ifEmpty { null }, viaName = front?.let { Geo.cleanName(it.s("name")) }
        )
    }

    private fun subView(x: JObj): SubView {
        val info = x.o("info")
        return SubView(
            id = x.s("id"), name = x.s("name").ifEmpty { "Subscription" }, url = x.s("url"), count = x.i("count"), updatedAt = x.l("updatedAt"),
            used = (info?.l("upload") ?: 0) + (info?.l("download") ?: 0), total = info?.l("total") ?: 0, expire = info?.l("expire") ?: 0,
            error = x.s("error").ifEmpty { null }, webUrl = x.s("webUrl")
        )
    }

    private fun refresh() {
        profiles = store.profiles.map { view(it) }
        subs = store.subs.map { subView(it) }
        selectedId = store.selectedId
    }

    fun profile(id: String?): ProfileView? = if (id == null) null else profiles.firstOrNull { it.id == id }
    val selected: ProfileView? get() = profile(selectedId) ?: profiles.firstOrNull()

    private fun fillCountries(list: List<JObj>, publish: Boolean = true) {
        var changed = false
        for (p in list) {
            val c = Geo.fromName(p.s("name")) ?: continue
            if (p.s("country") != c || p.s("countrySrc") != "name") { p["country"] = c; p["countrySrc"] = "name"; changed = true }
        }
        if (changed) { store.save(); if (publish) refresh() }
    }

    fun setSetting(key: String, value: Any?) = setSettings(mapOf(key to value))

    fun setSettings(patch: Map<String, Any?>) {
        var live = false
        var changed = false
        for ((k, v) in patch) {
            if (!store.settings.containsKey(k)) continue
            if (Json.str(store.settings[k]) == Json.str(v)) continue
            store.settings[k] = v
            changed = true
            if (k in Settings.LIVE) live = true
        }
        if (!changed) return
        store.settings["mode"] = "vpn"
        settings = JObj(store.settings)
        store.save()
        if (patch.containsKey("core")) refresh()
        if (live && status.state == "connected") scheduleReconnect()
    }

    private var reconnectJob: Job? = null
    private fun scheduleReconnect() {
        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            delay(900)
            if (status.state == "connected") doConnect(status.profileId)
        }
    }

    // ---------------------------------------------------------------- import
    private fun addProfiles(list: List<JObj>, subId: String?): Pair<Int, Int> {
        val existing = store.profiles.filter { it.s("subId") == (subId ?: "") }.map { it.s("raw") }.toHashSet()
        var added = 0
        var dup = 0
        for (p in list) {
            val raw = p.s("raw")
            if (raw.isNotEmpty() && existing.contains(raw)) { dup++; continue }
            if (subId != null) p["subId"] = subId
            store.profiles.add(p); existing.add(raw); added++
        }
        if (store.selectedId == null && store.profiles.isNotEmpty()) store.selectedId = store.profiles[0].s("id")
        store.save()
        fillCountries(list, false)
        return Pair(added, dup)
    }

    suspend fun importText(text: String?): ImportResult {
        val t = (text ?: "").trim()
        if (t.isEmpty()) return ImportResult()
        if (LinkParser.isSubscriptionUrl(t)) return ImportResult(subscriptionUrl = t)
        val r = withContext(Dispatchers.Default) { LinkParser.parseMany(t) }
        val (added, dup) = addProfiles(r.profiles, null)
        refresh()
        return ImportResult(added, dup, r.errors.size, r.profiles.firstOrNull()?.s("id"), null, r.errors.firstOrNull()?.error ?: "")
    }

    fun clipboardText(): String = try {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip
        if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(ctx).toString() else ""
    } catch (e: Throwable) {
        ""
    }

    fun copy(text: String) {
        try {
            val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Paradis", text))
        } catch (_: Throwable) {
        }
    }

    /** Looks at the clipboard without importing anything. */
    suspend fun peekClipboard(): ClipPeek? {
        val t = clipboardText().trim()
        if (t.isEmpty() || t.length > 200000) return null
        if (LinkParser.isSubscriptionUrl(t)) return ClipPeek("sub", url = t)
        val list = withContext(Dispatchers.Default) { LinkParser.parseMany(t.take(50000)).profiles }
        val p = list.firstOrNull() ?: return null
        return ClipPeek("config", list.size, Geo.cleanName(p.s("name")), LinkParser.describe(p), Geo.fromName(p.s("name")))
    }

    // ---------------------------------------------------------------- configs
    fun select(id: String) {
        if (store.find(id) == null) return
        store.selectedId = id
        selectedId = id
        store.save()
        if ((status.state == "connected" || status.state == "connecting") && status.profileId != id) connect(id)
    }

    fun delete(ids: Collection<String>) {
        val set = ids.toHashSet()
        if (status.profileId != null && set.contains(status.profileId) && status.state != "disconnected") disconnect()
        store.profiles.removeAll { set.contains(it.s("id")) }
        for (id in set) pings.remove(id)
        if (store.selectedId != null && set.contains(store.selectedId)) store.selectedId = store.profiles.firstOrNull()?.s("id")
        store.save(); refresh()
    }

    fun favorite(id: String, fav: Boolean) {
        val p = store.find(id) ?: return
        p["favorite"] = fav
        store.save(); refresh()
    }

    /** The share link (or pretty-printed JSON) of a config, for editing or copying. */
    fun rawOf(id: String): String {
        val p = store.find(id) ?: return ""
        if (p.s("protocol") != "custom") return p.s("raw")
        return try { Json.str(Json.parse(p.s("raw")), true) } catch (e: Exception) { p.s("raw") }
    }

    fun edit(id: String, name: String, raw: String): Outcome {
        val p = store.find(id) ?: return Outcome(false)
        val idx = store.profiles.indexOf(p)
        var np = p
        val r = raw.trim()
        if (r.isNotEmpty() && r != rawOf(id).trim() && r != p.s("raw").trim()) {
            try {
                np = if (r.startsWith("{") || r.startsWith("[")) LinkParser.parseCustomJson(r).also { it["raw"] = r } else LinkParser.parseLink(r)
            } catch (e: Exception) {
                return Outcome(false, "BAD_CONFIG", e.message ?: "")
            }
            np["id"] = p.s("id")
            if (p.s("subId").isNotEmpty()) np["subId"] = p.s("subId")
            np["favorite"] = p.b("favorite")
            if (p.s("via").isNotEmpty()) np["via"] = p.s("via")
            pings.remove(id)
        }
        val nm = name.trim()
        if (nm.isNotEmpty() && nm != np.s("name") && nm != Geo.cleanName(np.s("name"))) {
            np["name"] = nm.take(120)
            np["raw"] = LinkParser.renameRaw(np, np.s("name"))
            np.remove("country"); np.remove("countrySrc")
        }
        store.profiles[idx] = np
        store.save()
        fillCountries(listOf(np), false)
        refresh()
        if (status.state == "connected" && status.profileId == id) connect(id)
        return Outcome(true)
    }

    /** The fields of a config for the editor ("tls.sni" -> text), or null when it has no editable fields. */
    fun editable(id: String): Map<String, String>? {
        val p = store.find(id) ?: return null
        if (p.s("protocol") == "custom") return null
        return LinkBuilder.toFlat(p).also { it["name"] = Geo.cleanName(p.s("name")) }
    }

    /**
     * Saves fields edited in the editor. A config that belongs to a subscription is left alone (the next
     * update would overwrite it); the edited version is stored as a separate manual config instead.
     * @return code "SAME" (nothing changed), "COPIED" (saved as a manual copy) or "" (saved in place)
     */
    fun editFields(id: String, fields: Map<String, String>): Outcome {
        val p = store.find(id) ?: return Outcome(false)
        val flat = HashMap(fields)
        if ((flat["name"] ?: "").trim().let { it.isEmpty() || it == Geo.cleanName(p.s("name")) }) flat["name"] = p.s("name")
        val np = try { LinkBuilder.apply(p, flat) } catch (e: Exception) { return Outcome(false, "BAD_CONFIG", e.message ?: "") }
        val before = try { LinkBuilder.apply(p, LinkBuilder.toFlat(p)).s("raw") } catch (e: Exception) { "" }
        if (np.s("raw") == before) return Outcome(true, "SAME")
        if (p.s("via").isNotEmpty()) np["via"] = p.s("via")
        val idx = store.profiles.indexOf(p)
        if (p.s("subId").isNotEmpty()) {
            np["id"] = LinkParser.newId()
            store.profiles.add(idx + 1, np)
            store.save()
            fillCountries(listOf(np), false)
            refresh()
            return Outcome(true, "COPIED")
        }
        np["favorite"] = p.b("favorite")
        if (np.s("address") == p.s("address")) for (k in listOf("country", "countrySrc")) if (p[k] != null) np[k] = p[k]
        pings.remove(id)
        store.profiles[idx] = np
        store.save()
        fillCountries(listOf(np), false)
        refresh()
        if (status.state == "connected" && status.profileId == id) connect(id)
        return Outcome(true)
    }

    /** Chain: reach this server through another one first ("" removes the chain). */
    fun setVia(id: String, via: String): Outcome {
        val p = store.find(id) ?: return Outcome(false)
        if (via.isNotEmpty()) {
            val f = store.find(via)
            if (f == null || f === p) return Outcome(false)
            try { CoreSelect.resolve(p, store.settings, f) } catch (e: Exception) { return Outcome(false, "CHAIN_UNSUPPORTED") }
            p["via"] = via
        } else p.remove("via")
        p.remove("ping"); pings.remove(id)
        store.save(); refresh()
        if (status.state == "connected" && status.profileId == id) connect(id)
        return Outcome(true)
    }

    // ---------------------------------------------------------------- WARP
    /** "" | "register" | "scan:3/14": what the running WARP setup is doing. */
    var warpStage by mutableStateOf("")
        private set

    /**
     * Free Cloudflare WARP config: registers once, then looks for an endpoint that answers on this network by
     * loading a page through it. ok = a config exists; count = its latency, or -1 when no endpoint answered.
     */
    suspend fun addWarp(): Outcome {
        if (warpStage.isNotEmpty()) return Outcome(false, "BUSY")
        warpStage = "register"
        try {
            var acc = store.warp
            if (acc == null || acc.s("privateKey").isEmpty()) {
                val port = if (status.state == "connected") status.port else 0
                acc = try { withContext(Dispatchers.IO) { registerWarp(port) } } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Throwable) {
                    Logs.add("app", "WARP registration failed: ${e.message ?: e}")
                    return Outcome(false, "WARP_REGISTER", e.message ?: "")
                }
                store.warp = acc
                store.save()
            }
            val best = findWarpEndpoint(acc!!)
            Logs.add("app", if (best != null) "WARP: ${best.first.first}:${best.first.second} answers in ${best.second} ms" else "WARP: no endpoint answered on this network")
            val old = store.profiles.firstOrNull { it.o("wg")?.s("privateKey") == acc.s("privateKey") }
            val np = if (best != null || old == null) Warp.profileFor(acc, best?.first?.first ?: "162.159.192.1", best?.first?.second ?: 2408) else old
            if (old != null && np !== old) {
                np["id"] = old.s("id")
                for (k in listOf("via", "favorite", "country", "countrySrc")) if (old[k] != null) np[k] = old[k]
                store.profiles[store.profiles.indexOf(old)] = np
            } else if (old == null) store.profiles.add(np)
            if (store.selectedId == null) store.selectedId = np.s("id")
            onPing(np.s("id"), best?.second ?: -1)
            store.save(); refresh()
            return Outcome(true, "", np.s("id"), best?.second ?: -1)
        } finally {
            warpStage = ""
        }
    }

    private fun registerWarp(proxyPort: Int): JObj {
        val keys = Warp.newKeys()
        val now = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).also { it.timeZone = java.util.TimeZone.getTimeZone("UTC") }.format(java.util.Date())
        var last: Throwable = IllegalStateException("no answer")
        for (port in if (proxyPort > 0) listOf(proxyPort, 0) else listOf(0)) {
            try {
                val r = Net.http(Warp.API, port, 12000, Warp.HEADERS, Warp.registerBody(keys.publicKey, now))
                if (r.status != 200) throw IllegalStateException("HTTP ${r.status}")
                return Warp.accountFrom(Json.parseObj(r.body), keys.privateKey)
            } catch (e: Throwable) {
                last = e
            }
        }
        throw last
    }

    /** Tries endpoints one after another (they share one key) and keeps the fastest of the first few that work. */
    private suspend fun findWarpEndpoint(acc: JObj): Pair<Pair<String, Int>, Int>? {
        val list = Warp.candidates(14)
        val items = list.map { XrayConfig.BatchItem(Warp.profileFor(acc, it.first, it.second), Net.freePort(), 0) }
        val tag = "test-warp"
        var best: Pair<Pair<String, Int>, Int>? = null
        try {
            val cfg = Json.str(XrayConfig.buildBatch(items, effectiveSettings()))
            val up = withContext(Dispatchers.IO) { Cores.waitForPort(Cores.start(ctx, tag, "xray", cfg), items.last().port, 12000) }
            if (!up) return null
            var good = 0
            for ((i, item) in items.withIndex()) {
                if (good >= 3) break
                warpStage = "scan:${i + 1}/${items.size}"
                var ms = withContext(Dispatchers.IO) { Net.measure(item.port, Warp.TEST, 3000) }
                if (ms <= 0) continue
                val again = withContext(Dispatchers.IO) { Net.measure(item.port, Warp.TEST, 3000) }
                if (again > 0) ms = minOf(ms, again)
                good++
                if (best == null || ms < best.second) best = Pair(list[i], ms)
            }
        } finally {
            withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) { Cores.stop(tag) }
        }
        return best
    }

    // ---------------------------------------------------------------- sharing with other devices
    private var pendingShare = 0
    /** The port of the shared door of the running connection (0 = none). */
    val sharePort: Int get() = if (status.connected && settings.b("share")) pendingShare else 0

    private fun portFree(port: Int): Boolean = try { java.net.ServerSocket(port).use { true } } catch (_: Exception) { false }

    /** Addresses other devices on the same network (or this phone's hotspot) can reach, the most likely first. */
    fun shareAddresses(): List<String> = try {
        val list = ArrayList<Pair<String, String>>()
        for (nif in java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
            if (!nif.isUp || nif.isLoopback) continue
            for (a in java.util.Collections.list(nif.inetAddresses)) if (a is java.net.Inet4Address) list.add(nif.name to (a.hostAddress ?: ""))
        }
        com.simorgh.vpn.core.Share.rank(list)
    } catch (_: Throwable) { emptyList() }

    fun setShare(on: Boolean) = setSettings(mapOf("share" to on))
    fun setShareAuth(on: Boolean) {
        val patch = HashMap<String, Any?>(); patch["shareAuth"] = on
        if (on && settings.s("sharePass").isEmpty()) patch["sharePass"] = com.simorgh.vpn.core.Share.newPassword()
        setSettings(patch)
    }
    fun newSharePassword() = setSettings(mapOf("sharePass" to com.simorgh.vpn.core.Share.newPassword()))
    fun setSharePort(port: Int): Boolean { if (port !in 1024..65000) return false; setSettings(mapOf("sharePort" to port)); return true }
    fun shareLink(host: String): String = com.simorgh.vpn.core.Share.link(host, if (sharePort > 0) sharePort else settings.i("sharePort"), if (settings.b("shareAuth")) settings.s("shareUser").ifEmpty { "paradis" } else "", if (settings.b("shareAuth")) settings.s("sharePass") else "")

    // ---------------------------------------------------------------- leak test
    class LeakState(val running: Boolean = false, val result: JObj? = null, val failed: Boolean = false)
    var leak by mutableStateOf(LeakState())
        private set

    /** This device's own global IPv6 addresses: what a leak would show. */
    private fun localV6(): JArr {
        val out = JArr()
        try {
            for (nif in java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp || nif.isLoopback || nif.name.startsWith("tun")) continue
                for (a in java.util.Collections.list(nif.inetAddresses)) if (a is java.net.Inet6Address && !a.isLinkLocalAddress && !a.isSiteLocalAddress && !a.isLoopbackAddress) {
                    val h = (a.hostAddress ?: "").substringBefore('%').lowercase()
                    if (h.startsWith("2") || h.startsWith("3")) out.add(h)
                }
            }
        } catch (_: Throwable) { }
        return out
    }

    /**
     * Measures what the outside world sees. This app itself is kept out of the VPN, so its own requests show the
     * real address; requests through the tunnel's local door take the same road the other apps' traffic takes.
     */
    fun runLeak() {
        if (leak.running) return
        if (!status.connected) { leak = LeakState(failed = true); return }
        leak = LeakState(running = true)
        val port = status.port
        scope.launch {
            val r = try {
                withContext(Dispatchers.IO) {
                    coroutineScope {
                        fun first(urls: List<String>, via: Int, parse: (String) -> Any?): Any? { for (u in urls) { try { val x = Net.http(u, via, 7000); if (x.status == 200) { val v = parse(x.body); if (v != null) return v } } catch (_: Throwable) { } }; return null }
                        val v4 = listOf("http://ip-api.com/json/?fields=status,country,countryCode,query", "https://api.ipify.org", "https://ipv4.icanhazip.com")
                        val v6 = listOf("https://api6.ipify.org", "https://ipv6.icanhazip.com")
                        // the service expects a random name of exactly 32 characters
                        fun dnsUrl() = "http://" + (LinkParser.newId() + LinkParser.newId()).take(32).padEnd(32, '0') + ".edns.ip-api.com/json"
                        val real = async { first(v4, 0) { com.simorgh.vpn.core.Leak.parseV4(it) } }
                        val seen = async { first(v4, port) { com.simorgh.vpn.core.Leak.parseV4(it) } }
                        val seen6 = async { first(v6, port) { com.simorgh.vpn.core.Leak.parseV6(it) } }
                        val d1 = async { first(listOf(dnsUrl()), port) { com.simorgh.vpn.core.Leak.parseDns(it) } }
                        val d2 = async { first(listOf(dnsUrl()), port) { com.simorgh.vpn.core.Leak.parseDns(it) } }
                        val m = jobj("real" to real.await(), "seen" to seen.await(), "seenV6" to seen6.await(), "localV6" to localV6(), "dns" to JArr(listOf(d1.await(), d2.await()).filterNotNull()))
                        com.simorgh.vpn.core.Leak.judge(m)
                    }
                }
            } catch (e: Throwable) { Logs.add("app", "leak test failed: $e"); null }
            if (r != null) Logs.add("app", "leak test: address ${r.o("ip")?.s("state")}, IPv6 ${r.o("v6")?.s("state")}, DNS ${r.o("dns")?.s("state")}")
            leak = LeakState(result = r, failed = r == null)
        }
    }
    fun clearLeak() { if (!leak.running) leak = LeakState() }

    // ---------------------------------------------------------------- connection list
    private val connLog = ConnLog()
    private var apiPort = 0
    private var apiSecret = ""

    /** Reads Xray's log lines for the connection list. The extra detail that naming sites needs is not kept in the log. */
    fun xrayLine(names: Boolean, quiet: Boolean): (String) -> Boolean = { line ->
        if (store.settings.b("connLog")) connLog.xray(line, names)
        !(names && quiet && line.contains("[Info]"))
    }

    /** Recent and open connections, newest first. The core is asked only when this is called. */
    suspend fun connections(): List<ConnLog.Row> = withContext(Dispatchers.IO) {
        if (!store.settings.b("connLog")) return@withContext emptyList()
        if (status.connected && status.core == "singbox" && apiPort != 0) try {
            connLog.live(Json.parseObj(Net.http("http://127.0.0.1:$apiPort/connections", 0, 1500, mapOf("Authorization" to "Bearer $apiSecret")).body))
        } catch (_: Throwable) {
        }
        connLog.list()
    }
    fun clearConnections() = connLog.reset()

    /** Turns the connection list on or off. Off also forgets what was recorded and returns Xray to its short log. */
    fun setConnLog(on: Boolean) {
        setSettings(if (on) mapOf("connLog" to true) else mapOf("connLog" to false, "connNames" to false))
        if (!on) connLog.reset()
    }

    fun links(ids: Collection<String>): String {
        val set = ids.toHashSet()
        return store.profiles.filter { set.contains(it.s("id")) }.map { it.s("raw") }.filter { it.isNotEmpty() }.joinToString("\n")
    }

    fun resetData() {
        disconnect()
        stopPing()
        store.profiles.clear(); store.subs.clear(); store.selectedId = null
        pings.clear()
        store.save(); refresh()
    }

    // ---------------------------------------------------------------- subscriptions
    private class Fetched(val profiles: List<JObj>, val info: JObj?, val title: String, val webUrl: String)

    private fun parseUserInfo(h: String?): JObj? {
        if (h.isNullOrEmpty()) return null
        val out = HashMap<String, Long>()
        for (part in h.split(';')) {
            val m = Regex("^\\s*(\\w+)\\s*=\\s*(\\d+)").find(part) ?: continue
            out[m.groupValues[1].lowercase()] = m.groupValues[2].toLongOrNull() ?: 0
        }
        if (out.isEmpty()) return null
        return jobj("upload" to (out["upload"] ?: 0L), "download" to (out["download"] ?: 0L), "total" to (out["total"] ?: 0L), "expire" to (out["expire"] ?: 0L))
    }

    private fun decodeTitle(h: String?): String {
        if (h.isNullOrEmpty()) return ""
        var t = h.trim()
        t = if (t.startsWith("base64:", ignoreCase = true)) { try { LinkParser.b64decode(t.substring(7)) } catch (e: Exception) { t } } else LinkParser.dec(t)
        return t.trim().take(80)
    }

    private fun fetchSub(url: String, proxyPort: Int): Fetched {
        val headers = mapOf("User-Agent" to "v2rayNG/1.10.0 Paradis/${appVersion}", "Accept" to "*/*")
        var last: Throwable? = null
        for (port in (if (proxyPort > 0) listOf(proxyPort, 0) else listOf(0))) {
            try {
                var r = Net.http(url, port, 20000, headers)
                if (r.status != 200) { last = IllegalStateException("HTTP ${r.status}"); continue }
                var parsed = LinkParser.parseMany(r.body)
                if (parsed.profiles.isEmpty()) {
                    // some panels only answer Clash clients
                    val c = try { Net.http(url, port, 20000, headers + ("User-Agent" to "clash.meta")) } catch (e: Exception) { null }
                    if (c != null && c.status == 200) { val m = LinkParser.parseMany(c.body); if (m.profiles.isNotEmpty()) { r = c; parsed = m } }
                }
                return Fetched(parsed.profiles, parseUserInfo(r.headers["subscription-userinfo"]), decodeTitle(r.headers["profile-title"]), (r.headers["profile-web-page-url"] ?: "").take(300))
            } catch (e: Throwable) {
                last = e
            }
        }
        throw last ?: IllegalStateException("fetch failed")
    }

    /** Downloads one subscription and replaces its configs, keeping ids/favourites/latency of unchanged entries. */
    private suspend fun updateSub(sub: JObj): Int {
        val port = if (status.state == "connected") status.port else 0
        val res = withContext(Dispatchers.IO) { fetchSub(sub.s("url"), port) }
        if (res.profiles.isEmpty()) throw IllegalStateException("SUB_EMPTY")
        val sid = sub.s("id")
        val old = store.profiles.filter { it.s("subId") == sid }
        val byRaw = old.associateBy { it.s("raw") }
        val selectedOld = old.firstOrNull { it.s("id") == store.selectedId }
        for (p in res.profiles) {
            val o = byRaw[p.s("raw")] ?: old.firstOrNull { it.s("name") == p.s("name") && it.s("address") == p.s("address") && it.i("port") == p.i("port") }
            if (o != null) {
                p["id"] = o.s("id")
                if (o.b("favorite")) p["favorite"] = true
                for (k in listOf("ping", "country", "countrySrc", "via")) if (o[k] != null) p[k] = o[k]
            }
            p["subId"] = sid
        }
        val kept = res.profiles.map { it.s("id") }.toHashSet()
        for (o in old) if (!kept.contains(o.s("id"))) pings.remove(o.s("id"))
        store.profiles.removeAll { it.s("subId") == sid }
        store.profiles.addAll(res.profiles)
        if (selectedOld != null && !kept.contains(selectedOld.s("id"))) store.selectedId = res.profiles[0].s("id")
        if (store.selectedId == null) store.selectedId = res.profiles[0].s("id")
        sub["info"] = res.info; sub["updatedAt"] = System.currentTimeMillis(); sub["count"] = res.profiles.size; sub.remove("error")
        if (res.title.isNotEmpty() && (sub.s("name").isEmpty() || sub.b("autoName"))) { sub["name"] = res.title; sub["autoName"] = true }
        if (res.webUrl.isNotEmpty()) sub["webUrl"] = res.webUrl
        store.save()
        fillCountries(res.profiles, false)
        return res.profiles.size
    }

    suspend fun addSub(urlIn: String, name: String): Outcome {
        val url = urlIn.trim()
        if (!LinkParser.isSubscriptionUrl(url)) return Outcome(false, "BAD_URL")
        if (store.subs.any { it.s("url") == url }) return Outcome(false, "DUP")
        val sub = jobj("id" to LinkParser.newId(), "url" to url, "name" to name.trim().take(60), "autoName" to name.trim().isEmpty(), "createdAt" to System.currentTimeMillis(), "updatedAt" to 0, "count" to 0)
        return try {
            val n = updateSub(sub)
            if (sub.s("name").isEmpty()) sub["name"] = try { URI(url).host ?: "Subscription" } catch (e: Exception) { "Subscription" }
            store.subs.add(sub)
            store.save(); refresh()
            Outcome(true, count = n)
        } catch (e: Throwable) {
            store.profiles.removeAll { it.s("subId") == sub.s("id") }
            refresh()
            Outcome(false, if (e.message == "SUB_EMPTY") "SUB_EMPTY" else "FETCH", e.message ?: e.toString())
        }
    }

    /** Refreshes one subscription (or all of them). Returns how many succeeded / failed. */
    suspend fun updateSubs(id: String? = null): Pair<Int, Int> {
        val list = store.subs.filter { id == null || it.s("id") == id }
        var ok = 0
        var failed = 0
        subsUpdating = subsUpdating + list.map { it.s("id") }
        for (sub in list) {
            try { updateSub(sub); ok++ } catch (e: Throwable) { sub["error"] = e.message ?: "error"; failed++ }
            subsUpdating = subsUpdating - sub.s("id")
            refresh()
        }
        store.save(); refresh()
        return Pair(ok, failed)
    }

    fun editSub(id: String, name: String, url: String) {
        val x = store.subs.firstOrNull { it.s("id") == id } ?: return
        if (name.trim().isNotEmpty()) { x["name"] = name.trim().take(60); x["autoName"] = false }
        if (LinkParser.isSubscriptionUrl(url)) x["url"] = url.trim()
        store.save(); refresh()
    }

    fun deleteSub(id: String) {
        val cur = store.find(status.profileId)
        if (cur != null && cur.s("subId") == id && status.state != "disconnected") disconnect()
        store.subs.removeAll { it.s("id") == id }
        for (p in store.profiles) if (p.s("subId") == id) pings.remove(p.s("id"))
        store.profiles.removeAll { it.s("subId") == id }
        if (store.find(store.selectedId) == null) store.selectedId = store.profiles.firstOrNull()?.s("id")
        store.save(); refresh()
    }

    private suspend fun autoUpdateSubs() {
        val hours = settings.i("subAutoUpdateHours")
        if (hours <= 0 || store.subs.isEmpty() || !Net.online(ctx)) return
        val limit = System.currentTimeMillis() - hours * 3600000L
        for (sub in store.subs.filter { it.l("updatedAt") < limit }) {
            try { updateSub(sub) } catch (e: Throwable) { Logs.add("app", "subscription update failed: ${e.message}") }
        }
        refresh()
    }

    // ---------------------------------------------------------------- connection
    private class VpnEvent(val state: String, val code: String = "", val detail: String = "")
    private var opId = 0
    private var startWaiter: CompletableDeferred<VpnEvent>? = null
    private var statsJob: Job? = null
    private var connectJob: Job? = null

    private fun effectiveSettings(): JObj {
        val s = JObj(store.settings)
        val d = s.s("directDns")
        if (d.isEmpty() || d == "auto" || d == "local") s["directDns"] = Net.systemDns(ctx).firstOrNull() ?: "8.8.8.8"
        return s
    }

    private fun buildConfig(p: JObj, s: JObj, core: String, mixed: Int, relay: Int, front: JObj?, relay2: Int, share: JObj? = null): JObj {
        if (core == "xray") {
            // naming the sites in the connection list needs Xray's more detailed log
            val xs = if (s.b("connNames") && s.s("logLevel") != "debug") JObj(s).also { it["logLevel"] = "info" } else s
            return XrayConfig.build(p, xs, XrayConfig.Options(mixedPort = mixed, relayPort = relay, listen = "127.0.0.1", dnsHijack = true, front = front, relayPort2 = relay2, share = share))
        }
        val dir = File(Cores.geoDir(ctx), "rule-sets")
        return SingboxConfig.build(p, s, SingboxConfig.Options(mixedPort = mixed, ruleSetDir = dir.absolutePath, haveSet = { File(dir, "$it.srs").exists() }, serverDomains = listOf((front ?: p).s("address")), listen = "127.0.0.1", noAutoDetect = true,
            front = front, apiPort = apiPort, apiSecret = apiSecret, share = share))
    }

    fun toggle() {
        when (status.state) {
            "disconnected" -> connect(null)
            else -> disconnect()
        }
    }

    fun connect(id: String? = null) {
        failedOver.clear()
        connectJob?.cancel()
        connectJob = scope.launch { doConnect(id) }
    }

    /** Used when the system starts the VPN service by itself (Always-on VPN). */
    fun connectFromSystem() {
        handler.post {
            if (store.profiles.isEmpty()) { SimorghVpnService.stop(ctx, true); return@post }
            if (status.state == "disconnected") connect(null)
        }
    }

    private suspend fun waitServiceIdle(timeoutMs: Long) {
        val end = System.currentTimeMillis() + timeoutMs
        while (SimorghVpnService.state != "idle" && System.currentTimeMillis() < end) delay(80)
    }

    private fun fail(code: String, detail: String = ""): Boolean {
        status = Status(errorCode = code, errorDetail = detail)
        return false
    }

    suspend fun doConnect(id: String?): Boolean {
        val p = store.find(id ?: store.selectedId) ?: store.profiles.firstOrNull() ?: return fail("NO_PROFILE")
        val pid = p.s("id")
        if (store.selectedId != pid) { store.selectedId = pid; selectedId = pid; store.save() }
        val my = ++opId
        startWaiter?.complete(VpnEvent("cancelled"))
        startWaiter = null
        stopStats()
        val s = effectiveSettings()
        val front = frontOf(p)
        if (front == null && p.s("via").isNotEmpty()) return fail("CHAIN_MISSING")
        val pick = try { CoreSelect.resolve(p, s, front) } catch (e: Exception) { return fail(if (front != null) "CHAIN_UNSUPPORTED" else "UNSUPPORTED") }
        status = Status(state = "connecting", profileId = pid, core = pick.core, fallback = pick.fallback, stage = "core")
        try {
            if (SimorghVpnService.state != "idle") { SimorghVpnService.stop(ctx); waitServiceIdle(5000) }
            if (my != opId) return false
            val needConsent = try { VpnService.prepare(ctx) != null } catch (e: Exception) { false }
            if (needConsent) {
                val ask = vpnPermission
                val granted = ask != null && ask()
                if (my != opId) return false
                if (!granted) return fail("VPN_DENIED")
            }
            val mixed = Net.freePort()
            val relay = Net.freePort()
            val relay2 = Net.freePort()
            apiPort = Net.freePort()
            apiSecret = LinkParser.newId()
            connLog.reset()
            // sharing with other devices: its own door, on the wanted port when that is free
            val shareOpt = if (s.b("share")) com.simorgh.vpn.core.Share.option(s, s.i("sharePort").let { want -> if (want in 1024..65000 && want != mixed && portFree(want)) want else Net.freePort() }) else null
            pendingShare = shareOpt?.i("port") ?: 0
            val cfg = withContext(Dispatchers.Default) { Json.str(buildConfig(p, s, pick.core, mixed, relay, front, relay2, shareOpt)) }
            if (my != opId) return false
            val apps = JSONArray()
            for (a in s.a("splitApps") ?: JArr()) { val pkg = (a as? Map<*, *>)?.get("pkg")?.toString() ?: (a as? String); if (!pkg.isNullOrEmpty()) apps.put(pkg) }
            val start = JSONObject().put("core", pick.core).put("config", cfg).put("socksPort", mixed).put("profileId", pid)
                .put("profileName", Geo.cleanName(p.s("name"))).put("mtu", 8500).put("ipv6", s.b("ipv6"))
                .put("connNames", s.b("connNames")).put("quiet", s.s("logLevel").let { it != "info" && it != "debug" })
                .put("splitMode", if (apps.length() > 0) s.s("splitMode", "off") else "off").put("splitApps", apps)
            val waiter = CompletableDeferred<VpnEvent>()
            startWaiter = waiter
            Logs.add("app", "connecting \"${Geo.cleanName(p.s("name"))}\" with ${pick.core}")
            SimorghVpnService.start(ctx, start.toString())
            val ev = withTimeoutOrNull(45000) { waiter.await() }
            if (my != opId) return false
            startWaiter = null
            if (ev == null || ev.state != "connected") {
                Logs.add("app", "connection failed: ${ev?.state ?: "timeout"} ${ev?.code ?: ""} ${ev?.detail ?: ""}")
                SimorghVpnService.stop(ctx, true)
                return fail(ev?.code?.ifEmpty { "START_FAILED" } ?: "START_FAILED", ev?.detail ?: "")
            }
            usage.session(pid, Geo.cleanName(p.s("name")), p.s("country").ifEmpty { null })
            return true
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Throwable) {
            Logs.add("app", "connect failed: $e")
            SimorghVpnService.stop(ctx, true)
            return fail("ERROR", e.message ?: e.toString())
        }
    }

    fun disconnect() {
        opId++
        connectJob?.cancel()
        reconnectJob?.cancel()
        startWaiter?.complete(VpnEvent("cancelled"))
        startWaiter = null
        if (status.state == "disconnected" && SimorghVpnService.state == "idle") { status = Status(); return }
        val my = opId
        status = status.copy(state = "disconnecting", errorCode = null)
        SimorghVpnService.stop(ctx, true)
        scope.launch {
            waitServiceIdle(5000)
            if (my != opId) return@launch
            stopStats()
            status = Status()
        }
    }

    private fun onVpnEvent(ev: JSONObject) {
        healthKick.trySend(Unit)
        when (ev.optString("state")) {
            "starting" -> if (status.state == "connecting") status = status.copy(stage = ev.optString("stage"))
            "connected" -> {
                if (SimorghVpnService.state != "connected") return
                val pid = ev.optString("profileId").ifEmpty { status.profileId ?: "" }
                status = status.copy(state = "connected", since = ev.optLong("since", System.currentTimeMillis()), port = ev.optInt("socksPort", status.port), profileId = pid, core = ev.optString("core").ifEmpty { status.core }, errorCode = null, errorDetail = "", stage = "", delay = 0, ip = "", ipCountry = "", ipCity = "", isp = "")
                startWaiter?.complete(VpnEvent("connected"))
                startStats()
                afterConnect(pid, status.since, status.port)
            }
            "idle", "error" -> {
                val err = ev.optString("state") == "error"
                val w = startWaiter
                if (w != null && !w.isCompleted) { w.complete(VpnEvent(if (err) "error" else "idle", ev.optString("code"), ev.optString("detail"))); return }
                if (status.state == "connected" || status.state == "disconnecting") {
                    stopStats()
                    opId++
                    status = if (err) Status(errorCode = ev.optString("code").ifEmpty { "CORE_EXIT" }, errorDetail = ev.optString("detail")) else Status()
                }
            }
        }
    }

    /** Picks up a VPN that is already running (the screen was closed and reopened, or Always-on started it). */
    fun syncFromService() {
        if (SimorghVpnService.state == "connected" && status.state != "connected" && status.state != "disconnecting") {
            status = Status(state = "connected", profileId = SimorghVpnService.profileId, core = SimorghVpnService.core, since = SimorghVpnService.since, port = SimorghVpnService.socksPort)
            startStats()
            afterConnect(status.profileId ?: "", status.since, status.port)
        } else if (SimorghVpnService.state == "idle" && status.state == "connected") {
            stopStats()
            status = Status()
        }
    }

    private fun startStats() {
        statsJob?.cancel()
        speed = Speed()
        statsJob = scope.launch {
            var lastUp = 0L
            var lastDown = 0L
            var lastT = System.currentTimeMillis()
            var first = true
            var upH = FloatArray(0)
            var downH = FloatArray(0)
            var ticks = 0
            while (isActive) {
                if (status.state != "connected") break
                if (SimorghVpnService.state != "connected") { delay(400); if (SimorghVpnService.state == "idle") { status = Status(); break }; continue }
                val t = SimorghVpnService.traffic()
                val now = System.currentTimeMillis()
                if (first || t[0] < lastUp || t[1] < lastDown) { lastUp = t[0]; lastDown = t[1]; lastT = now; first = false }
                val dUp = (t[0] - lastUp).toDouble()
                val dDown = (t[1] - lastDown).toDouble()
                val dt = maxOf(0.2, (now - lastT) / 1000.0)
                val p = store.find(status.profileId)
                if (p != null && now != lastT) usage.add(p.s("id"), Geo.cleanName(p.s("name")), p.s("country").ifEmpty { null }, dUp, dDown, minOf(5.0, dt), now)
                if (now != lastT) {
                    upH = (upH + (dUp / dt).toFloat()).takeLast(40).toFloatArray()
                    downH = (downH + (dDown / dt).toFloat()).takeLast(40).toFloatArray()
                    speed = Speed(dUp / dt, dDown / dt, t[0], t[1], upH, downH)
                    ticks++
                    usageVersion++
                }
                lastUp = t[0]; lastDown = t[1]; lastT = now
                delay(1000)
            }
        }
    }

    private fun stopStats() {
        statsJob?.cancel()
        statsJob = null
        speed = Speed()
        if (inited) { usage.flush(); usageVersion++ }
    }

    /** After the tunnel is up: measure latency through it and look up the exit IP / country. */
    private fun afterConnect(profileId: String, since: Long, port: Int) {
        fun same() = status.state == "connected" && status.since == since
        val testUrl = settings.s("testUrl").ifEmpty { "http://www.gstatic.com/generate_204" }
        scope.launch {
            var d = -1
            for (n in 0 until 3) {
                d = withContext(Dispatchers.IO) { Net.probe(port, testUrl, true) }
                if (d > 0 || !same()) break
                delay(700)
            }
            if (!same()) return@launch
            status = status.copy(delay = d)
            // a failed probe on a live tunnel is not proof that the server is bad: only remember real measurements
            if (d > 0) store.find(profileId)?.let { it["ping"] = d; pings[profileId] = d; store.save() }
        }
        scope.launch {
            val info = withContext(Dispatchers.IO) { lookupIp(port) } ?: return@launch
            if (!same()) return@launch
            status = status.copy(ip = info[0], ipCountry = info[1], ipCity = info[2], isp = info[3])
            val p = store.find(profileId)
            val cc = info[1]
            // the name of a config is the best hint for its country; the exit IP is next. Never show the user's own country.
            if (p != null && cc.isNotEmpty() && Geo.isCountry(cc) && p.s("countrySrc") != "name" && cc != "IR" && p.s("country") != cc) {
                p["country"] = cc; p["countrySrc"] = "exit"
                store.save(); refresh()
            }
        }
    }

    private fun lookupIp(port: Int): Array<String>? {
        val providers = listOf(
            "http://ip-api.com/json/?fields=status,country,countryCode,city,isp,query" to { j: JObj -> if (j.s("status") == "success") arrayOf(j.s("query"), j.s("countryCode"), j.s("city"), j.s("isp")) else null },
            "https://ipwho.is/" to { j: JObj -> if (j["success"] != false && j.s("ip").isNotEmpty()) arrayOf(j.s("ip"), j.s("country_code"), j.s("city"), j.o("connection")?.s("isp") ?: "") else null },
            "https://api.ip.sb/geoip" to { j: JObj -> if (j.s("ip").isNotEmpty()) arrayOf(j.s("ip"), j.s("country_code"), j.s("city"), j.s("isp").ifEmpty { j.s("organization") }) else null }
        )
        for ((url, parse) in providers) {
            try {
                val r = Net.http(url, port, 7000)
                if (r.status != 200) continue
                val x = parse(Json.parseObj(r.body)) ?: continue
                if (x[0].isNotEmpty()) return arrayOf(x[0], x[1].uppercase(), x[2], x[3])
            } catch (_: Throwable) {
            }
        }
        return null
    }

    // ---------------------------------------------------------------- connection health
    private val healthKick = Channel<Unit>(Channel.CONFLATED)
    private var uiVisible = false
    private var healthFails = 0
    private var lastState = ""

    /** Watches the network and the tunnel, so the home screen can say what is wrong the moment it goes wrong. */
    private fun startHealth() {
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) { healthKick.trySend(Unit) }
                override fun onLost(network: Network) { healthKick.trySend(Unit) }
            })
        } catch (e: Exception) {
            Logs.add("app", "network callback: ${e.message}")
        }
        scope.launch {
            while (isActive) {
                try { checkHealth() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Throwable) { Logs.add("app", "health check: $e") }
                // quick rounds while something is wrong (to notice recovery at once), relaxed ones otherwise
                val wait = if (!uiVisible && !status.connected) 120000L else if (health.isNotEmpty() || healthFails > 0) 3000L else if (uiVisible) 10000L else 45000L
                withTimeoutOrNull(wait) { healthKick.receive() }
            }
        }
    }

    private fun markHealth(h: String) {
        if (h == health) return
        Logs.add("app", "connection health: " + h.ifEmpty { "ok" })
        health = h
    }

    private suspend fun checkHealth() {
        val st = status
        if (st.state != lastState) { lastState = st.state; healthFails = 0 }
        if (st.state == "connecting" || st.state == "disconnecting") { markHealth(""); return }
        if (!Net.online(ctx)) { markHealth("offline"); return }
        if (st.connected) {
            val url = settings.s("testUrl").ifEmpty { "http://www.gstatic.com/generate_204" }
            val ms = withContext(Dispatchers.IO) { Net.quick(st.port, url) }
            if (status.state != "connected" || status.since != st.since) return
            if (ms > 0) {
                healthFails = 0
                markHealth("")
                if (!failingOver) failedOver.clear()
                if (status.delay <= 0 || Math.abs(status.delay - ms) > 15) status = status.copy(delay = ms)
                return
            }
            if (++healthFails < 2) return
            val p = store.find(st.profileId)?.let { frontOf(it) ?: it }
            val tcp = p != null && p.s("protocol") !in UDP_ONLY && p.s("protocol") != "custom"
            val direct = withContext(Dispatchers.IO) { Net.internetOk(if (tcp) p!!.s("address") else "", if (tcp) p!!.i("port") else 0) }
            if (status.state != "connected" || status.since != st.since) return
            markHealth(if (direct) "server" else "offline")
            if (direct) maybeFailover(st)
        } else {
            if (!uiVisible) return
            val ok = withContext(Dispatchers.IO) { Net.internetOk() }
            if (status.state == "disconnected") markHealth(if (ok) "" else "offline")
        }
    }

    // ---------------------------------------------------------------- fastest config and failover
    var bestRunning by mutableStateOf(false)
        private set
    private val failedOver = HashSet<String>()
    private var failingOver = false

    /** Tests the given configs with a real request through each and returns the one with the lowest latency. */
    private suspend fun fastestOf(list: List<JObj>): JObj? {
        pingJob?.cancel()
        for (p in list) pings.remove(p.s("id"))
        pinging = list.map { it.s("id") }.toHashSet()
        pingRunning = true
        try {
            testProfiles(list, real = true)
        } finally {
            pinging = emptySet(); pingRunning = false
            store.save()
        }
        return list.filter { (pings[it.s("id")] ?: 0) > 0 }.minByOrNull { pings[it.s("id")] ?: Int.MAX_VALUE }
    }

    /** Tests the given configs and connects to the fastest. [done] gets ok / code, the config's name (detail) and its latency (count). */
    fun connectBest(ids: Collection<String>, done: (Outcome) -> Unit) {
        if (bestRunning) { done(Outcome(false, "BUSY")); return }
        val set = ids.toHashSet()
        val list = store.profiles.filter { set.contains(it.s("id")) }
        if (list.isEmpty()) { done(Outcome(false, "NO_PROFILE")); return }
        bestRunning = true
        scope.launch {
            var out = Outcome(false, "ERROR")
            try {
                val best = fastestOf(list)
                if (best == null) out = Outcome(false, "NONE_WORKING")
                else {
                    failedOver.clear()
                    val ok = doConnect(best.s("id"))
                    out = Outcome(ok, if (ok) "" else (status.errorCode ?: "ERROR"), Geo.cleanName(best.s("name")), pings[best.s("id")] ?: 0)
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Throwable) {
                Logs.add("app", "best server: $e")
            } finally {
                bestRunning = false
                done(out)
            }
        }
    }

    /** The server stopped answering while the internet itself works: move to the fastest healthy config of the same group. */
    private fun maybeFailover(st: Status) {
        if (!settings.b("autoFailover") || failingOver || bestRunning) return
        val cur = store.find(st.profileId) ?: return
        failedOver.add(cur.s("id"))
        val group = store.profiles.filter { it.s("subId") == cur.s("subId") && !failedOver.contains(it.s("id")) }.take(60)
        if (group.isEmpty()) return
        failingOver = true
        scope.launch {
            try {
                Logs.add("app", "failover: \"${Geo.cleanName(cur.s("name"))}\" is not responding, testing ${group.size} other configs")
                val best = fastestOf(group)
                if (best == null || status.state != "connected" || status.since != st.since) return@launch
                val name = Geo.cleanName(best.s("name"))
                Logs.add("app", "failover: switching to \"$name\"")
                com.simorgh.vpn.ui.Toasts.show(com.simorgh.vpn.ui.Strings.get("failover_to", lang).replace("{name}", name), "info")
                doConnect(best.s("id"))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Throwable) {
                Logs.add("app", "failover: $e")
            } finally {
                failingOver = false
            }
        }
    }

    // ---------------------------------------------------------------- backup
    private val BACKUP_LOCAL = setOf("mode", "splitMode", "splitApps", "killSwitch", "ksAllowLan", "autoStart", "minimizeToTray", "tunStack", "tunMtu", "mixedPort", "allowLan", "share", "sharePort", "shareAuth", "shareUser", "sharePass", "startHidden", "strictRoute", "directDns")

    /** Everything needed to recreate this setup on another device (the same file format as the Windows app). */
    fun backupJson(): String = Json.str(jobj(
        "app" to "paradis", "format" to 1, "platform" to "android", "created" to java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).format(java.util.Date()),
        "settings" to store.settings,
        "subs" to JArr(store.subs.map { jobj("id" to it.s("id"), "url" to it.s("url"), "name" to it.s("name")) }),
        "profiles" to JArr(store.profiles.filter { it.s("raw").isNotEmpty() }.map { jobj("raw" to it.s("raw"), "favorite" to it.b("favorite"), "sub" to it.s("subId")).also { o -> frontOf(it)?.let { f -> o["via"] = f.s("raw") } } })
    ), true)

    /** Merges a backup into the current data: nothing existing is removed, duplicates are skipped. count = configs added, detail = subscriptions added. */
    fun restoreBackup(text: String): Outcome {
        val b = try { Json.parseObj(text.trim().trimStart('\uFEFF')) } catch (e: Exception) { return Outcome(false, "BAD_FILE") }
        val list = b.a("profiles")
        if (b.s("app") != "paradis" || list == null) return Outcome(false, "BAD_FILE")
        b.o("settings")?.let { bs ->
            for (k in store.settings.keys.toList()) {
                val v = bs[k] ?: continue
                val cur = store.settings[k]
                val sameKind = (v is Boolean && cur is Boolean) || (v is Number && cur is Number) || (v is String && cur is String) || (v is List<*> && cur is List<*>)
                if (!sameKind) continue
                if (b.s("platform") != "android" && k in BACKUP_LOCAL) continue // these mean something else on another kind of device
                store.settings[k] = v
            }
            store.settings["mode"] = "vpn"
            settings = JObj(store.settings)
        }
        val map = HashMap<String, JObj?>()
        var subsAdded = 0
        var added = 0
        for (x in b.a("subs") ?: JArr()) {
            val s = x as? JObj ?: continue
            if (!LinkParser.isSubscriptionUrl(s.s("url"))) continue
            if (store.subs.any { it.s("url") == s.s("url") }) { map[s.s("id")] = null; continue }
            val sub = jobj("id" to LinkParser.newId(), "url" to s.s("url"), "name" to s.s("name").ifEmpty { "Subscription" }.take(60), "autoName" to false, "createdAt" to System.currentTimeMillis(), "updatedAt" to 0, "count" to 0)
            store.subs.add(sub); map[s.s("id")] = sub; subsAdded++
        }
        val fresh = ArrayList<JObj>()
        val chains = ArrayList<Pair<JObj, String>>()
        for (x in list) {
            val item = x as? JObj ?: continue
            val subKey = item.s("sub")
            val sub = if (subKey.isNotEmpty()) map[subKey] else null
            if (subKey.isNotEmpty() && sub == null) continue // its subscription already exists here: the next update brings its configs
            val p = LinkParser.parseMany(item.s("raw")).profiles.firstOrNull() ?: continue
            val sid = sub?.s("id") ?: ""
            if (store.profiles.any { it.s("raw") == p.s("raw") && it.s("subId") == sid }) continue
            if (sub != null) { p["subId"] = sid; sub["count"] = sub.i("count") + 1 }
            if (item.b("favorite")) p["favorite"] = true
            if (item.s("via").isNotEmpty()) chains.add(Pair(p, item.s("via")))
            store.profiles.add(p); fresh.add(p); added++
        }
        for ((p, raw) in chains) store.profiles.firstOrNull { it !== p && it.s("raw") == raw }?.let { p["via"] = it.s("id") }
        if (store.selectedId == null && store.profiles.isNotEmpty()) store.selectedId = store.profiles[0].s("id")
        store.save()
        fillCountries(fresh, false)
        refresh()
        return Outcome(true, "", subsAdded.toString(), added)
    }

    // ---------------------------------------------------------------- latency tests
    private var pingJob: Job? = null

    fun ping(ids: Collection<String>? = null) {
        pingJob?.cancel()
        val set = ids?.toHashSet()
        val list = store.profiles.filter { set == null || set.contains(it.s("id")) }
        if (list.isEmpty()) return
        pinging = list.map { it.s("id") }.toHashSet()
        pingRunning = true
        pingJob = scope.launch {
            try {
                testProfiles(list)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Throwable) {
                Logs.add("app", "latency test failed: $e")
            } finally {
                if (pingJob == coroutineContext[Job] || pingJob?.isActive != true) { pinging = emptySet(); pingRunning = false; store.save() }
            }
        }
    }

    fun stopPing() {
        pingJob?.cancel()
        pingJob = null
        pinging = emptySet()
        pingRunning = false
    }

    private fun onPing(id: String, ms: Int) {
        store.find(id)?.let { it["ping"] = ms }
        pings[id] = ms
        pinging = pinging - id
    }

    private suspend fun testProfiles(list: List<JObj>, real: Boolean = false) = coroutineScope {
        val s = effectiveSettings()
        val auto = JObj(s).also { it["core"] = "auto" }
        val mode = if (real) "real" else s.s("pingMode", "real")
        val tcp = ArrayList<JObj>()
        val xray = ArrayList<JObj>()
        val singbox = ArrayList<JObj>()
        for (p in list) {
            val front = frontOf(p)
            if (front == null && p.s("via").isNotEmpty()) { onPing(p.s("id"), -1); continue }
            val core = try { CoreSelect.resolve(p, auto, front).core } catch (e: Exception) { onPing(p.s("id"), -2); continue }
            if (mode == "tcp" && front == null && p.s("protocol") !in UDP_ONLY && p.s("protocol") != "custom") tcp.add(p)
            else if (core == "xray") xray.add(p) else singbox.add(p)
        }
        val jobs = ArrayList<Job>()
        val gate = Semaphore(12)
        for (p in tcp) jobs.add(launch {
            gate.withPermit {
                var ms = withContext(Dispatchers.IO) { Net.tcpPing(p.s("address"), p.i("port"), 4000) }
                if (ms <= 0) ms = withContext(Dispatchers.IO) { Net.tcpPing(p.s("address"), p.i("port"), 4000) }
                onPing(p.s("id"), ms)
            }
        })
        for ((kind, group) in listOf("xray" to xray, "singbox" to singbox)) jobs.add(launch {
            var i = 0
            while (i < group.size && isActive) { realChunk(kind, group.subList(i, minOf(group.size, i + 20)), s, 0); i += 20 }
        })
        jobs.forEach { it.join() }
    }

    /** Runs one temporary core with an inbound per config and measures a real HTTP request through each. */
    private suspend fun realChunk(kind: String, chunk: List<JObj>, s: JObj, depth: Int) {
        val items = chunk.map { XrayConfig.BatchItem(it, Net.freePort(), Net.freePort(), frontOf(it), Net.freePort()) }
        val tag = "test-$kind-${items[0].port}"
        val cfg = withContext(Dispatchers.Default) { Json.str(if (kind == "xray") XrayConfig.buildBatch(items, s) else SingboxConfig.buildBatch(items, s, s.s("directDns", "8.8.8.8"))) }
        try {
            val up = withContext(Dispatchers.IO) {
                val proc = try { Cores.start(ctx, tag, kind, cfg) } catch (e: Throwable) { Logs.add("app", "start $tag failed: $e"); null }
                proc != null && Cores.waitForPort(proc, items.last().port, 9000)
            }
            if (!up) {
                withContext(Dispatchers.IO) { Cores.stop(tag) }
                // one broken config must not fail the whole group: split and retry
                if (chunk.size > 1 && depth < 4) {
                    val mid = (chunk.size + 1) / 2
                    realChunk(kind, chunk.subList(0, mid), s, depth + 1)
                    realChunk(kind, chunk.subList(mid, chunk.size), s, depth + 1)
                } else for (p in chunk) onPing(p.s("id"), -1)
                return
            }
            val url = s.s("testUrl").ifEmpty { "http://www.gstatic.com/generate_204" }
            val gate = Semaphore(8)
            coroutineScope {
                items.map { item ->
                    async {
                        gate.withPermit {
                            var ms = withContext(Dispatchers.IO) { Net.probe(item.port, url, false) }
                            if (ms > 0) { val again = withContext(Dispatchers.IO) { Net.measure(item.port, url, 5000) }; if (again > 0) ms = minOf(ms, again) }
                            onPing(item.profile.s("id"), ms)
                        }
                    }
                }.awaitAll()
            }
        } finally {
            withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) { Cores.stop(tag) }
        }
    }

    // ---------------------------------------------------------------- misc
    suspend fun listApps(): List<AppEntry> = withContext(Dispatchers.IO) {
        val out = ArrayList<AppEntry>()
        try {
            val pm = ctx.packageManager
            for (ai in pm.getInstalledApplications(0)) {
                if (ai.packageName == ctx.packageName) continue
                val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0
                out.add(AppEntry(ai.packageName, pm.getApplicationLabel(ai).toString(), system, system && pm.getLaunchIntentForPackage(ai.packageName) == null))
            }
        } catch (e: Throwable) {
            Logs.add("app", "list apps failed: ${e.message}")
        }
        out.sortedWith(compareBy({ it.hidden }, { it.name.lowercase() }))
    }

    fun resetUsage() {
        usage.reset()
        usageVersion++
    }

    /** Names and countries of the configs that still exist, for the usage report. */
    fun usageNames(): Map<String, Pair<String, String?>> = profiles.associate { it.id to Pair(it.name, it.country) }

    fun onUiVisible() {
        uiVisible = true
        healthKick.trySend(Unit)
        syncFromService()
        if (settings.b("autoConnect") && status.state == "disconnected" && status.errorCode == null && store.profiles.isNotEmpty() && !autoConnectDone) {
            autoConnectDone = true
            val prepared = try { VpnService.prepare(ctx) == null } catch (e: Exception) { false }
            if (prepared) connect(null)
        }
        autoConnectDone = true
    }
    private var autoConnectDone = false

    fun onUiHidden() {
        uiVisible = false
        if (!inited) return
        usage.flush()
        store.saveNow()
    }
}
