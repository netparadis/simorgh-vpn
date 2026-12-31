package com.simorgh.vpn.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.JObj
import com.simorgh.vpn.core.a
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.i
import com.simorgh.vpn.core.o
import com.simorgh.vpn.core.s
import kotlinx.coroutines.delay

@Composable
private fun Note(icon: Int, text: String, warn: Boolean = false) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(if (warn) pal.amberSoft else pal.primarySoft).padding(14.dp), verticalAlignment = Alignment.Top) {
        Ic(icon, if (warn) pal.amberText else pal.primary, 18.dp)
        Spacer(Modifier.width(10.dp))
        Txt(text, size = 12.5.sp, color = pal.text2, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun SwitchLine(icon: Int, tint: Color, title: String, sub: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!on) }.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(11.dp)).background(pal.surface2), contentAlignment = Alignment.Center) { Ic(icon, tint, 18.dp) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, size = 14.sp, weight = FontWeight.Medium, maxLines = 2)
            if (sub.isNotEmpty()) Txt(sub, size = 12.sp, color = pal.muted, maxLines = 3)
        }
        Spacer(Modifier.width(10.dp))
        Toggle(on, onChange)
    }
}

@Composable
private fun Line() = Box(Modifier.fillMaxWidth().height(1.dp).background(pal.line))

/** One value to type into the other device, with a copy button. */
@Composable
private fun ValueRow(label: String, value: String, extra: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Txt(label, size = 13.sp, color = pal.muted, modifier = Modifier.weight(1f))
        Txt(Fmt.isolate(value), size = 15.sp, weight = FontWeight.SemiBold, maxLines = 1)
        Spacer(Modifier.width(8.dp))
        if (extra != null) { extra(); Spacer(Modifier.width(6.dp)) }
        val copied = tr("copied")
        IconBtn(R.drawable.ic_l_copy, { App.copy(value); Toasts.show(copied, "ok") }, size = 34.dp)
    }
}

/** Sharing the VPN with other devices on the same network: address, port, optional password and a QR code. */
@Composable
fun ShareScreen() {
    val s = App.settings
    val on = s.b("share"); val auth = s.b("shareAuth")
    val connected = App.status.connected
    // the list of addresses changes when Wi-Fi or the hotspot does: look again while the page is open
    var addrs by remember { mutableStateOf(App.shareAddresses()) }
    LaunchedEffect(on, connected) { while (true) { addrs = App.shareAddresses(); delay(3000) } }
    val port = if (App.sharePort > 0) App.sharePort else s.i("sharePort").let { if (it > 0) it else 10810 }
    val host = addrs.firstOrNull() ?: ""
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("share_title"), onBack = { Nav.back() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Note(R.drawable.ic_l_info, tr("share_info"))
            Card {
                SwitchLine(R.drawable.ic_l_share_2, pal.greenText, tr("share_on"), tr("share_on_sub"), on) { App.setShare(it) }
                if (on) { Line(); SwitchLine(R.drawable.ic_l_lock, pal.amberText, tr("share_pass"), tr("share_pass_sub"), auth) { App.setShareAuth(it) } }
            }
            if (on) {
                if (!connected) Note(R.drawable.ic_l_triangle_alert, tr("share_need_conn"), warn = true)
                if (host.isEmpty()) Note(R.drawable.ic_l_wifi_off, tr("share_no_net"), warn = true)
                else {
                    Txt(tr("share_details"), size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 2.dp))
                    Card {
                        ValueRow(tr("share_addr"), host)
                        Line(); ValueRow(tr("share_port"), port.toString())
                        if (auth) {
                            Line(); ValueRow(tr("share_user"), s.s("shareUser").ifEmpty { "paradis" })
                            Line(); ValueRow(tr("share_password"), s.s("sharePass")) { IconBtn(R.drawable.ic_l_refresh_cw, { App.newSharePassword() }, size = 34.dp) }
                        }
                    }
                    if (addrs.size > 1) Txt(tr("share_other") + " " + Fmt.isolate(addrs.drop(1).take(3).joinToString(" · ")), size = 12.sp, color = pal.muted, modifier = Modifier.padding(horizontal = 6.dp))
                    val link = App.shareLink(host)
                    val bmp = remember(link) { qrBitmap(link, 600)?.asImageBitmap() }
                    if (bmp != null) {
                        Txt(tr("share_scan"), size = 12.sp, color = pal.muted, weight = FontWeight.SemiBold, modifier = Modifier.padding(start = 6.dp, end = 6.dp, top = 2.dp))
                        Card {
                            Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Image(bitmap = bmp, contentDescription = "QR", modifier = Modifier.size(200.dp).clip(RoundedCornerShape(16.dp)).background(Color.White))
                                Spacer(Modifier.height(10.dp))
                                Txt(tr("share_scan_sub"), size = 12.sp, color = pal.muted)
                            }
                        }
                    }
                    Card {
                        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Txt(tr("share_how_tv"), size = 12.5.sp, color = pal.text2)
                            Txt(tr("share_how_phone"), size = 12.5.sp, color = pal.text2)
                            Txt(tr("share_battery"), size = 12.sp, color = pal.muted)
                        }
                    }
                }
            }
        }
    }
}

