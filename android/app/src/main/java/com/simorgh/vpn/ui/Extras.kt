package com.simorgh.vpn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.ProfileView
import com.simorgh.vpn.R
import com.simorgh.vpn.core.ConnLog
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.b
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Picks the first server of a two-server chain. */
@Composable
fun ChainSheet(p: ProfileView, onClose: () -> Unit) {
    val lang = LocalLang.current
    var query by remember { mutableStateOf("") }
    val list = remember(query, App.profiles) {
        val q = query.trim().lowercase()
        App.profiles.filter { it.id != p.id && it.protocol != "custom" && (q.isEmpty() || it.name.lowercase().contains(q) || it.address.lowercase().contains(q)) }
    }
    fun pick(via: String) {
        val r = App.setVia(p.id, via)
        if (r.ok) { Toasts.show(Strings.get(if (via.isEmpty()) "chain_removed" else "chain_set", lang), "ok"); onClose() } else Toasts.show(Strings.get("err_chain_unsupported", lang), "error")
    }
    Sheet(tr("chain_title"), onClose) {
        Txt(Strings.get("chain_help", lang).replace("{n}", Fmt.isolate(p.name)), size = 12.5.sp, color = pal.muted, lineHeight = 21.sp)
        Spacer(Modifier.height(10.dp))
        Field(query, { query = it }, placeholder = tr("search_configs"), leading = R.drawable.ic_l_search)
        Spacer(Modifier.height(6.dp))
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 340.dp)) {
            if (query.isEmpty()) item(key = "none") {
                PickRow(p.via == null, { Box(Modifier.size(36.dp).clip(CircleShape).background(pal.surface2), contentAlignment = Alignment.Center) { Ic(R.drawable.ic_l_x, pal.muted, 17.dp) } }, tr("chain_none"), "") { pick("") }
            }
            items(list, key = { it.id }) { x -> PickRow(p.via == x.id, { Flag(x.country, 36.dp) }, x.name, x.desc) { pick(x.id) } }
        }
    }
}

@Composable
private fun PickRow(on: Boolean, icon: @Composable () -> Unit, title: String, sub: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(if (on) pal.primarySoft else pal.surface).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        icon()
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, size = 14.sp, weight = FontWeight.Medium, maxLines = 1)
            if (sub.isNotEmpty()) Txt(sub, size = 11.5.sp, color = pal.muted, maxLines = 1)
        }
        if (on) Ic(R.drawable.ic_l_check, pal.primary, 18.dp)
    }
}

/** Creates a free Cloudflare WARP config. */
@Composable
fun WarpSheet(onClose: () -> Unit) {
    val lang = LocalLang.current
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf("") }
    val stage = App.warpStage
    Sheet(tr("warp_title"), onClose) {
        Txt(tr("warp_help"), size = 13.sp, color = pal.text2, lineHeight = 23.sp)
        Spacer(Modifier.height(10.dp))
        Txt(tr("warp_tos"), size = 12.sp, color = pal.muted)
        Txt(tr("warp_tos_link"), size = 12.sp, color = pal.primary, weight = FontWeight.SemiBold, modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { Ui.openUrl?.invoke("https://www.cloudflare.com/application/terms/") }.padding(vertical = 6.dp))
        if (stage.isNotEmpty()) {
            val m = Regex("scan:(\\d+)/(\\d+)").find(stage)
            Txt(if (m == null) tr("warp_register") else Fmt.digits(Strings.get("warp_scan", lang).replace("{a}", m.groupValues[1]).replace("{b}", m.groupValues[2]), lang), size = 13.sp, weight = FontWeight.SemiBold, modifier = Modifier.padding(top = 6.dp))
        }
        if (error.isNotEmpty()) Txt(error, size = 12.5.sp, color = pal.redText, modifier = Modifier.padding(top = 6.dp))
        Spacer(Modifier.height(16.dp))
        Btn(tr("warp_go"), {
            error = ""
            scope.launch {
                val r = App.addWarp()
                if (!r.ok) { if (r.code != "BUSY") error = Strings.get("warp_fail", lang) }
                else {
                    onClose(); Nav.go("locations")
                    if (r.count > 0) Toasts.show(Strings.get("warp_ok", lang), "ok") else Toasts.show(Strings.get("warp_no_answer", lang), "info")
                }
            }
        }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_zap, loading = stage.isNotEmpty(), enabled = stage.isEmpty())
    }
}

/** Which sites are in use right now, and whether they go through the VPN, directly, or are blocked. */
@Composable
fun ConnectionsScreen() {
    val lang = LocalLang.current
    var rows by remember { mutableStateOf<List<ConnLog.Row>>(emptyList()) }
    var filter by rememberSaveable { mutableStateOf("all") }
    LaunchedEffect(Unit) { while (true) { rows = App.connections(); delay(1500) } }
    val logging = App.settings.b("connLog")
    val shown = rows.filter { filter == "all" || it.route == filter }
    val now = System.currentTimeMillis()
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("conns"), onBack = { Nav.back() }) { IconBtn(R.drawable.ic_l_trash_2, { App.clearConnections(); rows = emptyList() }) }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (k in listOf("all", "proxy", "direct", "block")) FilterChip(tr(if (k == "all") "filter_all" else "route_$k"), filter == k) { filter = k }
        }
        LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item(key = "log") { ConnSwitch(tr("conns_log"), tr("conns_log_sub"), logging) { App.setConnLog(it); if (!it) rows = emptyList() } }
            if (logging && (App.status.core == "xray" || App.settings.b("connNames"))) item(key = "names") { ConnSwitch(tr("conns_names"), tr("conns_names_sub"), App.settings.b("connNames")) { App.setSetting("connNames", it) } }
            if (shown.isEmpty()) item { Empty(R.drawable.ic_l_activity, tr(if (!logging) "conns_log_off" else if (App.status.connected) "conns_empty" else "conns_off"), "") }
            items(shown, key = { "${it.host}:${it.port}|${it.route}" }) { r ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(pal.surface).border(1.dp, pal.line, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(if (r.live > 0 || now - r.last < 5000) pal.green else pal.surface3))
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Txt(r.host, size = 13.5.sp, weight = FontWeight.Medium, maxLines = 1)
                        val parts = arrayListOf(Fmt.isolate("${r.net}:${r.port}"))
                        if (r.n > 1) parts.add(Fmt.isolate("×" + Fmt.int(r.n.toLong(), lang)))
                        if (r.up + r.down > 0) parts.add(Fmt.isolate(Fmt.bytes((r.up + r.down).toDouble(), lang).toString()))
                        Txt(parts.joinToString("  "), size = 11.5.sp, color = pal.muted, maxLines = 1)
                    }
                    Spacer(Modifier.width(10.dp))
                    when (r.route) { "direct" -> Chip(tr("route_direct"), pal.greenText, pal.greenSoft); "block" -> Chip(tr("route_block"), pal.redText, pal.redSoft); else -> Chip(tr("route_proxy"), pal.primary, pal.primarySoft) }
                }
            }
        }
    }
}

@Composable
private fun ConnSwitch(title: String, sub: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(pal.surface2).clickable { onChange(!on) }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Txt(title, size = 13.5.sp, weight = FontWeight.Medium, maxLines = 1)
            Txt(sub, size = 11.5.sp, color = pal.muted)
        }
        Spacer(Modifier.width(12.dp))
        Toggle(on, onChange)
    }
}
