package com.simorgh.vpn.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.snap
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.simorgh.vpn.App
import com.simorgh.vpn.R
import com.simorgh.vpn.core.b
import com.simorgh.vpn.core.s

/** Where the user is: one of four tabs, plus a stack of pages opened on top of them. */
object Nav {
    var tab by mutableStateOf("home")
        private set
    val pages = mutableStateListOf<String>()

    fun go(t: String) {
        pages.clear()
        tab = t
    }

    fun open(page: String) {
        if (pages.lastOrNull() != page) pages.add(page)
    }

    /** @return false when there is nothing left to go back to */
    fun back(): Boolean {
        if (pages.isNotEmpty()) { pages.removeAt(pages.size - 1); return true }
        if (tab != "home") { tab = "home"; return true }
        return false
    }
}

/** One screen on the way from a tab into its pages; [depth] 0 is the tab itself. */
private data class Dest(val key: String, val depth: Int)

/** UI-wide transient state and the hooks the activity provides. */
object Ui {
    var addSheet by mutableStateOf(false)
    /** "" | "manual" | "sub": which form the add sheet opens with */
    var addMode by mutableStateOf("")
    /** Subscription URL the add sheet starts with (from a scanned or shared link). */
    var addUrl by mutableStateOf("")
    /** Id of the config whose action sheet is open, and the form it shows ("" | "edit" | "qr"). */
    var profileSheet by mutableStateOf<String?>(null)
    var profileSheetMode by mutableStateOf("")
    var speedSheet by mutableStateOf(false)
    var warpSheet by mutableStateOf(false)
    /** Saves text to a file the user picks; opens a backup file; offers to pin the home-screen widget. */
    var saveFile: ((name: String, text: String) -> Unit)? = null
    var pickBackup: (() -> Unit)? = null
    var addWidget: (() -> Unit)? = null
    var scanQr: (() -> Unit)? = null
    var share: ((title: String, text: String) -> Unit)? = null
    var openUrl: ((String) -> Unit)? = null
    var openVpnSettings: (() -> Unit)? = null
    /** Window bounds of the power button; used by the end-to-end test to tap it like a finger would. */
    @Volatile var powerBounds: Rect = Rect.Zero
    /** Window bounds of the whole connect slider. */
    @Volatile var sliderBounds: Rect = Rect.Zero
    /** The globe, for the end-to-end test: where a country's dot is on screen, the longitude facing the viewer, the open card. */
    @Volatile var mapLocate: ((String) -> androidx.compose.ui.geometry.Offset?)? = null
    @Volatile var mapLon = 0f
    @Volatile var mapPicked: String? = null
    /** How far the settings list is scrolled; read by the end-to-end test. */
    @Volatile var settingsScroll = 0
    /** Id of the config open in the field-by-field editor. */
    var editId by mutableStateOf<String?>(null)

    fun showAdd(mode: String = "") {
        if (mode != "sub") addUrl = ""
        addMode = mode
        addSheet = true
    }
}

