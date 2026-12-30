package com.simorgh.vpn.core

/** Chooses which core (Xray or sing-box) runs a profile (port of src/main/coresel.js). */
object CoreSelect {
    class Pick(val core: String, val fallback: Boolean)
    class Unsupported : Exception("unsupported")
    /** Neither core supports both servers of a chain. */
    class ChainUnsupported : Exception("chain unsupported")

    /** The second server of a chain is reached through a tunnel already: WireGuard noise would only be in the way. */
    fun inner(p: JObj): JObj {
        val wg = p.o("wg") ?: return p
        return if (wg.b("noise")) JObj(p).also { it["wg"] = JObj(wg).also { w -> w["noise"] = false } } else p
    }

    /** Two chained servers run inside one core process, so both have to be supported by it. */
    fun resolve(profile: JObj, s: JObj, front: JObj? = null): Pick {
        val p = if (front != null) inner(profile) else profile
        val chainable = front == null || (p.s("protocol") != "custom" && front.s("protocol") != "custom")
        val x = chainable && XrayConfig.supports(p) && (front == null || XrayConfig.supports(front))
        val sb = chainable && SingboxConfig.supports(p) && (front == null || SingboxConfig.supports(front))
        if (!x && !sb) throw if (front != null) ChainUnsupported() else Unsupported()
        val pref = s.s("core").ifEmpty { "auto" }
        if (pref == "xray" && x) return Pick("xray", false)
        if (pref == "singbox" && sb) return Pick("singbox", false)
        val core = when {
            p.s("protocol") == "custom" -> p.s("customCore")
            p.s("protocol") == "wireguard" && sb -> "singbox"
            x && !XrayConfig.needsRelay(p) && !(front != null && XrayConfig.needsRelay(front)) -> "xray"
            sb -> "singbox"
            else -> "xray"
        }
        return Pick(core, pref != "auto")
    }
}
