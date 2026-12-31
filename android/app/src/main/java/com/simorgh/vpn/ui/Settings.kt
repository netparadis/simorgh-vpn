package com.simorgh.vpn.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.drawable.toBitmap
import com.simorgh.vpn.App
import com.simorgh.vpn.AppEntry
import com.simorgh.vpn.Logs
import com.simorgh.vpn.R
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.JArr
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.i
import com.simorgh.vpn.core.jobj
import com.simorgh.vpn.core.s
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// ---------------------------------------------------------------- building blocks
@Composable
private fun Group(title: String = "", content: @Composable ColumnScope.() -> Unit) {
    if (title.isNotEmpty()) Txt(title, size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 14.dp, bottom = 8.dp))
    Card(content = content)
}

@Composable
private fun Divider() = Box(Modifier.padding(start = 62.dp).fillMaxWidth().height(1.dp).background(pal.line))

@Composable
private fun Row2(icon: Int, title: String, sub: String = "", tint: Color = pal.primary, onClick: (() -> Unit)? = null, trailing: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(pal.surface2), contentAlignment = Alignment.Center) { Ic(icon, tint, 18.dp) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, size = 14.sp, weight = FontWeight.Medium, maxLines = 2)
            if (sub.isNotEmpty()) Txt(sub, size = 12.sp, color = pal.muted, maxLines = 3)
        }
        Spacer(Modifier.width(10.dp))
        trailing()
    }
}

@Composable
private fun NavRow(icon: Int, title: String, sub: String = "", value: String = "", onClick: () -> Unit) {
    Row2(icon, title, sub, onClick = onClick) {
        if (value.isNotEmpty()) { Txt(value, size = 12.5.sp, color = pal.text2, maxLines = 1); Spacer(Modifier.width(6.dp)) }
        Forward()
    }
}

@Composable
private fun SwitchRow(icon: Int, title: String, sub: String, key: String) {
    val on = App.settings.b(key)
    Row2(icon, title, sub, onClick = { App.setSetting(key, !on) }) { Toggle(on, { App.setSetting(key, it) }) }
}

/** A row that opens a sheet with one choice per option. */
@Composable
private fun ChoiceRow(icon: Int, title: String, sub: String, key: String, options: List<Pair<String, String>>, descriptions: Map<String, String> = emptyMap()) {
    var open by remember { mutableStateOf(false) }
    val cur = App.settings.s(key)
    NavRow(icon, title, sub, value = options.firstOrNull { it.first == cur }?.second ?: cur) { open = true }
    if (open) Sheet(title, { open = false }) {
        for ((id, label) in options) {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { App.setSetting(key, id); open = false }.padding(horizontal = 8.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Radio(cur == id)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Txt(label, weight = FontWeight.Medium, maxLines = 1)
                    descriptions[id]?.let { Txt(it, size = 12.sp, color = pal.muted) }
                }
            }
        }
    }
}

/** A row that opens a sheet with a text field (with optional presets). */
@Composable
private fun TextRow(icon: Int, title: String, sub: String, key: String, number: Boolean = false, presets: List<Pair<String, String>> = emptyList(), validate: (String) -> Boolean = { true }) {
    var open by remember { mutableStateOf(false) }
    val cur = App.settings.s(key)
    NavRow(icon, title, sub, value = presets.firstOrNull { it.first == cur }?.second ?: cur.take(22)) { open = true }
    if (open) {
        var text by remember { mutableStateOf(cur) }
        var bad by remember { mutableStateOf(false) }
        Sheet(title, { open = false }) {
            Field(text, { text = it; bad = false }, ltr = true, number = number, uri = !number)
            if (bad) Txt(tr("invalid_value"), size = 12.sp, color = pal.redText, modifier = Modifier.padding(top = 6.dp))
            if (presets.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                for ((value, label) in presets) {
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { text = value; bad = false }.padding(horizontal = 6.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Radio(text.trim() == value)
                        Spacer(Modifier.width(12.dp))
                        Txt(label, size = 13.5.sp, maxLines = 1, modifier = Modifier.weight(1f))
                        Txt(value.take(26), size = 11.sp, color = pal.muted, maxLines = 1, ltr = true, mono = true)
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            Btn(tr("save"), {
                val v = text.trim()
                if (v.isEmpty() || !validate(v)) bad = true
                else { App.setSetting(key, if (number) (v.toIntOrNull() ?: 0) else v); open = false }
            }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_check)
        }
    }
}

@Composable
private fun Page(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(title, onBack = { Nav.back() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 28.dp), content = content)
    }
}

@Composable
private fun Note(text: String, icon: Int = R.drawable.ic_l_info) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(pal.primarySoft).padding(12.dp)) {
        Ic(icon, pal.primary, 17.dp, Modifier.padding(top = 2.dp))
        Spacer(Modifier.width(10.dp))
        Txt(text, size = 12.5.sp, color = pal.text2, modifier = Modifier.weight(1f))
    }
}

