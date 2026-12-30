package com.simorgh.vpn.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.simorgh.vpn.App
import com.simorgh.vpn.ProfileView
import com.simorgh.vpn.R
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.Geo
import kotlinx.coroutines.launch

@Composable
fun LocationsScreen() {
    val lang = LocalLang.current
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf("all") }
    var sortByPing by rememberSaveable { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf("") }
    val all = App.profiles
    val subs = App.subs
    val st = App.status
    // the latency map is read here only when sorting, so ordinary test results do not rebuild the list
    val pingKey = if (sortByPing) App.pings.toMap() else null
    val list = remember(all, query, filter, sortByPing, pingKey, lang) {
        val q = query.trim().lowercase()
        var l = all.filter { p ->
            when (filter) { "all" -> true; "fav" -> p.favorite; "manual" -> p.subId == null; else -> p.subId == filter } &&
                (q.isEmpty() || p.name.lowercase().contains(q) || p.desc.lowercase().contains(q) || p.address.lowercase().contains(q) ||
                    (p.country != null && (Geo.displayName(p.country, "fa").contains(q) || Geo.displayName(p.country, "en").lowercase().contains(q))))
        }
        if (pingKey != null) l = l.sortedBy { val ms = pingKey[it.id]; if (ms == null) Int.MAX_VALUE - 1 else if (ms <= 0) Int.MAX_VALUE else ms }
        l
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            TopBar(tr("nav_locations")) {
                if (all.isNotEmpty()) {
                    val running = App.pingRunning
                    Row(
                        Modifier.height(40.dp).clip(CircleShape).background(if (running) pal.amberSoft else pal.surface2).border(1.dp, pal.line, CircleShape)
                            .clickable { if (running) App.stopPing() else App.ping(list.map { it.id }) }.padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Ic(if (running) R.drawable.ic_l_x else R.drawable.ic_l_activity, if (running) pal.amberText else pal.primary, 17.dp)
                        Spacer(Modifier.width(6.dp))
                        Txt(tr(if (running) "stop" else "ping_all"), size = 13.sp, color = if (running) pal.amberText else pal.text, weight = FontWeight.Medium, maxLines = 1)
                    }
                    IconBtn(R.drawable.ic_l_ellipsis_vertical, { menu = true })
                }
            }
            if (all.isEmpty()) {
                Empty(R.drawable.ic_l_earth, tr("empty_configs_title"), tr("empty_configs_text"), Modifier.padding(top = 40.dp)) {
                    Btn(tr("add_config"), { Ui.showAdd() }, icon = R.drawable.ic_l_plus)
                }
            } else {
                Field(query, { query = it }, Modifier.padding(horizontal = 16.dp), placeholder = tr("search_configs"), leading = R.drawable.ic_l_search,
                    trailing = if (query.isNotEmpty()) ({ Ic(R.drawable.ic_l_x, pal.muted, 18.dp, Modifier.clip(CircleShape).clickable { query = "" }) }) else null)
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(tr("filter_all") + " " + Fmt.int(all.size.toLong(), lang), filter == "all") { filter = "all" }
                    if (all.any { it.favorite }) FilterChip(tr("filter_fav"), filter == "fav") { filter = "fav" }
                    if (subs.isNotEmpty() && all.any { it.subId == null }) FilterChip(tr("filter_manual"), filter == "manual") { filter = "manual" }
                    for (s in subs) FilterChip(s.name, filter == s.id) { filter = s.id }
                }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 96.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (list.size >= 2) item(key = "best") {
                        BestRow(list.size, App.bestRunning) {
                            App.connectBest(list.map { it.id }) { r ->
                                when {
                                    r.ok -> { Toasts.show(Strings.get("best_done", lang).replace("{name}", r.detail).replace("{ms}", Fmt.int(r.count.toLong(), lang)), "ok"); Nav.go("home") }
                                    r.code == "NONE_WORKING" -> Toasts.show(Strings.get("best_none", lang), "error")
                                    r.code == "BUSY" -> { }
                                    else -> Nav.go("home")
                                }
                            }
                        }
                    }
                    items(list, key = { it.id }) { p ->
                        ProfileRow(
                            p, selected = p.id == App.selectedId, connected = st.connected && st.profileId == p.id,
                            onClick = click@{
                                if (!p.supported) { Toasts.show(Strings.get("err_unsupported", lang), "error"); return@click }
                                val wasActive = st.state != "disconnected" && st.profileId == p.id
                                App.select(p.id)
                                if (!wasActive && App.status.state == "disconnected") App.connect(p.id)
                                Nav.go("home")
                            },
                            onMore = { Ui.profileSheetMode = ""; Ui.profileSheet = p.id }
                        )
                    }
                    if (list.isEmpty()) item { Txt(tr("no_results"), color = pal.muted, size = 13.sp, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 40.dp)) }
                }
            }
        }
        if (all.isNotEmpty()) {
            Row(
                Modifier.align(Alignment.BottomEnd).padding(18.dp).height(52.dp).clip(RoundedCornerShape(18.dp)).background(pal.orange).clickable { Ui.showAdd() }.padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Ic(R.drawable.ic_l_plus, Color.White, 20.dp)
                Spacer(Modifier.width(8.dp))
                Txt(tr("add"), color = Color.White, weight = FontWeight.Bold, size = 14.sp, maxLines = 1)
            }
        }
    }

    if (menu) Sheet("", { menu = false }) {
        SheetAction(R.drawable.ic_l_gauge, tr(if (sortByPing) "sort_default" else "sort_ping")) { sortByPing = !sortByPing; menu = false }
        SheetAction(R.drawable.ic_l_copy, tr("copy_all_links")) { App.copy(App.links(list.map { it.id })); Toasts.show(Strings.get("copied", lang), "ok"); menu = false }
        if (list.any { (App.pings[it.id] ?: 1) <= 0 }) SheetAction(R.drawable.ic_l_eraser, tr("delete_failed"), danger = true) { menu = false; confirmClear = "failed" }
        SheetAction(R.drawable.ic_l_trash_2, tr("delete_shown"), danger = true) { menu = false; confirmClear = "shown" }
    }
    if (confirmClear.isNotEmpty()) {
        val ids = if (confirmClear == "failed") list.filter { (App.pings[it.id] ?: 1) <= 0 }.map { it.id } else list.map { it.id }
        Confirm(tr("delete_title"), Strings.get("delete_many_text", lang).replace("{n}", Fmt.int(ids.size.toLong(), lang)), tr("delete"), onDismiss = { confirmClear = "" }) { App.delete(ids) }
    }
    App.profile(Ui.profileSheet)?.let { p -> ProfileSheet(p) { Ui.profileSheet = null; Ui.profileSheetMode = "" } }
}

