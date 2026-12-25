package com.simorgh.vpn.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.UsageStore

@Composable
fun UsageScreen() {
    val lang = LocalLang.current
    var range by rememberSaveable { mutableStateOf("today") }
    var menu by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    val version = App.usageVersion
    val profiles = App.profiles
    val rep = remember(range, version, profiles) { App.usage.report(range, App.usageNames()) }
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("usage_title"), onBack = { Nav.back() }) { IconBtn(R.drawable.ic_l_ellipsis_vertical, { menu = true }) }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            // range picker
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(pal.surface).padding(4.dp)) {
                for ((id, label) in listOf("today" to "today", "yesterday" to "yesterday", "7" to "last_7", "30" to "last_30", "all" to "all_time")) {
                    val on = range == id
                    Box(Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(11.dp)).background(if (on) pal.primaryStrong else Color.Transparent).clickable { range = id }, contentAlignment = Alignment.Center) {
                        Txt(tr(label), size = 12.sp, weight = if (on) FontWeight.Bold else FontWeight.Medium, color = if (on) Color.White else pal.text2, maxLines = 1, align = TextAlign.Center)
                    }
                }
            }
            Spacer(Modifier.height(12.dp))

            // total
            val total = Fmt.bytes(rep.total, lang)
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Brush.linearGradient(listOf(Color(0xFF7C6BFF), Color(0xFF4F5EE8)))).padding(18.dp)) {
                Txt(tr("total_usage"), size = 13.sp, color = Color.White.copy(alpha = 0.8f), maxLines = 1)
                ValueUnit(total.value, total.unit, 34.sp, 14.sp, color = Color.White, unitColor = Color.White.copy(alpha = 0.85f), modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TotalTile(tr("download"), R.drawable.ic_l_arrow_down, Fmt.bytes(rep.down, lang).toString())
                    TotalTile(tr("upload"), R.drawable.ic_l_arrow_up, Fmt.bytes(rep.up, lang).toString())
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Stat(tr("connected_time"), Fmt.duration(rep.secs, lang), R.drawable.ic_l_clock, ltr = false)
                if (rep.hourly) Stat(tr("configs_used"), Fmt.int(rep.items.size.toLong(), lang), R.drawable.ic_l_layers)
                else Stat(tr("daily_avg"), Fmt.bytes(rep.perDay, lang).toString(), R.drawable.ic_l_gauge)
                Stat(tr(if (rep.hourly) "peak_hour" else "peak_day"), if (rep.peak.isEmpty()) "—" else Fmt.digits(rep.peak, lang), R.drawable.ic_l_zap)
            }
            Spacer(Modifier.height(10.dp))

            // chart
            Card {
                Column(Modifier.fillMaxWidth().padding(14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Txt(tr(when { rep.hourly -> "chart_hourly"; range == "all" -> "chart_monthly"; else -> "chart_daily" }), weight = FontWeight.Bold, size = 14.sp, maxLines = 1, modifier = Modifier.weight(1f))
                        Legend(pal.green, tr("download")); Spacer(Modifier.width(12.dp)); Legend(pal.primary, tr("upload"))
                    }
                    Spacer(Modifier.height(12.dp))
                    val peak = rep.bars.maxOfOrNull { it.up + it.down } ?: 0.0
                    if (peak <= 0) Box(Modifier.fillMaxWidth().height(120.dp), contentAlignment = Alignment.Center) { Txt(tr("no_usage"), color = pal.muted, size = 13.sp, align = TextAlign.Center) }
                    else {
                        Txt(Fmt.bytes(peak, lang).toString(), size = 10.sp, color = pal.muted, maxLines = 1, ltr = true)
                        BarChart(rep.bars, peak, Modifier.fillMaxWidth().height(120.dp))
                        // the time axis always runs left to right, like the bars above it
                        Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                            val labels = rep.bars.map { it.label }
                            val first = if (rep.hourly) "00:00" else labels.first()
                            val mid = if (rep.hourly) "12:00" else labels[labels.size / 2]
                            val last = if (rep.hourly) "23:00" else labels.last()
                            val (a, b) = if (isRtl) last to first else first to last
                            Txt(Fmt.digits(a, lang), size = 10.sp, color = pal.muted, maxLines = 1, ltr = true, align = if (isRtl) TextAlign.Right else TextAlign.Left, modifier = Modifier.weight(1f))
                            Txt(Fmt.digits(mid, lang), size = 10.sp, color = pal.muted, maxLines = 1, ltr = true, align = TextAlign.Center, modifier = Modifier.weight(1f))
                            Txt(Fmt.digits(b, lang), size = 10.sp, color = pal.muted, maxLines = 1, ltr = true, align = if (isRtl) TextAlign.Left else TextAlign.Right, modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))

            // per config
            Card {
                Column(Modifier.fillMaxWidth().padding(14.dp)) {
                    Txt(tr("usage_by_config"), weight = FontWeight.Bold, size = 14.sp, maxLines = 1)
                    Spacer(Modifier.height(6.dp))
                    if (rep.items.isEmpty()) Txt(tr("no_usage"), color = pal.muted, size = 13.sp, modifier = Modifier.padding(vertical = 14.dp))
                    val top = rep.items.firstOrNull()?.let { it.up + it.down } ?: 0.0
                    for (it in rep.items.take(30)) ConfigUsage(it, top)
                }
            }
        }
    }
    if (menu) Sheet("", { menu = false }) {
        SheetAction(R.drawable.ic_l_file_down, tr("export_csv"), sub = tr("export_csv_sub")) { menu = false; Ui.share?.invoke("simorgh-usage.csv", App.usage.csv()) }
        SheetAction(R.drawable.ic_l_trash_2, tr("reset_usage"), danger = true) { menu = false; confirm = true }
    }
    if (confirm) Confirm(tr("reset_usage"), tr("reset_usage_text"), tr("delete"), onDismiss = { confirm = false }) { App.resetUsage() }
}

