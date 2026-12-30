package com.simorgh.vpn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R

private val STREAM = setOf("vless", "vmess", "trojan", "shadowsocks")
private val SS_METHODS = listOf("aes-128-gcm", "aes-256-gcm", "chacha20-ietf-poly1305", "xchacha20-ietf-poly1305", "2022-blake3-aes-128-gcm", "2022-blake3-aes-256-gcm", "2022-blake3-chacha20-poly1305", "none")
private val FINGERPRINTS = listOf("chrome", "firefox", "safari", "ios", "android", "edge", "random", "randomized")

private class Form(val f: MutableMap<String, String>, val bad: Set<String>, val touch: () -> Unit) {
    operator fun get(key: String): String = f[key] ?: ""
    fun set(key: String, value: String) { f[key] = value; touch() }
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Txt(title, size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 14.dp, bottom = 8.dp))
    Card { Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content) }
}

@Composable
private fun Label(text: String, bad: Boolean) = Txt(text, size = 11.5.sp, color = if (bad) pal.redText else pal.muted, maxLines = 1, modifier = Modifier.padding(start = 4.dp, end = 4.dp, bottom = 4.dp))

@Composable
private fun Text(form: Form, key: String, label: String, modifier: Modifier = Modifier, ltr: Boolean = true, number: Boolean = false, placeholder: String = "", lines: Int = 1) {
    Column(modifier) {
        Label(label, form.bad.contains(key))
        Field(form[key], { form.set(key, it) }, ltr = ltr, number = number, placeholder = placeholder, singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 8, mono = lines > 1)
    }
}

/** A field that opens a list of choices. [options] are value to label pairs. */
@Composable
private fun Choice(form: Form, key: String, label: String, options: List<Pair<String, String>>, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val cur = form[key]
    val all = if (options.any { it.first == cur }) options else options + (cur to cur)
    val shape = RoundedCornerShape(14.dp)
    Column(modifier) {
        Label(label, false)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(pal.surface2).border(1.dp, pal.line2, shape).clickable { open = true }.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Txt(all.first { it.first == cur }.second, size = 14.sp, maxLines = 1, modifier = Modifier.weight(1f))
            Ic(R.drawable.ic_l_chevron_down, pal.muted, 16.dp)
        }
    }
    if (open) Sheet(label, { open = false }) {
        for ((value, text) in all) {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable { form.set(key, value); open = false }.padding(horizontal = 8.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Radio(cur == value)
                Spacer(Modifier.width(14.dp))
                Txt(text, weight = FontWeight.Medium, maxLines = 1)
            }
        }
    }
}

@Composable
private fun Switch(form: Form, key: String, label: String) {
    val on = form[key] == "1"
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { form.set(key, if (on) "" else "1") }.padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Txt(label, size = 13.5.sp, modifier = Modifier.weight(1f))
        Toggle(on, { form.set(key, if (it) "1" else "") })
    }
}

@Composable
private fun Segments(form: Form, key: String, options: List<Pair<String, String>>) {
    val cur = form[key].ifEmpty { options[0].first }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(13.dp)).background(pal.bg2).padding(4.dp)) {
        for ((value, text) in options) {
            val on = cur == value
            Box(Modifier.weight(1f).height(36.dp).clip(RoundedCornerShape(10.dp)).background(if (on) pal.primaryStrong else Color.Transparent).clickable { form.set(key, value) }, contentAlignment = Alignment.Center) {
                Txt(text, size = 13.sp, weight = FontWeight.SemiBold, color = if (on) Color.White else pal.text2, maxLines = 1, align = TextAlign.Center)
            }
        }
    }
}

private fun same(vararg v: String) = v.map { it to it }

