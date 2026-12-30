package com.simorgh.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import hev.htproxy.TProxyService
import org.json.JSONObject
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

/**
 * The VPN itself: device traffic -> TUN -> hev-socks5-tunnel -> local SOCKS port of the
 * selected core (Xray or sing-box) -> proxy server. The app's own UID is excluded from
 * the VPN, so the cores' outgoing connections never loop back into the tunnel.
 */
class SimorghVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.simorgh.vpn.START"
        const val ACTION_STOP = "com.simorgh.vpn.STOP"
        const val EXTRA_CONFIG = "config"
        private const val CHANNEL = "vpn"
        private const val NOTIF_ID = 1

        @Volatile var state: String = "idle"
        @Volatile var since: Long = 0
        @Volatile var socksPort: Int = 0
        @Volatile var profileId: String = ""
        @Volatile var core: String = ""
        @Volatile var listener: ((JSONObject) -> Unit)? = null

        /** Bytes through the tunnel since it came up: [uploaded, downloaded]. */
        fun traffic(): LongArray {
            if (state == "connected") {
                try {
                    val s = TProxyService.TProxyGetStats()
                    if (s != null && s.size >= 4) return longArrayOf(s[1], s[3])
                } catch (_: Throwable) {
                }
            }
            return longArrayOf(0, 0)
        }

        private fun emit(obj: JSONObject) {
            listener?.invoke(obj)
        }

        fun start(ctx: Context, config: String) {
            val i = Intent(ctx, SimorghVpnService::class.java).setAction(ACTION_START).putExtra(EXTRA_CONFIG, config)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }

        fun stop(ctx: Context, force: Boolean = false) {
            if (state == "idle" && !force) return
            try {
                ctx.startService(Intent(ctx, SimorghVpnService::class.java).setAction(ACTION_STOP))
            } catch (_: Exception) {
            }
        }
    }

    private var tun: ParcelFileDescriptor? = null
    private var process: Process? = null
    /** Bumped by every start and every shutdown, so late work of an older session can tell it is stale. */
    private val generation = AtomicInteger(0)
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile private var lastStartId = 0
    @Volatile private var stopping = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        when (intent?.action) {
            ACTION_STOP -> {
                Thread { shutdown(null, null) }.start()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val cfg = intent.getStringExtra(EXTRA_CONFIG) ?: return START_NOT_STICKY
                showNotification(label("connecting"), "")
                val gen = generation.incrementAndGet()
                Thread { bringUp(cfg, gen) }.start()
            }
            else -> {
                // started by the system ("Always-on VPN", or after the process was killed): connect the selected config
                showNotification(label("connecting"), "")
                App.init(applicationContext)
                if (state == "idle") App.connectFromSystem()
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    private fun bringUp(cfgJson: String, gen: Int) {
        try {
            teardown()
            stopping = false
            val cfg = JSONObject(cfgJson)
            val coreName = cfg.getString("core")
            val port = cfg.getInt("socksPort")
            state = "starting"; core = coreName; socksPort = port; profileId = cfg.optString("profileId")
            emit(JSONObject().put("state", "starting").put("stage", "core"))

            val p = Cores.start(this, "core", coreName, cfg.getString("config"), if (coreName == "xray") App.xrayLine(cfg.optBoolean("connNames"), cfg.optBoolean("quiet")) else null)
            process = p
            if (!Cores.waitForPort(p, port, 20000)) {
                fail("START_FAILED", Logs.tail("core", 6), gen)
                return
            }
            if (gen != generation.get()) return
            emit(JSONObject().put("state", "starting").put("stage", "tun"))

            val mtu = cfg.optInt("mtu", 8500)
            val b = Builder().setSession(cfg.optString("profileName", "Paradis")).setMtu(mtu)
                .addAddress("172.19.0.1", 30).addRoute("0.0.0.0", 0).addDnsServer("1.1.1.1")
            // IPv6 is always captured so it cannot leak past the tunnel
            try {
                b.addAddress("fdfe:dcba:9876::1", 126).addRoute("::", 0)
            } catch (_: Exception) {
            }
            if (Build.VERSION.SDK_INT >= 29) b.setMetered(false)
            val mode = cfg.optString("splitMode", "off")
            val apps = cfg.optJSONArray("splitApps")
            var included = 0
            if (mode == "include" && apps != null) {
                for (i in 0 until apps.length()) {
                    val pkg = apps.getString(i)
                    if (pkg == packageName) continue
                    try { b.addAllowedApplication(pkg); included++ } catch (_: Exception) { }
                }
            }
            if (included == 0) {
                b.addDisallowedApplication(packageName)
                if (mode == "exclude" && apps != null) {
                    for (i in 0 until apps.length()) {
                        try { b.addDisallowedApplication(apps.getString(i)) } catch (_: Exception) { }
                    }
                }
            }
            val pfd = b.establish()
            if (pfd == null) {
                fail("VPN_DENIED", "VPN permission was not granted", gen)
                return
            }
            tun = pfd

            val conf = File(Cores.runDir(this), "tunnel.yml")
            conf.writeText(
                "tunnel:\n  mtu: $mtu\n  ipv4: 172.19.0.1\n  ipv6: 'fdfe:dcba:9876::1'\n" +
                    "socks5:\n  port: $port\n  address: 127.0.0.1\n  udp: 'udp'\n" +
                    "misc:\n  task-stack-size: 81920\n  log-level: warn\n"
            )
            if (!TProxyService.TProxyStartService(conf.absolutePath, pfd.fd)) {
                fail("TUN_FAILED", "tunnel library did not start", gen)
                return
            }
            if (gen != generation.get()) return
            since = System.currentTimeMillis()
            state = "connected"
            showNotification(label("connected"), cfg.optString("profileName"))
            emit(JSONObject().put("state", "connected").put("since", since).put("socksPort", port).put("profileId", profileId).put("core", coreName))
            watch(p, gen)
        } catch (e: Throwable) {
            Logs.add("app", "start failed: $e")
            fail("START_FAILED", e.toString(), gen)
        }
    }

    /** If the core dies while connected, tear the VPN down and tell the UI why. */
    private fun watch(p: Process, gen: Int) {
        Thread {
            try {
                p.waitFor()
            } catch (_: Exception) {
            }
            if (gen == generation.get() && !stopping && state == "connected") {
                shutdown("CORE_EXIT", Logs.tail("core", 6))
            }
        }.apply { isDaemon = true }.start()
    }

    private fun fail(code: String, detail: String, gen: Int) {
        if (gen != generation.get()) return
        shutdown(code, detail)
    }

    @Synchronized
    private fun teardown() {
        stopping = true
        try {
            if (TProxyService.TProxyIsRunning()) TProxyService.TProxyStopService()
        } catch (_: Throwable) {
        }
        try {
            tun?.close()
        } catch (_: Exception) {
        }
        tun = null
        Cores.stop("core")
        process = null
    }

    private fun shutdown(code: String?, detail: String?) {
        val gen = generation.incrementAndGet()
        teardown()
        // Finish on the main thread, where start commands are delivered as well: if a new connection
        // was requested while this one was being torn down, its service must not be stopped.
        mainHandler.post {
            if (generation.get() != gen) return@post
            state = "idle"; since = 0
            if (code != null) emit(JSONObject().put("state", "error").put("code", code).put("detail", detail ?: ""))
            else emit(JSONObject().put("state", "idle"))
            try {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } catch (_: Exception) {
            }
            // stops only if no newer start request is waiting to be delivered
            stopSelf(lastStartId)
        }
    }

    override fun onRevoke() {
        Thread { shutdown(null, null) }.start()
    }

    override fun onDestroy() {
        if (state != "idle") {
            generation.incrementAndGet()
            teardown()
            state = "idle"; since = 0
            emit(JSONObject().put("state", "idle"))
        }
        super.onDestroy()
    }

    /** Notification texts follow the language chosen inside the app. */
    private fun label(key: String): String {
        val fa = try { App.lang == "fa" } catch (e: Throwable) { false }
        return when (key) {
            "connecting" -> if (fa) "در حال اتصال…" else getString(R.string.notif_connecting)
            "connected" -> if (fa) "متصل" else getString(R.string.notif_connected)
            else -> if (fa) "قطع اتصال" else getString(R.string.notif_disconnect)
        }
    }

    private fun showNotification(title: String, text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.notif_channel), NotificationManager.IMPORTANCE_LOW))
        }
        val piFlags = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_UPDATE_CURRENT
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), piFlags)
        val stop = PendingIntent.getService(this, 1, Intent(this, SimorghVpnService::class.java).setAction(ACTION_STOP), piFlags)
        @Suppress("DEPRECATION")
        val nb = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        nb.setSmallIcon(R.drawable.ic_notif).setContentTitle((if (label("x") == "قطع اتصال") "پارادیس · " else "Paradis · ") + title).setContentText(text).setOngoing(true).setContentIntent(open)
            .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, label("disconnect"), stop).build())
        val n = nb.build()
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            else startForeground(NOTIF_ID, n)
        } catch (e: Exception) {
            Logs.add("app", "notification failed: ${e.message}")
        }
    }
}