/** Leak test: IP address, IPv6 and DNS, each with a clear verdict. */
@Composable
fun LeakScreen() {
    val lang = LocalLang.current
    val st = App.leak
    val connected = App.status.connected
    LaunchedEffect(connected) { if (!connected) App.clearLeak() }
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("leak_title"), onBack = { Nav.back() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Note(R.drawable.ic_l_info, tr("leak_info"))
            val r = st.result
            if (st.running) {
                Column(Modifier.fillMaxWidth().padding(vertical = 34.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(Modifier.size(30.dp), color = pal.primary, strokeWidth = 3.dp)
                    Spacer(Modifier.height(14.dp))
                    Txt(tr("leak_running"), size = 14.sp, weight = FontWeight.SemiBold)
                }
            } else if (r != null && connected) {
                val state = r.s("state")
                val ip = r.o("ip") ?: JObj(); val v6 = r.o("v6") ?: JObj(); val dns = r.o("dns") ?: JObj()
                LeakBanner(state, tr(when (state) { "ok" -> "leak_all_ok"; "leak" -> "leak_found"; else -> "leak_partial" }), tr(if (state == "leak") "leak_advice" else "leak_road"))
                val servers = (dns.a("servers") ?: emptyList<Any?>()).mapNotNull { it as? JObj }.map { d -> listOf(d.s("country"), d.s("org")).filter { it.isNotEmpty() }.joinToString(" – ").ifEmpty { d.s("ip") } }.distinct().joinToString("، ") { Fmt.isolate(it) }
                Card {
                    LeakRow(ip.s("state"), tr("leak_ip"), when (ip.s("state")) {
                        "ok" -> Strings.get("leak_ip_ok", lang).replace("{ip}", Fmt.isolate(ip.s("seen"))).replace("{c}", Fmt.isolate(ip.s("country")))
                        "leak" -> Strings.get("leak_ip_bad", lang).replace("{ip}", Fmt.isolate(ip.s("seen")))
                        else -> tr("leak_unknown")
                    })
                    Line()
                    LeakRow(v6.s("state"), "IPv6", if (v6.s("state") == "leak") Strings.get("leak_v6_bad", lang).replace("{ip}", Fmt.isolate(v6.s("seen"))) else tr(if (v6.b("has")) "leak_v6_ok" else "leak_v6_none"))
                    Line()
                    LeakRow(dns.s("state"), "DNS", when (dns.s("state")) {
                        "ok" -> Strings.get("leak_dns_ok", lang).replace("{s}", servers)
                        "leak" -> Strings.get("leak_dns_bad", lang).replace("{s}", servers)
                        else -> tr("leak_unknown")
                    })
                }
            } else if (!connected) Note(R.drawable.ic_l_triangle_alert, tr("leak_need_conn"), warn = true)
            else if (st.failed) Note(R.drawable.ic_l_triangle_alert, tr("leak_failed"), warn = true)
            if (!st.running) Btn(tr(if (r != null) "leak_again" else "leak_start"), { App.runLeak() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_shield_check, enabled = connected)
        }
    }
}

@Composable
private fun LeakBanner(state: String, title: String, text: String) {
    val (bg, fg, icon) = when (state) {
        "ok" -> Triple(pal.greenSoft, pal.greenText, R.drawable.ic_l_circle_check)
        "leak" -> Triple(pal.redSoft, pal.redText, R.drawable.ic_l_circle_x)
        else -> Triple(pal.amberSoft, pal.amberText, R.drawable.ic_l_circle_help)
    }
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(bg).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Ic(icon, fg, 30.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, size = 15.sp, weight = FontWeight.Bold)
            Txt(text, size = 12.sp, color = pal.text2)
        }
    }
}

@Composable
private fun LeakRow(state: String, title: String, text: String) {
    val (bg, fg, icon) = when (state) {
        "ok" -> Triple(pal.greenSoft, pal.greenText, R.drawable.ic_l_circle_check)
        "leak" -> Triple(pal.redSoft, pal.redText, R.drawable.ic_l_circle_x)
        else -> Triple(pal.amberSoft, pal.amberText, R.drawable.ic_l_circle_help)
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(36.dp).clip(CircleShape).background(bg), contentAlignment = Alignment.Center) { Ic(icon, fg, 19.dp) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, size = 14.sp, weight = FontWeight.SemiBold)
            Txt(text, size = 12.sp, color = pal.muted)
        }
    }
}
