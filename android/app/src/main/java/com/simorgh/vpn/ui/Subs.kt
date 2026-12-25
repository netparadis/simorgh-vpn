package com.simorgh.vpn.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.SubView
import com.simorgh.vpn.core.Fmt
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** "5 minutes ago" style text for a past time. */
fun ago(ms: Long, lang: String): String {
    if (ms <= 0) return Strings.get("never", lang)
    val mins = (System.currentTimeMillis() - ms) / 60000
    return when {
        mins < 1 -> Strings.get("just_now", lang)
        mins < 60 -> Strings.get("ago_min", lang).replace("{n}", Fmt.int(mins, lang))
        mins < 1440 -> Strings.get("ago_hour", lang).replace("{n}", Fmt.int(mins / 60, lang))
        else -> Strings.get("ago_day", lang).replace("{n}", Fmt.int(mins / 1440, lang))
    }
}

@Composable
fun SubsScreen() {
    val lang = LocalLang.current
    val scope = rememberCoroutineScope()
    val subs = App.subs
    var actions by remember { mutableStateOf<SubView?>(null) }
    fun update(id: String?) {
        scope.launch {
            val (ok, failed) = App.updateSubs(id)
            if (failed > 0) Toasts.show(Strings.get("sub_update_failed", lang), "error") else if (ok > 0) Toasts.show(Strings.get("sub_updated", lang), "ok")
        }
    }
    Column(Modifier.fillMaxSize()) {
        TopBar(tr("nav_subs")) {
            if (subs.isNotEmpty()) {
                IconBtn(R.drawable.ic_l_refresh_cw, { update(null) })
                IconBtn(R.drawable.ic_l_plus, { Ui.showAdd("sub") }, tint = pal.primary)
            }
        }
        if (subs.isEmpty()) {
            Empty(R.drawable.ic_l_layers, tr("empty_subs_title"), tr("empty_subs_text"), Modifier.padding(top = 40.dp)) {
                Btn(tr("add_sub"), { Ui.showAdd("sub") }, icon = R.drawable.ic_l_plus)
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(subs, key = { it.id }) { s -> SubCard(s, App.subsUpdating.contains(s.id), onUpdate = { update(s.id) }, onMore = { actions = s }) }
            }
        }
    }
    actions?.let { s -> SubSheet(s) { actions = null } }
}

@Composable
private fun SubCard(s: SubView, updating: Boolean, onUpdate: () -> Unit, onMore: () -> Unit) {
    val lang = LocalLang.current
    Card(onClick = onMore) {
        Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(42.dp).clip(RoundedCornerShape(13.dp)).background(pal.primarySoft), contentAlignment = Alignment.Center) { Ic(R.drawable.ic_l_layers, pal.primary, 20.dp) }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Txt(s.name, weight = FontWeight.Bold, size = 15.sp, maxLines = 1)
                    Txt(Strings.get("sub_meta", lang).replace("{n}", Fmt.int(s.count.toLong(), lang)).replace("{t}", ago(s.updatedAt, lang)), size = 12.sp, color = pal.muted, maxLines = 1)
                }
                Box(Modifier.size(40.dp).clip(CircleShape).background(pal.surface2).clickable(enabled = !updating, onClick = onUpdate), contentAlignment = Alignment.Center) {
                    if (updating) CircularProgressIndicator(Modifier.size(16.dp), color = pal.primary, strokeWidth = 2.dp) else Ic(R.drawable.ic_l_refresh_cw, pal.primary, 17.dp)
                }
            }
            if (s.error != null) {
                Spacer(Modifier.height(10.dp))
                Txt(tr("sub_last_failed"), size = 12.sp, color = pal.redText, maxLines = 2)
            }
            if (s.total > 0 || s.used > 0) {
                Spacer(Modifier.height(12.dp))
                val frac = if (s.total > 0) (s.used.toFloat() / s.total).coerceIn(0f, 1f) else 0f
                if (s.total > 0) {
                    Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(pal.surface3)) {
                        Box(Modifier.fillMaxWidth(frac).height(6.dp).clip(CircleShape).background(if (frac > 0.9f) pal.red else if (frac > 0.7f) pal.amber else pal.green))
                    }
                    Spacer(Modifier.height(6.dp))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Txt(tr("used") + "  " + Fmt.bytes(s.used.toDouble(), lang), size = 12.sp, color = pal.text2, maxLines = 1)
                    if (s.total > 0) Txt(tr("of_total") + "  " + Fmt.bytes(s.total.toDouble(), lang), size = 12.sp, color = pal.muted, maxLines = 1)
                }
            }
            if (s.expire > 0) {
                Spacer(Modifier.height(6.dp))
                val days = (s.expire * 1000 - System.currentTimeMillis()) / 86400000
                val date = Fmt.digits(SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(s.expire * 1000)), lang)
                Txt(if (days < 0) tr("expired") else Strings.get("expires_in", lang).replace("{n}", Fmt.int(days, lang)).replace("{d}", Fmt.isolate(date)), size = 12.sp, color = if (days < 3) pal.redText else pal.muted, maxLines = 1)
            }
        }
    }
}

@Composable
private fun SubSheet(s: SubView, onClose: () -> Unit) {
    val lang = LocalLang.current
    var edit by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    if (edit) {
        var name by remember { mutableStateOf(s.name) }
        var url by remember { mutableStateOf(s.url) }
        Sheet(tr("edit"), onClose) {
            Txt(tr("name"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
            Field(name, { name = it })
            Spacer(Modifier.height(12.dp))
            Txt(tr("sub_url"), size = 12.sp, color = pal.muted, modifier = Modifier.padding(bottom = 6.dp))
            Field(url, { url = it }, ltr = true, uri = true, singleLine = false, maxLines = 4)
            Spacer(Modifier.height(16.dp))
            Btn(tr("save"), { App.editSub(s.id, name, url); Toasts.show(Strings.get("saved", lang), "ok"); onClose() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_l_check)
        }
        return
    }
    Sheet(s.name, onClose) {
        Txt(s.url, size = 12.sp, color = pal.muted, maxLines = 2, ltr = true, mono = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        SheetAction(R.drawable.ic_l_pencil, tr("edit")) { edit = true }
        SheetAction(R.drawable.ic_l_copy, tr("copy_link")) { App.copy(s.url); Toasts.show(Strings.get("copied", lang), "ok"); onClose() }
        if (s.webUrl.startsWith("http")) SheetAction(R.drawable.ic_l_external_link, tr("open_panel")) { Ui.openUrl?.invoke(s.webUrl); onClose() }
        SheetAction(R.drawable.ic_l_trash_2, tr("delete"), danger = true, sub = tr("sub_delete_sub")) { confirm = true }
    }
    if (confirm) Confirm(tr("delete_title"), Strings.get("delete_one_text", lang).replace("{name}", s.name), tr("delete"), onDismiss = { confirm = false }) { App.deleteSub(s.id); onClose() }
}