@Composable
fun Root() {
    val settings = App.settings
    val lang = settings.s("language", "fa")
    SimorghTheme(dark = settings.s("theme") != "light", lang = lang) {
        val page = Nav.pages.lastOrNull()
        val dest = Dest(page ?: ("tab:" + Nav.tab), Nav.pages.size)
        val still = settings.b("reduceMotion")
        // Every screen keeps its scroll position and inputs while it is on the way back; a closed page starts fresh next time.
        val saved = rememberSaveableStateHolder()
        val open = Nav.pages.toList()
        val before = remember { arrayOf(open) }
        LaunchedEffect(open) { for (p in before[0]) if (p !in open) saved.removeState(p); before[0] = open }
        Box(Modifier.fillMaxSize().background(pal.bg)) {
            AnimatedContent(
                targetState = dest, modifier = Modifier.fillMaxSize(), label = "page", contentKey = { it.key },
                transitionSpec = {
                    val t = if (still) 0 else 300
                    val move = tween<androidx.compose.ui.unit.IntOffset>(t, easing = FastOutSlowInEasing)
                    val forward = targetState.depth > initialState.depth
                    val change = when {
                        still || targetState.depth == initialState.depth -> fadeIn(tween(if (still) 0 else 200)) togetherWith fadeOut(tween(if (still) 0 else 120))
                        // a page slides in over the list it was opened from, and back out the same way
                        forward -> slideIntoContainer(SlideDirection.Start, move) togetherWith (slideOutOfContainer(SlideDirection.Start, move) { it / 4 } + fadeOut(tween(t)))
                        else -> (slideIntoContainer(SlideDirection.End, move) { it / 4 } + fadeIn(tween(t))) togetherWith slideOutOfContainer(SlideDirection.End, move)
                    }
                    change.targetContentZIndex = targetState.depth.toFloat()
                    change using SizeTransform(clip = false) { _, _ -> snap() }
                }
            ) { d ->
                val k = d.key
                saved.SaveableStateProvider(k) {
                    // tabs leave room for the bar below, so their height (and scroll range) never changes
                    Box(Modifier.fillMaxSize().background(pal.bg).then(if (k.startsWith("tab:")) Modifier.navigationBarsPadding().padding(bottom = 64.dp) else Modifier)) {
                        when (k) {
                            "tab:home" -> HomeScreen()
                            "tab:locations" -> LocationsScreen()
                            "tab:subs" -> SubsScreen()
                            "tab:settings" -> SettingsScreen()
                            "usage" -> UsageScreen()
                            "logs" -> LogsScreen()
                            "conns" -> ConnectionsScreen()
                            "share" -> ShareScreen()
                            "leak" -> LeakScreen()
                            "about" -> AboutScreen()
                            "split" -> SplitScreen()
                            "edit" -> EditConfigScreen()
                            else -> SettingsPage(k)
                        }
                    }
                }
            }
            AnimatedVisibility(
                visible = page == null, modifier = Modifier.align(Alignment.BottomCenter),
                enter = slideInVertically(tween(if (still) 0 else 260)) { it }, exit = slideOutVertically(tween(if (still) 0 else 200)) { it }
            ) { BottomNav() }
            ToastHost(bottomOffset = if (page == null) 84.dp else 20.dp)
        }
        if (Ui.warpSheet) WarpSheet { Ui.warpSheet = false }
        if (Ui.speedSheet) SpeedSheet { Ui.speedSheet = false }
        if (Ui.addSheet) key(Ui.addMode) { AddSheet(onClose = { Ui.addSheet = false }) }
        BackHandler(enabled = page != null || Nav.tab != "home") { Nav.back() }
    }
}

@Composable
private fun BottomNav() {
    val items = listOf(
        Triple("home", R.drawable.ic_l_house, "nav_home"), Triple("locations", R.drawable.ic_l_earth, "nav_locations"),
        Triple("subs", R.drawable.ic_l_layers, "nav_subs"), Triple("settings", R.drawable.ic_l_sliders_horizontal, "nav_settings")
    )
    // the bar's background runs under the system navigation bar; its buttons stay above it
    Box(Modifier.fillMaxWidth().background(pal.nav).border(1.dp, pal.line)) {
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            for ((id, icon, label) in items) {
                val on = Nav.tab == id
                Row(
                    Modifier.weight(if (on) 1.5f else 1f).padding(horizontal = 4.dp).height(44.dp).clip(RoundedCornerShape(16.dp))
                        .background(if (on) pal.primarySoft else androidx.compose.ui.graphics.Color.Transparent)
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { Nav.go(id) },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center
                ) {
                    Ic(icon, if (on) pal.primary else pal.muted, 21.dp)
                    if (on) {
                        Spacer(Modifier.width(8.dp))
                        Txt(tr(label), color = pal.primary, size = 13.sp, weight = FontWeight.SemiBold, maxLines = 1)
                    }
                }
            }
        }
    }
}
