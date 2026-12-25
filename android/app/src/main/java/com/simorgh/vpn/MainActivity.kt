package com.simorgh.vpn

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.WebViewAssetLoader
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONObject

/** Hosts the shared web UI and wires it to the native side. */
class MainActivity : ComponentActivity() {

    lateinit var webView: WebView
        private set
    @Volatile var pageReady = false
        private set

    private var pendingVpnConfig: String? = null
    private var pendingScanId = 0

    private val vpnConsent = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val cfg = pendingVpnConfig
        pendingVpnConfig = null
        if (res.resultCode == RESULT_OK && cfg != null) SimorghVpnService.start(this, cfg)
        else event("vpn", JSONObject().put("state", "error").put("code", "VPN_DENIED").put("detail", "").toString())
    }

    private val qrScanner = registerForActivityResult(ScanContract()) { res ->
        val id = pendingScanId
        pendingScanId = 0
        if (id != 0) {
            val text = res.contents
            callback(id, if (text == null) JSONObject().put("canceled", true).toString() else JSONObject().put("text", text).toString())
        }
    }

    private val notifPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Logs.add("app", "activity created")
        Cores.prepareAssets(this)

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView = WebView(this)
        webView.setBackgroundColor(Color.parseColor("#0a0e1c"))
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = false
        webView.settings.textZoom = 100
        webView.overScrollMode = WebView.OVER_SCROLL_NEVER
        webView.isVerticalScrollBarEnabled = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != "appassets.androidplatform.net"

            override fun onPageFinished(view: WebView, url: String) {
                pageReady = true
            }
        }
        webView.addJavascriptInterface(NativeBridge(this), "Native")
        setContentView(webView)

        SimorghVpnService.listener = { json -> event("vpn", json) }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.__back && window.__back()) ? 1 : 0") { r ->
                    if (r != "1") moveTaskToBack(true)
                }
            }
        })
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            try { notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS) } catch (_: Exception) { }
        }
    }

    override fun onResume() {
        super.onResume()
        if (pageReady) event("resume", "{}")
    }

    override fun onDestroy() {
        Logs.add("app", "activity destroyed (finishing=$isFinishing, changingConfig=$isChangingConfigurations)")
        SimorghVpnService.listener = null
        webView.destroy()
        super.onDestroy()
    }

    /** Called by the bridge: asks for VPN consent when needed, then starts the service. */
    fun requestVpn(config: String) {
        val intent = try { VpnService.prepare(this) } catch (e: Exception) { null }
        if (intent == null) {
            SimorghVpnService.start(this, config)
        } else {
            pendingVpnConfig = config
            try {
                vpnConsent.launch(intent)
            } catch (e: Exception) {
                pendingVpnConfig = null
                event("vpn", JSONObject().put("state", "error").put("code", "VPN_DENIED").put("detail", e.toString()).toString())
            }
        }
    }

    fun scanQr(id: Int) {
        pendingScanId = id
        try {
            qrScanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false).setOrientationLocked(true).setPrompt(""))
        } catch (e: Exception) {
            pendingScanId = 0
            callback(id, JSONObject().put("canceled", true).toString())
        }
    }

    fun callback(id: Int, json: String) = js("window.__nativeCb && window.__nativeCb($id, ${JSONObject.quote(json)})")

    fun event(type: String, json: String) = js("window.__nativeEvent && window.__nativeEvent(${JSONObject.quote(type)}, ${JSONObject.quote(json)})")

    private fun js(code: String) {
        runOnUiThread {
            try {
                webView.evaluateJavascript(code, null)
            } catch (_: Throwable) {
            }
        }
    }
}
