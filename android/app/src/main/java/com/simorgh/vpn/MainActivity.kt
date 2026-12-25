package com.simorgh.vpn

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.lifecycleScope
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.simorgh.vpn.core.Fmt
import com.simorgh.vpn.core.s
import com.simorgh.vpn.ui.Nav
import com.simorgh.vpn.ui.Root
import com.simorgh.vpn.ui.Strings
import com.simorgh.vpn.ui.Toasts
import com.simorgh.vpn.ui.Ui
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch

/** The only screen host: a Jetpack Compose UI drawn edge to edge. */
class MainActivity : ComponentActivity() {
    private var consent: CompletableDeferred<Boolean>? = null

    private val vpnConsent = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        consent?.complete(res.resultCode == RESULT_OK)
        consent = null
    }

    private val qrScanner = registerForActivityResult(ScanContract()) { res ->
        val text = res.contents
        if (text != null) importExternal(text)
    }

    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        App.init(this)
        App.vpnPermission = { askVpn() }
        Ui.scanQr = {
            try {
                qrScanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false).setOrientationLocked(true).setPrompt(""))
            } catch (e: Exception) {
                Logs.add("app", "scanner: $e")
            }
        }
        Ui.share = { title, text ->
            try {
                startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text), title))
            } catch (_: Exception) {
            }
        }
        Ui.openUrl = { url -> try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) { } }
        Ui.openVpnSettings = { try { startActivity(Intent(Settings.ACTION_VPN_SETTINGS)) } catch (_: Exception) { } }

        setContent {
            val dark = App.settings.s("theme") != "light"
            // system bar icons follow the app theme; the bars themselves stay transparent
            LaunchedEffect(dark) {
                val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(style, style)
            }
            Root()
        }

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            try { notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS) } catch (_: Exception) { }
        }
        if (savedInstanceState == null) handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    /** Links shared to the app from another app ("Share" → Simorgh) or opened as vless:// etc. */
    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val text = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        }
        if (!text.isNullOrBlank()) importExternal(text)
    }

    private fun importExternal(text: String) {
        lifecycleScope.launch {
            val lang = App.lang
            val r = App.importText(text)
            when {
                r.subscriptionUrl != null -> { Ui.addUrl = r.subscriptionUrl; Ui.showAdd("sub") }
                r.added > 0 -> { Toasts.show(Strings.get("imported", lang).replace("{n}", Fmt.int(r.added.toLong(), lang)), "ok"); Nav.go("locations") }
                r.dup > 0 -> Toasts.show(Strings.get("import_dup", lang), "info")
                else -> Toasts.show(Strings.get("err_no_config_found", lang), "error")
            }
        }
    }

    private suspend fun askVpn(): Boolean {
        val intent = try { VpnService.prepare(this) } catch (e: Exception) { null } ?: return true
        val d = CompletableDeferred<Boolean>()
        consent = d
        try {
            vpnConsent.launch(intent)
        } catch (e: Exception) {
            consent = null
            return false
        }
        return d.await()
    }

    override fun onResume() {
        super.onResume()
        App.onUiVisible()
    }

    override fun onPause() {
        App.onUiHidden()
        super.onPause()
    }

    override fun onDestroy() {
        consent?.complete(false)
        consent = null
        if (isFinishing) { App.vpnPermission = null; Ui.scanQr = null; Ui.share = null; Ui.openUrl = null; Ui.openVpnSettings = null }
        super.onDestroy()
    }
}
