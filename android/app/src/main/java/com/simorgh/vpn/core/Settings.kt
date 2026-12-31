package com.simorgh.vpn.core

/** Default settings. Keys match the desktop build so the two config.json files stay compatible. */
object Settings {
    fun defaults(): JObj = jobj(
        "language" to "fa", "theme" to "dark", "reduceMotion" to false,
        "mode" to "vpn", "core" to "auto", "mixedPort" to 10808, "allowLan" to false,
        "share" to false, "sharePort" to 10810, "shareAuth" to false, "shareUser" to "paradis", "sharePass" to "",
        "killSwitch" to false, "ksAllowLan" to true,
        "splitMode" to "off", "splitApps" to JArr(),
        "bypassIran" to true, "bypassLan" to true, "blockAds" to false, "blockQuic" to false,
        "directDomains" to JArr(), "proxyDomains" to JArr(), "blockDomains" to JArr(),
        "remoteDns" to "https://1.1.1.1/dns-query", "directDns" to "auto",
        "ipv6" to false, "sniffing" to true, "fragment" to false, "fragmentLength" to "100-200", "fragmentDelay" to "10-20",
        "mux" to false, "muxConcurrency" to 8, "fingerprint" to "", "allowInsecure" to false,
        "tunStack" to "mixed", "tunMtu" to 9000, "strictRoute" to true,
        "logLevel" to "warning",
        "autoConnect" to false, "autoStart" to false, "minimizeToTray" to true, "autoReconnect" to true, "autoFailover" to true,
        "pingMode" to "real", "testUrl" to "http://www.gstatic.com/generate_204", "subAutoUpdateHours" to 12, "autoPingOnOpen" to false, "connLog" to true, "connNames" to false
    )

    /** Settings whose change needs a reconnect to take effect. */
    val LIVE = setOf("core", "share", "sharePort", "shareAuth", "shareUser", "sharePass", "splitMode", "splitApps", "bypassIran", "bypassLan", "blockAds", "blockQuic", "directDomains", "proxyDomains", "blockDomains", "remoteDns", "directDns", "ipv6", "sniffing", "fragment", "fragmentLength", "fragmentDelay", "mux", "fingerprint", "allowInsecure", "logLevel", "connNames")
}
