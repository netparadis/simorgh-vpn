package com.simorgh.vpn.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.Status
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.Geo
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.s
import kotlinx.coroutines.delay

/** Current time, refreshed every second while [active]. */
@Composable
fun rememberNow(active: Boolean): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(active) {
        while (active) { now = System.currentTimeMillis(); delay(1000) }
    }
    return now
}

@Composable
fun HomeScreen() {
    val st = App.status
    val sel = App.selected
    val lang = LocalLang.current
    val animate = !App.settings.b("reduceMotion")
    val others = remember(App.profiles) { App.profiles.mapNotNull { it.country }.toSet() }
    // where the map may put its markers: below the status chip, above the connect button
    val bandTop = remember { mutableFloatStateOf(0f) }
    val bandBottom = remember { mutableFloatStateOf(0f) }
    val bg = pal.bg
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val compact = maxHeight < 700.dp
        WorldMap(Modifier.fillMaxSize(), selected = sel?.country, state = st.state, others = others, animate = animate, topSafe = { bandTop.floatValue }, bottomSafe = { bandBottom.floatValue }, pinScale = if (compact) 0.78f else 1f,
            card = { code, close -> CountryCard(code, close) })
        // the map fades out behind the lower half, so the texts there stay readable
        Canvas(Modifier.fillMaxSize()) {
            val y = bandBottom.floatValue
            if (y > 0f) {
                drawRect(Brush.verticalGradient(listOf(Color.Transparent, bg.copy(alpha = 0.94f)), startY = y - 36.dp.toPx(), endY = y + 76.dp.toPx()), topLeft = Offset(0f, y - 36.dp.toPx()), size = Size(size.width, 112.dp.toPx()))
                drawRect(bg.copy(alpha = 0.94f), topLeft = Offset(0f, y + 76.dp.toPx()), size = Size(size.width, size.height - y - 76.dp.toPx()))
            }
        }
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            // ---- header
            Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(R.mipmap.ic_launcher), contentDescription = null, modifier = Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)))
                Spacer(Modifier.width(10.dp))
                Txt(tr("app_name"), size = 20.sp, weight = FontWeight.Bold, maxLines = 1, modifier = Modifier.weight(1f))
                IconBtn(if (pal.dark) R.drawable.ic_l_sun else R.drawable.ic_l_moon, { App.setSetting("theme", if (App.settings.s("theme") == "light") "dark" else "light") })
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier.size(40.dp).clip(CircleShape).background(pal.surface2).border(1.dp, pal.line, CircleShape).clickable { App.setSetting("language", if (lang == "fa") "en" else "fa") },
                    contentAlignment = Alignment.Center
                ) { Txt(if (lang == "fa") "EN" else "فا", size = 12.sp, weight = FontWeight.Bold, color = pal.text2, align = TextAlign.Center) }
            }
            StatusChip(st, Modifier.align(Alignment.CenterHorizontally).onGloballyPositioned { bandTop.floatValue = it.boundsInRoot().bottom })
            Spacer(Modifier.weight(1f))

            // ---- messages
            Column(Modifier.padding(horizontal = 16.dp)) {
                AnimatedVisibility(st.errorCode != null, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) { ErrorBanner(st) }
                // the tunnel is up but nothing comes back through it: tell the user instead of looking "connected"
                val health = App.health
                AnimatedVisibility(st.connected && health == "server", enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) { NoReplyBanner() }
                // this device itself has no working internet (shown whether or not the VPN is on)
                AnimatedVisibility(health == "offline" && !st.busy, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) { OfflineBanner() }
                // say so when things are fine again
                val lang = LocalLang.current
                var last by remember { mutableStateOf("") }
                LaunchedEffect(health) { if (last.isNotEmpty() && health.isEmpty()) Toasts.show(Strings.get("net_back", lang), "ok"); last = health }
            }

            // ---- power button
            ConnectSlider(st, animate, Modifier.padding(horizontal = 16.dp).onGloballyPositioned { bandBottom.floatValue = it.boundsInRoot().top })
            Spacer(Modifier.height(if (compact) 8.dp else 14.dp))

            // ---- server, speeds, usage
            Column(Modifier.padding(horizontal = 16.dp)) {
                if (sel == null) {
                    Card(onClick = { Ui.showAdd() }) {
                        Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(46.dp).clip(CircleShape).background(pal.primarySoft), contentAlignment = Alignment.Center) { Ic(R.drawable.ic_l_plus, pal.primary, 22.dp) }
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Txt(tr("home_add_title"), weight = FontWeight.Bold, size = 15.sp, maxLines = 1)
                                Txt(tr("home_add_text"), size = 12.sp, color = pal.muted, maxLines = 2)
                            }
                            Forward()
                        }
                    }
                } else {
                    Card(onClick = { Nav.go("locations") }) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Flag(sel.country, 46.dp)
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Txt(sel.name, weight = FontWeight.Bold, size = 15.sp, maxLines = 1)
                                val country = if (sel.country != null) Geo.displayName(sel.country, lang) else ""
                                Txt(listOf(country, sel.desc).filter { it.isNotEmpty() }.joinToString(" · "), size = 12.sp, color = pal.muted, maxLines = 1)
                            }
                            Spacer(Modifier.width(8.dp))
                            // a failed latency probe is not shown as "failed" when the exit IP could still be looked up through the tunnel
                            val live = st.connected && st.profileId == sel.id
                            val ms = if (live && App.health.isNotEmpty()) -1 else if (live && st.delay > 0) st.delay else if (live) null else App.pings[sel.id]
                            PingBadge(ms, App.pinging.contains(sel.id) || (st.connected && st.delay == 0 && st.profileId == sel.id))
                            Spacer(Modifier.width(6.dp))
                            Forward()
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                val sp = App.speed
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SpeedTile(tr("download"), R.drawable.ic_l_arrow_down, pal.green, sp.down, sp.downHistory, st.connected)
                    SpeedTile(tr("upload"), R.drawable.ic_l_arrow_up, pal.primary, sp.up, sp.upHistory, st.connected)
                }
                if (!compact) {
                    Spacer(Modifier.height(10.dp))
                    val today = remember(App.usageVersion) { App.usage.report("today").total }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Card(Modifier.weight(1.7f), onClick = { Nav.open("usage") }, radius = 16.dp) {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Ic(R.drawable.ic_l_chart_no_axes_column, pal.primary, 18.dp)
                                Spacer(Modifier.width(10.dp))
                                Txt(tr("usage_title"), weight = FontWeight.Medium, size = 13.sp, maxLines = 1, modifier = Modifier.weight(1f))
                                Txt(Fmt.bytes(today, lang).toString(), size = 13.sp, weight = FontWeight.SemiBold, maxLines = 1, ltr = true)
                            }
                        }
                        Card(Modifier.weight(1f), onClick = { Ui.speedSheet = true }, radius = 16.dp) {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                                Ic(R.drawable.ic_l_gauge, pal.primary, 18.dp)
                                Spacer(Modifier.width(8.dp))
                                Txt(tr("speed_title"), weight = FontWeight.Medium, size = 13.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
private fun StatusChip(st: Status, modifier: Modifier) {
    val lang = LocalLang.current
    val now = rememberNow(st.connected)
    val (icon, tint, text) = when (st.state) {
        "connected" -> if (App.health.isNotEmpty()) Triple(R.drawable.ic_l_triangle_alert, pal.amberText, tr(if (App.health == "offline") "chip_offline" else "chip_server")) else Triple(R.drawable.ic_l_shield_check, pal.greenText, Fmt.clock(maxOf(0L, (now - st.since) / 1000), lang))
        "connecting" -> Triple(R.drawable.ic_l_shield, pal.amberText, tr(when (st.stage) { "tun" -> "stage_tun"; else -> "stage_core" }))
        "disconnecting" -> Triple(R.drawable.ic_l_shield, pal.amberText, tr("disconnecting"))
        else -> Triple(R.drawable.ic_l_shield_off, pal.muted, tr("not_protected"))
    }
    Row(
        modifier.padding(top = 2.dp).clip(CircleShape).background(pal.surface.copy(alpha = 0.86f)).border(1.dp, pal.line, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Ic(icon, tint, 16.dp)
        Spacer(Modifier.width(8.dp))
        Txt(text, size = 13.sp, color = if (st.connected) tint else pal.text2, weight = FontWeight.SemiBold, maxLines = 1, ltr = st.connected && App.health.isEmpty())
        if (st.connected && st.ip.isNotEmpty()) {
            Box(Modifier.padding(horizontal = 10.dp).width(1.dp).height(14.dp).background(pal.line2))
            Txt(st.ip, size = 12.sp, color = pal.text2, maxLines = 1, ltr = true, mono = true)
        }
    }
}

@Composable
private fun ErrorBanner(st: Status) {
    val shape = RoundedCornerShape(16.dp)
    Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().clip(shape).background(pal.surface).border(1.dp, pal.red.copy(alpha = 0.45f), shape).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Ic(R.drawable.ic_l_triangle_alert, pal.redText, 20.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Txt(errorText(st.errorCode ?: ""), size = 13.sp, weight = FontWeight.SemiBold, color = pal.redText)
            if (st.errorDetail.isNotEmpty()) Txt(st.errorDetail.lines().last().substringAfterLast(" > ").take(160), size = 11.sp, color = pal.muted, maxLines = 2, ltr = true, mono = true)
        }
        Spacer(Modifier.width(8.dp))
        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(pal.surface2).clickable { Nav.open("logs") }.padding(horizontal = 10.dp, vertical = 6.dp)) {
            Txt(tr("logs"), size = 12.sp, color = pal.text2, weight = FontWeight.Medium, maxLines = 1)
        }
    }
}

@Composable
private fun OfflineBanner() {
    val shape = RoundedCornerShape(16.dp)
    Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().clip(shape).background(pal.surface).border(1.dp, pal.amber.copy(alpha = 0.45f), shape).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Ic(R.drawable.ic_l_wifi_off, pal.amberText, 20.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Txt(tr("net_offline_title"), size = 13.sp, weight = FontWeight.SemiBold, color = pal.amberText)
            Txt(tr("net_offline_text"), size = 12.sp, color = pal.muted)
        }
    }
}