// ---------------------------------------------------------------- main settings tab
/** An option with all its choices visible in the list itself. */
@Composable
private fun SegmentRow(icon: Int, title: String, sub: String, key: String, options: List<Pair<String, String>>) {
    val cur = App.settings.s(key)
    Column {
        Row2(icon, title, sub)
        Segmented(options, cur, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 14.dp)) { App.setSetting(key, it) }
    }
}

/** One of the big buttons for the app's tools. */
@Composable
private fun Tool(icon: Int, title: String, sub: String, tint: Color, bg: Color, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Card(modifier, onClick = onClick) {
        Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Box(Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(bg), contentAlignment = Alignment.Center) { Ic(icon, tint, 19.dp) }
            Spacer(Modifier.height(10.dp))
            Txt(title, size = 14.sp, weight = FontWeight.SemiBold, maxLines = 1)
            Txt(sub, size = 11.5.sp, color = pal.muted, maxLines = 1)
        }
    }
}

@Composable
fun SettingsScreen() {
    val lang = LocalLang.current
    val s = App.settings
    val scroll = rememberScrollState()
    LaunchedEffect(scroll) { androidx.compose.runtime.snapshotFlow { scroll.value }.collect { Ui.settingsScroll = it } }
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("nav_settings"))
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            Group(tr("group_connection")) {
                SegmentRow(R.drawable.ic_l_cpu, tr("core"), tr(when (s.s("core")) { "xray" -> "core_xray_desc"; "singbox" -> "core_singbox_desc"; else -> "core_auto_desc" }), "core",
                    listOf("auto" to tr("core_auto"), "xray" to "Xray", "singbox" to "sing-box"))
                Divider()
                SwitchRow(R.drawable.ic_l_zap, tr("auto_connect"), tr("auto_connect_sub"), "autoConnect")
                Divider()
                SwitchRow(R.drawable.ic_l_route, tr("failover"), tr("failover_sub"), "autoFailover")
            }
            Txt(tr("group_tools"), size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 14.dp, bottom = 8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tool(R.drawable.ic_l_zap, tr("tool_warp"), tr("tool_warp_sub"), pal.amberText, pal.amberSoft, Modifier.weight(1f)) { Ui.warpSheet = true }
                Tool(R.drawable.ic_l_gauge, tr("speed_title"), tr("tool_speed_sub"), pal.greenText, pal.greenSoft, Modifier.weight(1f)) { Ui.speedSheet = true }
            }
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tool(R.drawable.ic_l_activity, tr("conns"), tr("tool_conns_sub"), pal.primary, pal.primarySoft, Modifier.weight(1f)) { Nav.open("conns") }
                Tool(R.drawable.ic_l_chart_no_axes_column, tr("usage_title"), tr("tool_usage_sub"), pal.primary, pal.primarySoft, Modifier.weight(1f)) { Nav.open("usage") }
            }
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Tool(R.drawable.ic_l_share_2, tr("share_title"), tr(if (s.b("share")) "on" else "tool_share_sub"), pal.greenText, pal.greenSoft, Modifier.weight(1f)) { Nav.open("share") }
                Tool(R.drawable.ic_l_shield_check, tr("leak_title"), tr("tool_leak_sub"), pal.primary, pal.primarySoft, Modifier.weight(1f)) { Nav.open("leak") }
            }
            Group(tr("group_traffic")) {
                val n = (s.a("splitApps") ?: JArr()).size
                NavRow(R.drawable.ic_l_split, tr("split_title"), tr("split_sub"), value = when (s.s("splitMode")) {
                    "exclude" -> Strings.get("split_value_exclude", lang).replace("{n}", Fmt.int(n.toLong(), lang))
                    "include" -> Strings.get("split_value_include", lang).replace("{n}", Fmt.int(n.toLong(), lang))
                    else -> tr("off")
                }) { Nav.open("split") }
                Divider()
                NavRow(R.drawable.ic_l_list_filter, tr("routing"), tr("routing_sub")) { Nav.open("routing") }
                Divider()
                NavRow(R.drawable.ic_l_server, "DNS", tr("dns_sub")) { Nav.open("dns") }
                Divider()
                NavRow(R.drawable.ic_l_lock, tr("killswitch"), tr("killswitch_short")) { Nav.open("killswitch") }
                Divider()
                NavRow(R.drawable.ic_l_wrench, tr("advanced"), tr("advanced_sub")) { Nav.open("advanced") }
            }
            Group(tr("group_app")) {
                NavRow(R.drawable.ic_l_palette, tr("appearance"), tr("appearance_sub")) { Nav.open("appearance") }
                Divider()
                NavRow(R.drawable.ic_l_download, tr("backup_title"), tr("backup_title_sub")) { Nav.open("backup") }
                Divider()
                ChoiceRow(R.drawable.ic_l_refresh_cw, tr("sub_auto_update"), "", "subAutoUpdateHours",
                    listOf("0" to tr("off"), "6" to hours(6, lang), "12" to hours(12, lang), "24" to hours(24, lang), "72" to hours(72, lang)))
                Divider()
                NavRow(R.drawable.ic_l_smartphone, tr("shortcuts"), tr("shortcuts_short")) { Nav.open("shortcuts") }
                Divider()
                NavRow(R.drawable.ic_l_scroll_text, tr("logs"), tr("logs_sub")) { Nav.open("logs") }
                Divider()
                NavRow(R.drawable.ic_l_info, tr("about"), "", value = Fmt.digits(App.appVersion, lang)) { Nav.open("about") }
            }
        }
    }
}

