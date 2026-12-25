package com.simorgh.vpn.core

/** Chooses which core (Xray or sing-box) runs a profile (port of src/main/coresel.js). */
object CoreSelect {
    class Pick(val core: String, val fallback: Boolean)
    class Unsupported : Exception("unsupported")

    fun resolve(p: JObj, s: JObj): Pick {
        val x = XrayConfig.supports(p)
        val sb = SingboxConfig.supports(p)
        if (!x && !sb) throw Unsupported()
        val pref = s.s("core").ifEmpty { "auto" }
        if (pref == "xray" && x) return Pick("xray", false)
        if (pref == "singbox" && sb) return Pick("singbox", false)
        val core = when {
            p.s("protocol") == "custom" -> p.s("customCore")
            p.s("protocol") == "wireguard" && sb -> "singbox"
            x && !XrayConfig.needsRelay(p) -> "xray"
            sb -> "singbox"
            else -> "xray"
        }
        return Pick(core, pref != "auto")
    }
}
