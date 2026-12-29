package com.simorgh.vpn

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.widget.RemoteViews

/** Connect / disconnect from outside the app: the Quick Settings tile and the home-screen widget. */
object Shortcuts {
    /** True when a tap cannot simply connect: no config yet, or Android still has to ask for VPN permission. */
    fun needsApp(ctx: Context): Boolean {
        if (App.profiles.isEmpty()) return true
        return try { VpnService.prepare(ctx) != null } catch (e: Exception) { true }
    }

    fun toggle(ctx: Context) {
        if (App.status.state == "disconnected") App.connect(null) else App.disconnect()
    }

    fun stateText(): String {
        val fa = App.lang == "fa"
        return when (App.status.state) {
            "connected" -> if (fa) "متصل" else "Connected"
            "connecting" -> if (fa) "در حال اتصال…" else "Connecting…"
            "disconnecting" -> if (fa) "در حال قطع…" else "Disconnecting…"
            else -> if (fa) "قطع" else "Off"
        }
    }

    fun appName(): String = if (App.lang == "fa") "پارادیس" else "Paradis"
}

class QuickTile : TileService() {
    override fun onStartListening() {
        App.init(applicationContext)
        render()
    }

    override fun onClick() {
        App.init(applicationContext)
        if (App.status.state == "disconnected" && Shortcuts.needsApp(this)) {
            val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
                else @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated") startActivityAndCollapse(open)
            } catch (e: Exception) {
                Logs.add("app", "tile: $e")
            }
            return
        }
        Shortcuts.toggle(this)
        render()
    }

    private fun render() {
        val tile = qsTile ?: return
        val state = App.status.state
        tile.state = if (state == "disconnected") Tile.STATE_INACTIVE else Tile.STATE_ACTIVE
        tile.label = Shortcuts.appName()
        if (Build.VERSION.SDK_INT >= 29) tile.subtitle = Shortcuts.stateText()
        tile.updateTile()
    }

    companion object {
        fun refresh(ctx: Context) {
            try { requestListeningState(ctx, ComponentName(ctx, QuickTile::class.java)) } catch (_: Throwable) { }
        }
    }
}

class ToggleWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        App.init(context.applicationContext)
        for (id in ids) manager.updateAppWidget(id, views(context))
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_TOGGLE) {
            App.init(context.applicationContext)
            Shortcuts.toggle(context.applicationContext)
        }
    }

    companion object {
        const val ACTION_TOGGLE = "com.simorgh.vpn.widget.TOGGLE"

        private fun views(ctx: Context): RemoteViews {
            val on = App.status.state == "connected"
            val busy = App.status.busy
            val v = RemoteViews(ctx.packageName, R.layout.widget_toggle)
            v.setTextViewText(R.id.w_title, App.selected?.name ?: Shortcuts.appName())
            v.setTextViewText(R.id.w_state, Shortcuts.stateText())
            v.setTextColor(R.id.w_state, if (on) 0xFF3FE3AC.toInt() else if (busy) 0xFFFFBE55.toInt() else 0xFFAAB2D5.toInt())
            v.setInt(R.id.w_icon, "setBackgroundResource", if (on) R.drawable.widget_knob_on else R.drawable.widget_knob)
            v.setInt(R.id.w_icon, "setColorFilter", if (on) 0xFF05281C.toInt() else if (busy) 0xFFFFBE55.toInt() else 0xFFAAB2D5.toInt())
            // a tap that cannot connect by itself (no config, or VPN permission not given yet) opens the app instead
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val tap = if (App.status.state == "disconnected" && Shortcuts.needsApp(ctx)) PendingIntent.getActivity(ctx, 1, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
            else PendingIntent.getBroadcast(ctx, 2, Intent(ctx, ToggleWidget::class.java).setAction(ACTION_TOGGLE), flags)
            v.setOnClickPendingIntent(R.id.w_root, tap)
            return v
        }

        fun refresh(ctx: Context) {
            try {
                val manager = AppWidgetManager.getInstance(ctx)
                val ids = manager.getAppWidgetIds(ComponentName(ctx, ToggleWidget::class.java))
                if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(ctx))
            } catch (_: Throwable) {
            }
        }
    }
}