private fun hours(n: Int, lang: String) = Strings.get("n_hours", lang).replace("{n}", Fmt.int(n.toLong(), lang))

// ---------------------------------------------------------------- sub pages
@Composable
fun SettingsPage(key: String) {
    when (key) {
        "routing" -> Page(tr("routing")) {
            Note(tr("routing_note"))
            Spacer(Modifier.height(12.dp))
            Group {
                SwitchRow(R.drawable.ic_l_map_pin, tr("bypass_iran"), tr("bypass_iran_sub"), "bypassIran")
                Divider()
                SwitchRow(R.drawable.ic_l_wifi, tr("bypass_lan"), tr("bypass_lan_sub"), "bypassLan")
                Divider()
                SwitchRow(R.drawable.ic_l_ban, tr("block_ads"), tr("block_ads_sub"), "blockAds")
                Divider()
                SwitchRow(R.drawable.ic_l_shield, tr("block_quic"), tr("block_quic_sub"), "blockQuic")
            }
            Spacer(Modifier.height(14.dp))
            Group { NavRow(R.drawable.ic_l_list_filter, tr("rules"), tr("rules_sub")) { Nav.open("rules") } }
        }
        "appearance" -> Page(tr("appearance")) {
            Group {
                SegmentRow(R.drawable.ic_l_languages, tr("language"), "", "language", listOf("fa" to "فارسی", "en" to "English"))
                Divider()
                SegmentRow(R.drawable.ic_l_palette, tr("theme"), "", "theme", listOf("dark" to tr("theme_dark"), "light" to tr("theme_light")))
                Divider()
                SwitchRow(R.drawable.ic_l_gauge, tr("reduce_motion"), tr("reduce_motion_sub"), "reduceMotion")
            }
        }
        "backup" -> Page(tr("backup_title")) {
            Note(tr("backup_note"))
            Spacer(Modifier.height(12.dp))
            Group {
                NavRow(R.drawable.ic_l_download, tr("backup_export"), tr("backup_export_sub")) { Ui.saveFile?.invoke("paradis-backup.json", App.backupJson()) }
                Divider()
                NavRow(R.drawable.ic_l_upload, tr("backup_import"), tr("backup_import_sub")) { Ui.pickBackup?.invoke() }
            }
        }
        "killswitch" -> Page(tr("killswitch")) {
            Note(tr("killswitch_sub"))
            Spacer(Modifier.height(16.dp))
            Btn(tr("open_vpn_settings"), { Ui.openVpnSettings?.invoke() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_external_link)
        }
        "shortcuts" -> Page(tr("shortcuts")) {
            Note(tr("shortcuts_sub"))
            Spacer(Modifier.height(16.dp))
            Btn(tr("add_widget"), { Ui.addWidget?.invoke() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_smartphone)
        }
        "rules" -> RulesPage()
        "dns" -> Page("DNS") {
            Note(tr("dns_note"))
            Spacer(Modifier.height(12.dp))
            Group {
                TextRow(R.drawable.ic_l_globe, tr("remote_dns"), tr("remote_dns_sub"), "remoteDns", presets = listOf(
                    "https://1.1.1.1/dns-query" to "Cloudflare (DoH)", "https://dns.google/dns-query" to "Google (DoH)", "https://dns.quad9.net/dns-query" to "Quad9 (DoH)",
                    "tls://1.1.1.1" to "Cloudflare (DoT)", "8.8.8.8" to "Google (UDP)"
                ))
                Divider()
                TextRow(R.drawable.ic_l_network, tr("direct_dns"), tr("direct_dns_sub"), "directDns", presets = listOf(
                    "auto" to tr("dns_system"), "8.8.8.8" to "Google", "1.1.1.1" to "Cloudflare", "178.22.122.100" to "Shecan", "10.202.10.10" to "Radar"
                ))
            }
        }
        "advanced" -> Page(tr("advanced")) {
            Group(tr("group_protocol")) {
                SwitchRow(R.drawable.ic_l_split, tr("fragment"), tr("fragment_sub"), "fragment")
                if (App.settings.b("fragment")) {
                    Divider()
                    TextRow(R.drawable.ic_l_type, tr("fragment_length"), "", "fragmentLength", validate = { Regex("^\\d+(-\\d+)?$").matches(it) })
                    Divider()
                    TextRow(R.drawable.ic_l_clock, tr("fragment_delay"), "", "fragmentDelay", validate = { Regex("^\\d+(-\\d+)?$").matches(it) })
                }
                Divider()
                SwitchRow(R.drawable.ic_l_layers, "Mux", tr("mux_sub"), "mux")
                Divider()
                ChoiceRow(R.drawable.ic_l_shield_check, tr("fingerprint"), tr("fingerprint_sub"), "fingerprint",
                    listOf("" to tr("fp_default"), "chrome" to "Chrome", "firefox" to "Firefox", "safari" to "Safari", "ios" to "iOS", "android" to "Android", "edge" to "Edge", "randomized" to tr("fp_random")))
                Divider()
                SwitchRow(R.drawable.ic_l_triangle_alert, tr("allow_insecure"), tr("allow_insecure_sub"), "allowInsecure")
                Divider()
                SwitchRow(R.drawable.ic_l_search, tr("sniffing"), tr("sniffing_sub"), "sniffing")
                Divider()
                SwitchRow(R.drawable.ic_l_globe, "IPv6", tr("ipv6_sub"), "ipv6")
            }
            Group(tr("group_test")) {
                SegmentRow(R.drawable.ic_l_activity, tr("ping_mode"), tr(if (App.settings.s("pingMode") == "tcp") "ping_tcp_desc" else "ping_real_desc"), "pingMode", listOf("real" to tr("ping_real"), "tcp" to tr("ping_tcp")))
                Divider()
                TextRow(R.drawable.ic_l_link, tr("test_url"), "", "testUrl", validate = { it.startsWith("http://") || it.startsWith("https://") }, presets = listOf(
                    "http://www.gstatic.com/generate_204" to "Google", "http://cp.cloudflare.com/generate_204" to "Cloudflare", "http://connectivitycheck.platform.hicloud.com/generate_204" to "Huawei"
                ))
            }
            Group(tr("group_data")) {
                var confirm by remember { mutableStateOf(false) }
                Row2(R.drawable.ic_l_trash_2, tr("reset_data"), tr("reset_data_sub"), tint = pal.redText, onClick = { confirm = true })
                val lang = LocalLang.current
                if (confirm) Confirm(tr("reset_data"), tr("reset_data_text"), tr("delete"), onDismiss = { confirm = false }) { App.resetData(); Toasts.show(Strings.get("done", lang), "ok") }
            }
        }
        else -> Page("") { }
    }
}

@Composable
private fun RulesPage() {
    val lang = LocalLang.current
    val s = App.settings
    fun load(key: String) = (s.a(key) ?: JArr()).joinToString("\n") { it.toString() }
    var direct by rememberSaveable { mutableStateOf(load("directDomains")) }
    var proxy by rememberSaveable { mutableStateOf(load("proxyDomains")) }
    var block by rememberSaveable { mutableStateOf(load("blockDomains")) }
    fun parse(t: String) = JArr(t.split(Regex("[\\s,;]+")).map { it.trim() }.filter { it.isNotEmpty() })
    val dirty = direct != load("directDomains") || proxy != load("proxyDomains") || block != load("blockDomains")
    Page(tr("rules")) {
        Note(tr("rules_note"))
        for ((label, value, set) in listOf(Triple("rules_direct", direct, { v: String -> direct = v }), Triple("rules_proxy", proxy, { v: String -> proxy = v }), Triple("rules_block", block, { v: String -> block = v }))) {
            Txt(tr(label), size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, top = 14.dp, bottom = 8.dp))
            Field(value, set, singleLine = false, ltr = true, mono = true, minLines = 3, maxLines = 7, placeholder = "example.com\ngeosite:google\n192.168.0.0/16")
        }
        Spacer(Modifier.height(16.dp))
        Btn(tr("save"), {
            App.setSettings(mapOf("directDomains" to parse(direct), "proxyDomains" to parse(proxy), "blockDomains" to parse(block)))
            Toasts.show(Strings.get("saved", lang), "ok")
        }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_check, enabled = dirty)
    }
}

// ---------------------------------------------------------------- split tunnelling
private object AppIcons {
    private val cache = object : LinkedHashMap<String, ImageBitmap?>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ImageBitmap?>?): Boolean = size > 160
    }

    @Synchronized fun peek(pkg: String): ImageBitmap? = cache[pkg]
    @Synchronized fun has(pkg: String): Boolean = cache.containsKey(pkg)
    @Synchronized fun put(pkg: String, bmp: ImageBitmap?) { cache[pkg] = bmp }
}