/** "Connect to the fastest": tests the configs of the current list and connects to the best one. */
@Composable
private fun BestRow(count: Int, running: Boolean, onClick: () -> Unit) {
    val lang = LocalLang.current
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(Brush.horizontalGradient(listOf(pal.surface2, pal.primarySoft))).border(1.dp, pal.primary.copy(alpha = 0.4f), shape)
            .clickable(enabled = !running, onClick = onClick).padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(pal.primarySoft), contentAlignment = Alignment.Center) {
            if (running) CircularProgressIndicator(Modifier.size(18.dp), color = pal.primary, strokeWidth = 2.dp) else Ic(R.drawable.ic_l_zap, pal.primary, 20.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(tr(if (running) "best_running" else "best_title"), weight = FontWeight.SemiBold, size = 14.sp, maxLines = 1)
            Txt(Strings.get("best_sub", lang).replace("{n}", Fmt.int(count.toLong(), lang)), size = 11.5.sp, color = pal.muted, maxLines = 1)
        }
        if (!running) Forward(pal.primary)
    }
}

@Composable
fun FilterChip(text: String, on: Boolean, onClick: () -> Unit) {
    Box(Modifier.height(34.dp).clip(CircleShape).background(if (on) pal.primarySoft else pal.surface).border(1.dp, if (on) pal.primary.copy(alpha = 0.5f) else pal.line, CircleShape).clickable(onClick = onClick).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
        Txt(text, size = 12.5.sp, color = if (on) pal.primary else pal.text2, weight = FontWeight.Medium, maxLines = 1)
    }
}