@Composable
private fun NoReplyBanner() {
    val shape = RoundedCornerShape(16.dp)
    Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().clip(shape).background(pal.surface).border(1.dp, pal.amber.copy(alpha = 0.45f), shape).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Ic(R.drawable.ic_l_triangle_alert, pal.amberText, 20.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Txt(tr("no_reply_title"), size = 13.sp, weight = FontWeight.SemiBold, color = pal.amberText)
            Txt(tr("no_reply_text"), size = 12.sp, color = pal.muted)
        }
        Spacer(Modifier.width(8.dp))
        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(pal.surface2).clickable { Nav.go("locations") }.padding(horizontal = 10.dp, vertical = 6.dp)) {
            Txt(tr("nav_locations"), size = 12.sp, color = pal.text2, weight = FontWeight.Medium, maxLines = 1)
        }
    }
}

@Composable
fun errorText(code: String): String = tr(
    when (code) {
        "NO_PROFILE" -> "err_no_profile"
        "UNSUPPORTED" -> "err_unsupported"
        "CHAIN_UNSUPPORTED" -> "err_chain_unsupported"
        "CHAIN_MISSING" -> "err_chain_missing"
        "VPN_DENIED" -> "err_vpn_denied"
        "TUN_FAILED" -> "err_tun"
        "CORE_EXIT" -> "err_core_exit"
        "START_FAILED" -> "err_start"
        else -> "err_generic"
    }
)