@Composable
private fun AppIcon(pkg: String) {
    val ctx = LocalContext.current
    val icon by produceState(initialValue = AppIcons.peek(pkg), pkg) {
        value = if (AppIcons.has(pkg)) AppIcons.peek(pkg) else withContext(Dispatchers.IO) {
            try { ctx.packageManager.getApplicationIcon(pkg).toBitmap(96, 96).asImageBitmap() } catch (e: Throwable) { null }
        }.also { AppIcons.put(pkg, it) }
    }
    Box(Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)).background(pal.surface2), contentAlignment = Alignment.Center) {
        val bmp = icon
        if (bmp != null) Image(bitmap = bmp, contentDescription = null, modifier = Modifier.size(40.dp)) else Ic(R.drawable.ic_l_package, pal.muted, 18.dp)
    }
}

@Composable
fun SplitScreen() {
    val lang = LocalLang.current
    val s = App.settings
    val mode = s.s("splitMode", "off")
    val chosen = remember(s) { (s.a("splitApps") ?: JArr()).mapNotNull { (it as? Map<*, *>)?.get("pkg")?.toString() }.toSet() }
    val apps by produceState<List<AppEntry>?>(initialValue = null) { value = App.listApps() }
    var query by rememberSaveable { mutableStateOf("") }
    var system by rememberSaveable { mutableStateOf(false) }

    fun toggle(a: AppEntry) {
        val cur = (s.a("splitApps") ?: JArr()).filter { (it as? Map<*, *>)?.get("pkg")?.toString() != a.pkg }
        val next = JArr(cur)
        if (!chosen.contains(a.pkg)) next.add(jobj("pkg" to a.pkg, "name" to a.name))
        App.setSetting("splitApps", next)
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(tr("split_title"), onBack = { Nav.back() })
        val list = apps
        val shown = remember(list, query, system, chosen.size > 0) {
            val q = query.trim().lowercase()
            (list ?: emptyList()).filter { (system || !it.hidden || chosen.contains(it.pkg)) && (q.isEmpty() || it.name.lowercase().contains(q) || it.pkg.lowercase().contains(q)) }
                .sortedWith(compareBy({ !chosen.contains(it.pkg) }, { it.hidden }, { it.name.lowercase() }))
        }
        LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            item {
                Group {
                    for ((id, title, sub) in listOf(Triple("off", "split_off", "split_off_sub"), Triple("exclude", "split_exclude", "split_exclude_sub"), Triple("include", "split_include", "split_include_sub"))) {
                        Row(Modifier.fillMaxWidth().clickable { App.setSetting("splitMode", id) }.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Radio(mode == id)
                            Spacer(Modifier.width(14.dp))
                            Column(Modifier.weight(1f)) {
                                Txt(tr(title), weight = FontWeight.Medium, maxLines = 1)
                                Txt(tr(sub), size = 12.sp, color = pal.muted)
                            }
                        }
                    }
                }
                if (mode != "off") {
                    Spacer(Modifier.height(12.dp))
                    Field(query, { query = it }, placeholder = tr("search_apps"), leading = R.drawable.ic_l_search)
                    Row(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 4.dp, start = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Txt(Strings.get("split_selected", lang).replace("{n}", Fmt.int(chosen.size.toLong(), lang)), size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.weight(1f))
                        Txt(tr("show_system"), size = 12.sp, color = pal.text2, maxLines = 1)
                        Spacer(Modifier.width(8.dp))
                        Toggle(system, { system = it })
                    }
                    if (mode == "include" && chosen.isEmpty()) Note(tr("split_include_empty"), R.drawable.ic_l_triangle_alert)
                }
            }
            if (mode != "off") {
                if (list == null) item { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(26.dp), color = pal.primary, strokeWidth = 2.5.dp) } }
                else items(shown, key = { it.pkg }) { a ->
                    val on = chosen.contains(a.pkg)
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { toggle(a) }.padding(horizontal = 6.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        AppIcon(a.pkg)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Txt(a.name, size = 14.sp, weight = FontWeight.Medium, maxLines = 1)
                            Txt(a.pkg, size = 11.sp, color = pal.muted, maxLines = 1, ltr = true)
                        }
                        Spacer(Modifier.width(10.dp))
                        Check(on)
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- logs
private val LOG_VERBOSE = Regex("\\b(INFO|DEBUG|TRACE)\\b|\\[(Info|Debug)\\]")
private val LOG_ERROR = Regex("error|fatal|failed|panic", RegexOption.IGNORE_CASE)
private val LOG_WARN = Regex("warn", RegexOption.IGNORE_CASE)
private val LOG_STAMPED = Regex("^([+-]\\d{4} )?\\d{4}[-/]\\d{2}[-/]\\d{2} ")
@Composable
fun LogsScreen() {
    val lang = LocalLang.current
    var version by remember { mutableIntStateOf(Logs.version) }
    LaunchedEffect(Unit) { while (true) { delay(700); version = Logs.version } }
    val level = App.settings.s("logLevel", "warning")
    val lines = remember(version, level) {
        val quiet = level != "info" && level != "debug"
        Logs.snapshot().filter { !(quiet && it.src.startsWith("test-")) && !(quiet && LOG_VERBOSE.containsMatchIn(it.text)) }
    }
    val state = rememberLazyListState()
    LaunchedEffect(lines.size) { if (lines.isNotEmpty()) state.scrollToItem(lines.size - 1) }
    val fmt = remember { SimpleDateFormat("HH:mm:ss", Locale.US) }
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("logs"), onBack = { Nav.back() }) {
            IconBtn(R.drawable.ic_l_copy, { App.copy(lines.joinToString("\n") { "${fmt.format(Date(it.t))} [${it.src}] ${it.text}" }); Toasts.show(Strings.get("copied", lang), "ok") })
            IconBtn(R.drawable.ic_l_trash_2, { Logs.clear(); version = Logs.version })
        }
        Column(Modifier.padding(horizontal = 16.dp)) {
            Group {
                SegmentRow(R.drawable.ic_l_list_filter, tr("log_level"), "", "logLevel", listOf("warning" to tr("log_warning"), "info" to tr("log_info"), "debug" to tr("log_debug")))
            }
        }
        Spacer(Modifier.height(10.dp))
        if (lines.isEmpty()) Empty(R.drawable.ic_l_scroll_text, tr("logs_empty_title"), tr("logs_empty_text"))
        else LazyColumn(Modifier.fillMaxSize().navigationBarsPadding().padding(horizontal = 12.dp).clip(RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp)).background(pal.surface), state = state, contentPadding = PaddingValues(10.dp)) {
            items(lines.size) { i ->
                val l = lines[i]
                val color = when { LOG_ERROR.containsMatchIn(l.text) -> pal.redText; LOG_WARN.containsMatchIn(l.text) -> pal.amberText; l.src == "app" -> pal.primary; else -> pal.text2 }
                // the cores stamp their own lines; only add a time where there is none
                Txt(if (LOG_STAMPED.containsMatchIn(l.text)) l.text else "${fmt.format(Date(l.t))}  ${l.text}", size = 10.5.sp, color = color, mono = true, ltr = true, align = TextAlign.Left, lineHeight = 15.sp, modifier = Modifier.fillMaxWidth().padding(vertical = 1.dp))
            }
        }
    }
}