@Composable
private fun ProfileRow(p: ProfileView, selected: Boolean, connected: Boolean, onClick: () -> Unit, onMore: () -> Unit) {
    val lang = LocalLang.current
    val shape = RoundedCornerShape(16.dp)
    val border = if (connected) pal.green.copy(alpha = 0.6f) else if (selected) pal.primary.copy(alpha = 0.6f) else pal.line
    Row(
        Modifier.fillMaxWidth().clip(shape).background(if (selected) pal.surface2 else pal.surface).border(1.dp, border, shape).clickable(onClick = onClick).padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box {
            Flag(p.country, 40.dp)
            if (connected) Box(Modifier.align(Alignment.BottomEnd).size(12.dp).clip(CircleShape).background(pal.surface).padding(2.dp).clip(CircleShape).background(pal.green))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(p.name, weight = FontWeight.SemiBold, size = 14.sp, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
                if (p.favorite) { Spacer(Modifier.width(6.dp)); Ic(R.drawable.ic_l_star, pal.amber, 13.dp) }
            }
            val country = if (p.country != null) Geo.displayName(p.country, lang) else ""
            Txt(listOf(country, p.desc, if (p.via == null) "" else if (p.viaName != null) Strings.get("via_tag", lang).replace("{n}", Fmt.isolate(p.viaName)) else Strings.get("via_gone", lang)).filter { it.isNotEmpty() }.joinToString(" · "), size = 11.5.sp, color = if (p.supported) pal.muted else pal.redText, maxLines = 1)
        }
        Spacer(Modifier.width(8.dp))
        if (!p.supported) Chip(tr("unsupported"), pal.muted, pal.surface3) else PingBadge(App.pings[p.id], App.pinging.contains(p.id))
        Box(Modifier.size(40.dp).clip(CircleShape).clickable(onClick = onMore), contentAlignment = Alignment.Center) { Ic(R.drawable.ic_l_ellipsis_vertical, pal.muted, 18.dp) }
    }
}

@Composable
private fun ProfileSheet(p: ProfileView, onClose: () -> Unit) {
    val lang = LocalLang.current
    val mode = Ui.profileSheetMode
    var confirm by remember { mutableStateOf(false) }
    when (mode) {
        "edit" -> { EditSheet(p, onClose); return }
        "qr" -> { QrSheet(p, onClose); return }
        "chain" -> { ChainSheet(p, onClose); return }
    }
    Sheet(p.name, onClose) {
        Txt("${p.address}:${p.port}", size = 12.sp, color = pal.muted, maxLines = 1, ltr = true, mono = true, modifier = Modifier.fillMaxWidth())
        if (p.insecure) {
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(pal.amberSoft).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Ic(R.drawable.ic_l_triangle_alert, pal.amberText, 16.dp); Spacer(Modifier.width(8.dp)); Txt(tr("insecure_note"), size = 12.sp, color = pal.amberText)
            }
        }
        Spacer(Modifier.height(8.dp))
        SheetAction(R.drawable.ic_l_activity, tr("test_latency")) { App.ping(listOf(p.id)); onClose() }
        SheetAction(R.drawable.ic_l_star, tr(if (p.favorite) "unfavorite" else "favorite")) { App.favorite(p.id, !p.favorite); onClose() }
        SheetAction(R.drawable.ic_l_pencil, tr("edit")) { if (p.protocol == "custom") Ui.profileSheetMode = "edit" else { onClose(); Ui.editId = p.id; Nav.open("edit") } }
        if (p.protocol != "custom") SheetAction(R.drawable.ic_l_link, tr(if (p.via != null) "chain_edit" else "chain_add"), sub = tr("chain_add_sub")) { Ui.profileSheetMode = "chain" }
        SheetAction(R.drawable.ic_l_copy, tr("copy_link")) { App.copy(App.links(listOf(p.id))); Toasts.show(Strings.get("copied", lang), "ok"); onClose() }
        SheetAction(R.drawable.ic_l_qr_code, tr("show_qr")) { Ui.profileSheetMode = "qr" }
        SheetAction(R.drawable.ic_l_share_2, tr("share")) { Ui.share?.invoke(p.name, App.links(listOf(p.id))); onClose() }
        SheetAction(R.drawable.ic_l_trash_2, tr("delete"), danger = true) { confirm = true }
    }
    if (confirm) Confirm(tr("delete_title"), Strings.get("delete_one_text", lang).replace("{name}", p.name), tr("delete"), onDismiss = { confirm = false }) { App.delete(listOf(p.id)); onClose() }
}