@Composable
private fun RowScope.SpeedTile(label: String, icon: Int, color: Color, bytesPerSec: Double, history: FloatArray, active: Boolean) {
    val lang = LocalLang.current
    val v = Fmt.speed(if (active) bytesPerSec else 0.0, lang)
    Card(Modifier.weight(1f), radius = 16.dp) {
        Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Ic(icon, color, 15.dp)
                Spacer(Modifier.width(6.dp))
                Txt(label, size = 12.sp, color = pal.muted, maxLines = 1)
            }
            ValueUnit(v.value, v.unit, 21.sp, 11.sp, modifier = Modifier.fillMaxWidth())
            Sparkline(history, color, Modifier.fillMaxWidth().height(22.dp))
        }
    }
}

@Composable
private fun Sparkline(values: FloatArray, color: Color, modifier: Modifier) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val base = h - 1.dp.toPx()
        if (values.size < 2 || values.all { it <= 0f }) {
            drawLine(color.copy(alpha = 0.25f), Offset(0f, base), Offset(w, base), strokeWidth = 1.5f.dp.toPx(), cap = StrokeCap.Round)
            return@Canvas
        }
        val peak = values.max().coerceAtLeast(1f)
        val n = 40
        val step = w / (n - 1)
        val x0 = w - step * (values.size - 1)
        val line = Path()
        for (i in values.indices) {
            val x = x0 + i * step
            val y = base - (values[i] / peak) * (h - 4.dp.toPx())
            if (i == 0) line.moveTo(x, y) else line.lineTo(x, y)
        }
        val area = Path().apply { addPath(line); lineTo(w, base); lineTo(x0, base); close() }
        drawPath(area, Brush.verticalGradient(listOf(color.copy(alpha = 0.28f), Color.Transparent)))
        drawPath(line, color, style = Stroke(1.6f.dp.toPx(), cap = StrokeCap.Round))
    }
}