/** Field-by-field editor of one config. What it saves is rebuilt into a share link and parsed again. */
@Composable
fun EditConfigScreen() {
    val lang = LocalLang.current
    val pv = App.profile(Ui.editId)
    if (pv == null) {
        LaunchedEffect(Unit) { Nav.back() }
        return
    }
    val raw = App.rawOf(pv.id)
    val fields = remember(pv.id, raw) { mutableStateMapOf<String, String>().apply { putAll(App.editable(pv.id) ?: emptyMap()) } }
    var bad by remember(pv.id, raw) { mutableStateOf(setOf<String>()) }
    var error by remember(pv.id, raw) { mutableStateOf("") }
    var rawSheet by remember { mutableStateOf(false) }
    val form = Form(fields, bad) { error = "" }
    val proto = pv.protocol
    val none = tr("opt_none")

    fun save() {
        val wrong = HashSet<String>()
        fun need(key: String) { if (form[key].isBlank()) wrong.add(key) }
        need("address")
        if ((form["port"].trim().toIntOrNull() ?: 0) !in 1..65535) wrong.add("port")
        when (proto) {
            "vless", "vmess" -> need("uuid")
            "trojan" -> need("password")
            "shadowsocks" -> { need("method"); need("password") }
            "tuic" -> need("uuid")
            "wireguard" -> { need("wg.privateKey"); need("wg.publicKey") }
        }
        if (proto in STREAM && form["tls.type"] == "reality") need("tls.publicKey")
        bad = wrong
        if (wrong.isNotEmpty()) { error = Strings.get("fix_fields", lang); return }
        val r = App.editFields(pv.id, fields.toMap())
        if (!r.ok) { error = Strings.get("err_bad_config", lang) + (if (r.detail.isNotEmpty()) " (${r.detail})" else ""); return }
        Toasts.show(Strings.get(if (r.code == "COPIED") "saved_as_copy" else "saved", lang), "ok")
        Nav.back()
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(tr("edit_config"), onBack = { Nav.back() }) { Chip(pv.desc.substringBefore(" · "), pal.primary, pal.primarySoft, ltr = true) }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            if (pv.subId != null) {
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(pal.primarySoft).padding(12.dp)) {
                    Ic(R.drawable.ic_l_info, pal.primary, 17.dp, Modifier.padding(top = 2.dp))
                    Spacer(Modifier.width(10.dp))
                    Txt(tr("edit_sub_note"), size = 12.5.sp, color = pal.text2, modifier = Modifier.weight(1f))
                }
            }

            Section(tr("sec_server")) {
                Text(form, "name", tr("name"), ltr = false)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(form, "address", tr("f_address"), Modifier.weight(2.2f))
                    Text(form, "port", tr("f_port"), Modifier.weight(1f), number = true)
                }
            }

            Section(tr("sec_identity")) {
                when (proto) {
                    "vless" -> {
                        Text(form, "uuid", "UUID")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(form, "encryption", "Encryption", Modifier.weight(1f))
                            Choice(form, "flow", "Flow", listOf("" to none) + same("xtls-rprx-vision", "xtls-rprx-vision-udp443"), Modifier.weight(1f))
                        }
                    }
                    "vmess" -> {
                        Text(form, "uuid", "UUID")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Choice(form, "security", tr("f_cipher"), same("auto", "aes-128-gcm", "chacha20-poly1305", "none", "zero"), Modifier.weight(1.6f))
                            Text(form, "alterId", "Alter ID", Modifier.weight(1f), number = true)
                        }
                    }
                    "trojan" -> Text(form, "password", tr("f_password"))
                    "shadowsocks" -> {
                        Choice(form, "method", tr("f_cipher"), SS_METHODS.map { it to it })
                        Text(form, "password", tr("f_password"))
                    }
                    "socks" -> {
                        Text(form, "username", tr("f_username"))
                        Text(form, "password", tr("f_password"))
                    }
                    "hysteria2" -> {
                        Text(form, "password", tr("f_password"))
                        Choice(form, "hy2.obfs", "Obfs", listOf("" to none, "salamander" to "salamander"))
                        if (form["hy2.obfs"].isNotEmpty()) Text(form, "hy2.obfsPassword", "Obfs password")
                        Text(form, "hy2.ports", tr("f_port_hopping"), placeholder = "20000-30000")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(form, "hy2.upMbps", "Up (Mbps)", Modifier.weight(1f), number = true)
                            Text(form, "hy2.downMbps", "Down (Mbps)", Modifier.weight(1f), number = true)
                        }
                    }
                    "tuic" -> {
                        Text(form, "uuid", "UUID")
                        Text(form, "password", tr("f_password"))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Choice(form, "tuic.congestion", "Congestion", same("bbr", "cubic", "new_reno"), Modifier.weight(1f))
                            Choice(form, "tuic.udpRelayMode", "UDP relay", same("native", "quic"), Modifier.weight(1f))
                        }
                    }
                    "wireguard" -> {
                        Text(form, "wg.privateKey", "Private key")
                        Text(form, "wg.publicKey", "Peer public key")
                        Text(form, "wg.presharedKey", "Pre-shared key")
                        Text(form, "wg.addresses", tr("f_wg_addresses"), placeholder = "10.0.0.2/32, fd00::2/128")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(form, "wg.mtu", "MTU", Modifier.weight(1f), number = true)
                            Text(form, "wg.reserved", "Reserved", Modifier.weight(1f), placeholder = "0,0,0")
                        }
                        Switch(form, "wg.noise", tr("f_noise"))
                    }
                }
            }

            if (proto in STREAM) {
                Section(tr("sec_transport")) {
                    Choice(form, "transport.type", tr("f_network"), listOf("tcp" to "TCP", "ws" to "WebSocket", "grpc" to "gRPC", "httpupgrade" to "HTTPUpgrade", "xhttp" to "XHTTP", "h2" to "HTTP/2", "kcp" to "mKCP"))
                    when (form["transport.type"]) {
                        "ws", "httpupgrade", "h2" -> { Text(form, "transport.host", "Host"); Text(form, "transport.path", "Path", placeholder = "/") }
                        "xhttp" -> {
                            Text(form, "transport.host", "Host"); Text(form, "transport.path", "Path", placeholder = "/")
                            Choice(form, "transport.mode", "Mode", same("auto", "packet-up", "stream-up", "stream-one"))
                            Text(form, "transport.extra", "Extra (JSON)", lines = 3)
                        }
                        "grpc" -> { Text(form, "transport.serviceName", "Service name"); Text(form, "transport.authority", "Authority"); Switch(form, "transport.multiMode", "Multi mode") }
                        "kcp" -> { Choice(form, "transport.headerType", "Header", same("none", "srtp", "utp", "wechat-video", "dtls", "wireguard", "dns")); Text(form, "transport.seed", "Seed") }
                        else -> {
                            Choice(form, "transport.headerType", "Header", listOf("none" to none, "http" to "HTTP"))
                            if (form["transport.headerType"] == "http") { Text(form, "transport.host", "Host"); Text(form, "transport.path", "Path", placeholder = "/") }
                        }
                    }
                }
                Section(tr("sec_security")) {
                    Segments(form, "tls.type", if (proto == "shadowsocks") listOf("none" to "None", "tls" to "TLS") else listOf("none" to "None", "tls" to "TLS", "reality" to "Reality"))
                    val sec = form["tls.type"]
                    if (sec == "tls" || sec == "reality") {
                        Text(form, "tls.sni", "SNI")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Choice(form, "tls.fingerprint", "Fingerprint", listOf("" to tr("fp_default")) + FINGERPRINTS.map { it to it }, Modifier.weight(1f))
                            if (sec == "tls") Text(form, "tls.alpn", "ALPN", Modifier.weight(1f), placeholder = "h2,http/1.1")
                        }
                    }
                    if (sec == "tls") Switch(form, "tls.allowInsecure", tr("allow_insecure"))
                    if (sec == "reality") {
                        Text(form, "tls.publicKey", "Public key")
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(form, "tls.shortId", "Short ID", Modifier.weight(1f))
                            Text(form, "tls.spiderX", "SpiderX", Modifier.weight(1f))
                        }
                    }
                }
            } else if (proto == "hysteria2" || proto == "tuic") {
                Section(tr("sec_security")) {
                    Text(form, "tls.sni", "SNI")
                    Text(form, "tls.alpn", "ALPN", placeholder = "h3")
                    if (proto == "hysteria2") Text(form, "tls.pinSHA256", "Pin SHA-256")
                    Switch(form, "tls.allowInsecure", tr("allow_insecure"))
                    if (proto == "tuic") Switch(form, "tls.disableSni", "Disable SNI")
                }
            }

            Spacer(Modifier.height(14.dp))
            Card(onClick = { rawSheet = true }) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Ic(R.drawable.ic_l_link, pal.primary, 18.dp)
                    Spacer(Modifier.width(12.dp))
                    Txt(tr("edit_as_link"), size = 14.sp, weight = FontWeight.Medium, maxLines = 1, modifier = Modifier.weight(1f))
                    Forward()
                }
            }
        }
        Column(Modifier.fillMaxWidth().background(pal.bg).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 14.dp)) {
            if (error.isNotEmpty()) Txt(error, size = 12.sp, color = pal.redText, modifier = Modifier.padding(start = 4.dp, end = 4.dp, bottom = 8.dp))
            Btn(tr("save"), { save() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_check)
        }
    }
    if (rawSheet) EditSheet(pv) { rawSheet = false }
}