@Composable
fun EditSheet(p: ProfileView, onClose: () -> Unit) {
    val lang = LocalLang.current
    var name by remember { mutableStateOf(p.name) }
    var raw by remember { mutableStateOf(App.rawOf(p.id)) }
    var error by remember { mutableStateOf("") }
    Sheet(tr("edit"), onClose) {
        Txt(tr("name"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
        Field(name, { name = it })
        Spacer(Modifier.height(12.dp))
        Txt(tr(if (p.protocol == "custom") "config_json" else "config_link"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
        Field(raw, { raw = it; error = "" }, singleLine = false, ltr = true, mono = true, minLines = 4, maxLines = 9)
        if (error.isNotEmpty()) Txt(error, size = 12.sp, color = pal.redText, modifier = Modifier.padding(top = 6.dp))
        Spacer(Modifier.height(16.dp))
        Btn(tr("save"), {
            val r = App.edit(p.id, name, raw)
            if (r.ok) { Toasts.show(Strings.get("saved", lang), "ok"); onClose() } else error = Strings.get("err_bad_config", lang) + (if (r.detail.isNotEmpty()) " (${r.detail})" else "")
        }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_check)
    }
}

/** QR code of a share link, drawn black on white so any scanner can read it in dark mode too. */
fun qrBitmap(text: String, size: Int = 720): Bitmap? = try {
    val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 2, EncodeHintType.CHARACTER_SET to "UTF-8"))
    val px = IntArray(size * size)
    for (y in 0 until size) for (x in 0 until size) px[y * size + x] = if (m.get(x, y)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
    Bitmap.createBitmap(px, size, size, Bitmap.Config.ARGB_8888)
} catch (e: Throwable) {
    null
}

@Composable
private fun QrSheet(p: ProfileView, onClose: () -> Unit) {
    val link = remember(p.id) { App.links(listOf(p.id)) }
    val bmp = remember(link) { if (link.isEmpty() || link.length > 2200) null else qrBitmap(link)?.asImageBitmap() }
    Sheet(p.name, onClose) {
        if (bmp == null) Txt(tr("qr_too_long"), color = pal.muted, size = 13.sp, modifier = Modifier.padding(vertical = 24.dp))
        else Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
            Image(bitmap = bmp, contentDescription = "QR", modifier = Modifier.size(260.dp).clip(RoundedCornerShape(18.dp)).background(Color.White))
        }
        Spacer(Modifier.height(8.dp))
        Btn(tr("copy_link"), { App.copy(link); onClose() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_copy, primary = false)
    }
}

/** Add configs: from the clipboard, a QR code, typed/pasted text, or a subscription link. */
@Composable
fun AddSheet(onClose: () -> Unit) {
    val lang = LocalLang.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf(Ui.addMode) }
    var text by remember { mutableStateOf("") }
    var url by remember { mutableStateOf(Ui.addUrl) }
    var name by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    fun addSub(u: String, n: String) {
        busy = true; error = ""
        scope.launch {
            val r = App.addSub(u, n)
            busy = false
            if (r.ok) { Toasts.show(Strings.get("sub_added", lang).replace("{n}", Fmt.int(r.count.toLong(), lang)), "ok"); onClose(); Nav.go("locations") }
            else error = Strings.get(when (r.code) { "BAD_URL" -> "err_bad_url"; "DUP" -> "err_sub_dup"; "SUB_EMPTY" -> "err_sub_empty"; else -> "err_sub_fetch" }, lang)
        }
    }

    fun doImport(t: String) {
        if (t.isBlank()) { error = Strings.get("err_empty_input", lang); return }
        busy = true; error = ""
        scope.launch {
            val r = App.importText(t)
            busy = false
            when {
                r.subscriptionUrl != null -> { url = r.subscriptionUrl; mode = "sub" }
                r.added > 0 -> {
                    Toasts.show(Strings.get("imported", lang).replace("{n}", Fmt.int(r.added.toLong(), lang)), "ok")
                    onClose(); Nav.go("locations")
                }
                r.dup > 0 -> { Toasts.show(Strings.get("import_dup", lang), "info"); onClose() }
                else -> error = Strings.get("err_no_config_found", lang)
            }
        }
    }

    Sheet(tr(when (mode) { "manual" -> "add_manual"; "sub" -> "add_sub"; else -> "add_config" }), onClose) {
        when (mode) {
            "manual" -> {
                Field(text, { text = it; error = "" }, singleLine = false, ltr = true, mono = true, minLines = 5, maxLines = 9, placeholder = "vless://…  vmess://…  trojan://…  ss://…  { JSON }")
                Txt(tr("manual_hint"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(top = 8.dp))
                if (error.isNotEmpty()) Txt(error, size = 12.sp, color = pal.redText, modifier = Modifier.padding(top = 6.dp))
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn(tr("paste"), { text = App.clipboardText(); error = "" }, Modifier.weight(1f), icon = R.drawable.ic_l_clipboard_paste, primary = false)
                    Btn(tr("import"), { doImport(text) }, Modifier.weight(1f), icon = R.drawable.ic_l_check, loading = busy)
                }
            }
            "sub" -> {
                Txt(tr("sub_url"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
                Field(url, { url = it; error = "" }, ltr = true, uri = true, placeholder = "https://…", trailing = {
                    Ic(R.drawable.ic_l_clipboard_paste, pal.primary, 18.dp, Modifier.clip(CircleShape).clickable { url = App.clipboardText().trim(); error = "" })
                })
                Spacer(Modifier.height(12.dp))
                Txt(tr("sub_name_optional"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
                Field(name, { name = it })
                if (error.isNotEmpty()) Txt(error, size = 12.sp, color = pal.redText, modifier = Modifier.padding(top = 8.dp))
                Spacer(Modifier.height(16.dp))
                Btn(tr(if (busy) "downloading" else "add_sub"), { addSub(url, name) }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_download, loading = busy)
            }
            else -> {
                if (error.isNotEmpty()) Txt(error, size = 12.sp, color = pal.redText, modifier = Modifier.padding(bottom = 6.dp))
                SheetAction(R.drawable.ic_l_clipboard_paste, tr("add_clipboard"), sub = tr("add_clipboard_sub")) { doImport(App.clipboardText()) }
                SheetAction(R.drawable.ic_l_scan_line, tr("add_qr"), sub = tr("add_qr_sub")) { onClose(); Ui.scanQr?.invoke() }
                SheetAction(R.drawable.ic_l_zap, tr("warp_title"), sub = tr("warp_sub")) { onClose(); Ui.warpSheet = true }
                SheetAction(R.drawable.ic_l_keyboard, tr("add_manual"), sub = tr("add_manual_sub")) { mode = "manual"; error = "" }
                SheetAction(R.drawable.ic_l_link, tr("add_sub"), sub = tr("add_sub_sub")) { mode = "sub"; error = "" }
            }
        }
    }
}