/** The small card of one country on the globe: how many configs, the best ping, and a button for the fastest one. */
@Composable
private fun CountryCard(code: String, close: () -> Unit) {
    val lang = LocalLang.current
    val st = App.status
    val list = App.profiles.filter { it.country == code && it.supported }
    val best = list.mapNotNull { App.pings[it.id] }.filter { it > 0 }.minOrNull()
    val here = st.connected && list.any { it.id == st.profileId }
    val shape = RoundedCornerShape(18.dp)
    Row(
        Modifier.shadow(10.dp, shape).clip(shape).background(pal.surface).border(1.dp, pal.line, shape).pointerInput(Unit) { detectTapGestures { } }.padding(start = 12.dp, end = 10.dp, top = 9.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Flag(code, 30.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.widthIn(max = 150.dp)) {
            Txt(Geo.displayName(code, lang), size = 13.sp, weight = FontWeight.SemiBold, maxLines = 1)
            val meta = Strings.get("map_configs", lang).replace("{n}", Fmt.int(list.size.toLong(), lang)) + (if (best != null) "  ·  " + Fmt.isolate(Fmt.int(best.toLong(), lang) + " ms") else "")
            Txt(meta, size = 11.sp, color = pal.muted, maxLines = 1)
        }
        Spacer(Modifier.width(10.dp))
        if (here) Chip(tr("connected"), pal.greenText, pal.greenSoft)
        else Btn(tr("map_connect"), {
            App.connectBest(list.map { it.id }) { r ->
                when {
                    r.ok -> { Toasts.show(Strings.get("best_done", lang).replace("{name}", r.detail).replace("{ms}", Fmt.int(r.count.toLong(), lang)), "ok"); close() }
                    r.code == "NONE_WORKING" -> Toasts.show(Strings.get("best_none", lang), "error")
                    else -> { }
                }
            }
        }, height = 34.dp, loading = App.bestRunning, enabled = list.isNotEmpty() && !st.busy)
    }
}