@Composable
private fun RowScope.TotalTile(label: String, icon: Int, value: String) {
    Column(Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.14f)).padding(horizontal = 12.dp, vertical = 9.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Ic(icon, Color.White.copy(alpha = 0.85f), 13.dp); Spacer(Modifier.width(5.dp))
            Txt(label, size = 11.sp, color = Color.White.copy(alpha = 0.8f), maxLines = 1)
        }
        Txt(value, size = 15.sp, weight = FontWeight.Bold, color = Color.White, maxLines = 1, ltr = true, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun RowScope.Stat(label: String, value: String, icon: Int, ltr: Boolean = true) {
    Card(Modifier.weight(1f), radius = 16.dp) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
            Ic(icon, pal.primary, 15.dp)
            Spacer(Modifier.height(4.dp))
            Txt(value, size = 14.sp, weight = FontWeight.Bold, maxLines = 1, ltr = ltr, modifier = Modifier.fillMaxWidth())
            Txt(label, size = 11.sp, color = pal.muted, maxLines = 1)
        }
    }
}

@Composable
private fun Legend(color: Color, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(color)); Spacer(Modifier.width(5.dp))
        Txt(text, size = 11.sp, color = pal.muted, maxLines = 1)
    }
}

/** Stacked bars (download below, upload on top). Time always runs left to right. */
@Composable
private fun BarChart(bars: List<UsageStore.Bar>, peak: Double, modifier: Modifier) {
    val down = pal.green
    val up = pal.primary
    val track = pal.line
    Canvas(modifier) {
        val n = bars.size
        if (n == 0) return@Canvas
        val slot = size.width / n
        val bw = (slot * 0.62f).coerceAtMost(18.dp.toPx())
        val h = size.height
        drawLine(track, Offset(0f, h - 0.5f), Offset(size.width, h - 0.5f), strokeWidth = 1.dp.toPx())
        drawLine(track, Offset(0f, 0.5f), Offset(size.width, 0.5f), strokeWidth = 1.dp.toPx())
        for ((i, b) in bars.withIndex()) {
            val x = i * slot + (slot - bw) / 2
            val hd = (b.down / peak * (h - 2)).toFloat()
            val hu = (b.up / peak * (h - 2)).toFloat()
            val r = CornerRadius(bw / 3, bw / 3)
            if (hd + hu <= 0f) { drawRoundRect(track, Offset(x, h - 2.dp.toPx()), Size(bw, 2.dp.toPx()), r); continue }
            if (hd > 0f) drawRoundRect(down, Offset(x, h - hd), Size(bw, hd), r)
            if (hu > 0f) drawRoundRect(up, Offset(x, h - hd - hu), Size(bw, hu.coerceAtLeast(1.5f)), r)
        }
    }
}

@Composable
private fun ConfigUsage(it: UsageStore.Item, top: Double) {
    val lang = LocalLang.current
    val sum = it.up + it.down
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Flag(it.country, 34.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(it.name, size = 13.5.sp, weight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                Txt(Fmt.bytes(sum, lang).toString(), size = 13.sp, weight = FontWeight.Bold, maxLines = 1, ltr = true)
            }
            Spacer(Modifier.height(5.dp))
            Box(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape).background(pal.surface3)) {
                Box(Modifier.fillMaxWidth(if (top > 0) (sum / top).toFloat().coerceIn(0.02f, 1f) else 0f).height(5.dp).clip(CircleShape).background(pal.primary))
            }
            Spacer(Modifier.height(4.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Txt("↓ ${Fmt.bytes(it.down, lang)}   ↑ ${Fmt.bytes(it.up, lang)}", size = 11.sp, color = pal.muted, maxLines = 1, ltr = true)
                Spacer(Modifier.width(10.dp))
                Ic(R.drawable.ic_l_clock, pal.muted, 11.dp)
                Spacer(Modifier.width(4.dp))
                Txt(Fmt.duration(it.secs, lang), size = 11.sp, color = pal.muted, maxLines = 1)
            }
        }
    }
}
