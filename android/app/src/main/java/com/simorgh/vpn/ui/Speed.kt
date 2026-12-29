package com.simorgh.vpn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.Net
import com.simorgh.vpn.R
import com.simorgh.vpn.core.Fmt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Locale

/** Measures the download speed for a few seconds: through the VPN when connected, otherwise of the plain connection. */
@Composable
fun SpeedSheet(onClose: () -> Unit) {
    val lang = LocalLang.current
    var run by remember { mutableIntStateOf(1) }
    var rate by remember { mutableDoubleStateOf(0.0) }
    var bytes by remember { mutableLongStateOf(0L) }
    var progress by remember { mutableFloatStateOf(0f) }
    var state by remember { mutableStateOf("running") } // running | done | failed
    val viaVpn = remember(run) { App.status.connected }
    LaunchedEffect(run) {
        state = "running"; rate = 0.0; bytes = 0; progress = 0f
        val port = if (App.status.connected) App.status.port else 0
        val r = withContext(Dispatchers.IO) { Net.speedTest(port, 7000) { bps, total, p -> rate = bps; bytes = total; progress = p } }
        rate = r.bytesPerSec; bytes = r.bytes; progress = 1f
        state = if (r.ok) "done" else "failed"
    }
    Sheet(tr("speed_title"), onClose) {
        Txt(tr(if (viaVpn) "speed_via_vpn" else "speed_direct"), size = 13.sp, color = pal.muted)
        Spacer(Modifier.height(18.dp))
        val mb = rate / 1048576
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            ValueUnit(Fmt.digits(String.format(Locale.US, if (mb >= 10) "%.1f" else "%.2f", mb), lang), "MB/s", 50.sp, 15.sp)
            Txt(Fmt.digits(String.format(Locale.US, "%.1f", rate * 8 / 1e6), lang) + " Mbps", size = 13.sp, color = pal.text2, ltr = true, align = TextAlign.Center, modifier = Modifier.padding(top = 4.dp))
        }
        Spacer(Modifier.height(18.dp))
        Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(pal.surface3)) {
            Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).height(6.dp).clip(CircleShape).background(Brush.horizontalGradient(listOf(pal.primary, pal.green))))
        }
        Spacer(Modifier.height(10.dp))
        val note = when (state) {
            "running" -> tr("speed_running")
            "failed" -> tr("speed_failed")
            // the heading already says which path was measured; mixing more Latin words in here scrambles the Persian line
            else -> Strings.get("speed_used", lang).replace("{v}", Fmt.isolate(Fmt.bytes(bytes.toDouble(), lang).toString()))
        }
        Txt(note, size = 12.5.sp, color = if (state == "failed") pal.redText else pal.muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn(tr("close"), onClose, Modifier.weight(1f), primary = false)
            Btn(tr("speed_again"), { run++ }, Modifier.weight(1f), icon = R.drawable.ic_l_refresh_cw, enabled = state != "running")
        }
    }
}