// ---------------------------------------------------------------- about
@Composable
fun AboutScreen() {
    val lang = LocalLang.current
    Page(tr("about")) {
        Column(Modifier.fillMaxWidth().padding(vertical = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(R.mipmap.ic_launcher), contentDescription = null, modifier = Modifier.size(84.dp).clip(RoundedCornerShape(24.dp)))
            Spacer(Modifier.height(12.dp))
            Txt(tr("app_name"), size = 22.sp, weight = FontWeight.Bold, align = TextAlign.Center)
            Txt(tr("about_tagline"), size = 13.sp, color = pal.muted, align = TextAlign.Center)
        }
        Group {
            Row2(R.drawable.ic_l_smartphone, tr("version"), "") { Txt(App.appVersion, size = 13.sp, color = pal.text2, ltr = true, mono = true, maxLines = 1) }
            Divider()
            Row2(R.drawable.ic_l_cpu, "Xray-core", "") { Txt(App.versions.first.ifEmpty { "…" }, size = 13.sp, color = pal.text2, ltr = true, mono = true, maxLines = 1) }
            Divider()
            Row2(R.drawable.ic_l_cpu, "sing-box", "") { Txt(App.versions.second.ifEmpty { "…" }, size = 13.sp, color = pal.text2, ltr = true, mono = true, maxLines = 1) }
        }
        Group(tr("group_more")) {
            NavRow(R.drawable.ic_l_external_link, tr("source_code"), "github.com/netparadis/simorgh-vpn") { Ui.openUrl?.invoke("https://github.com/netparadis/simorgh-vpn") }
        }
        Spacer(Modifier.height(14.dp))
        Txt(Strings.get("about_note", lang), size = 12.sp, color = pal.muted, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
    }
}
