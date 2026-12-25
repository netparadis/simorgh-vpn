package com.simorgh.vpn.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import com.simorgh.vpn.R

/** Colours of the app; the same palette as the desktop build. */
class Palette(
    val dark: Boolean,
    val bg: Color, val bg2: Color, val surface: Color, val surface2: Color, val surface3: Color,
    val line: Color, val line2: Color, val text: Color, val text2: Color, val muted: Color,
    val primary: Color, val primaryStrong: Color, val primarySoft: Color,
    val green: Color, val greenSoft: Color, val greenText: Color,
    val amber: Color, val amberSoft: Color, val amberText: Color,
    val red: Color, val redSoft: Color, val redText: Color,
    val orange: Color, val nav: Color, val scrim: Color,
    val skyTop: Color, val glowA: Color, val glowB: Color
)

val DarkPalette = Palette(
    dark = true,
    bg = Color(0xFF0A0E1C), bg2 = Color(0xFF0F1426), surface = Color(0xFF151B30), surface2 = Color(0xFF1C2340), surface3 = Color(0xFF252D4F),
    line = Color(0x12FFFFFF), line2 = Color(0x1FFFFFFF), text = Color(0xFFEEF1FF), text2 = Color(0xFFAAB2D5), muted = Color(0xFF7C85AD),
    primary = Color(0xFF7C8BFF), primaryStrong = Color(0xFF6373FF), primarySoft = Color(0x297C8BFF),
    green = Color(0xFF2EE6A6), greenSoft = Color(0x242EE6A6), greenText = Color(0xFF3FE3AC),
    amber = Color(0xFFF5A524), amberSoft = Color(0x29F5A524), amberText = Color(0xFFFFBE55),
    red = Color(0xFFF0506E), redSoft = Color(0x29F0506E), redText = Color(0xFFFF7D95),
    orange = Color(0xFFFF8A4C), nav = Color(0xF2151B30), scrim = Color(0x9E04060E),
    skyTop = Color(0xFF0C1024), glowA = Color(0x55604EDC), glowB = Color(0x2414B886)
)

val LightPalette = Palette(
    dark = false,
    bg = Color(0xFFEEF1FB), bg2 = Color(0xFFE6EAF8), surface = Color(0xFFFFFFFF), surface2 = Color(0xFFF3F5FD), surface3 = Color(0xFFE8ECFA),
    line = Color(0x141E285A), line2 = Color(0x241E285A), text = Color(0xFF171C33), text2 = Color(0xFF4A5273), muted = Color(0xFF7D85A3),
    primary = Color(0xFF4F5EE8), primaryStrong = Color(0xFF4353E0), primarySoft = Color(0x1A4F5EE8),
    green = Color(0xFF14B886), greenSoft = Color(0x2114B886), greenText = Color(0xFF0E9D72),
    amber = Color(0xFFF5A524), amberSoft = Color(0x29F5A524), amberText = Color(0xFFC47D05),
    red = Color(0xFFF0506E), redSoft = Color(0x1FF0506E), redText = Color(0xFFDC3558),
    orange = Color(0xFFFF8A4C), nav = Color(0xF5FFFFFF), scrim = Color(0x61181E3C),
    skyTop = Color(0xFFE9EDFB), glowA = Color(0x66FFBE8C), glowB = Color(0x5596AAFF)
)

val LocalPalette = staticCompositionLocalOf { DarkPalette }
val LocalLang = staticCompositionLocalOf { "fa" }

val Vazir = FontFamily(
    Font(R.font.vazirmatn_regular, FontWeight.Normal),
    Font(R.font.vazirmatn_medium, FontWeight.Medium),
    Font(R.font.vazirmatn_semibold, FontWeight.SemiBold),
    Font(R.font.vazirmatn_bold, FontWeight.Bold)
)

val pal: Palette
    @Composable @ReadOnlyComposable get() = LocalPalette.current

val isRtl: Boolean
    @Composable @ReadOnlyComposable get() = LocalLayoutDirection.current == LayoutDirection.Rtl

@Composable
fun SimorghTheme(dark: Boolean, lang: String, content: @Composable () -> Unit) {
    val p = if (dark) DarkPalette else LightPalette
    val scheme = if (dark) darkColorScheme(primary = p.primary, onPrimary = Color.White, background = p.bg, surface = p.surface, onSurface = p.text, onBackground = p.text, surfaceVariant = p.surface2, onSurfaceVariant = p.text2, error = p.red, outline = p.line2)
    else lightColorScheme(primary = p.primary, onPrimary = Color.White, background = p.bg, surface = p.surface, onSurface = p.text, onBackground = p.text, surfaceVariant = p.surface2, onSurfaceVariant = p.text2, error = p.red, outline = p.line2)
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(
            LocalPalette provides p,
            LocalLang provides lang,
            LocalLayoutDirection provides (if (lang == "fa") LayoutDirection.Rtl else LayoutDirection.Ltr),
            content = content
        )
    }
}
