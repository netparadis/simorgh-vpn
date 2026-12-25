package com.simorgh.vpn

import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private fun res(name: String): String = javaClass.classLoader!!.getResourceAsStream(name)!!.bufferedReader(Charsets.UTF_8).use { it.readText() }

    @Test
    fun kotlinLogicMatchesTheDesktopImplementation() {
        val fails = FixtureCheck.run(res("fixtures.json"), res("countries.json"))
        assertTrue("${fails.size} differences:\n" + fails.take(25).joinToString("\n"), fails.isEmpty())
        assertTrue("fixtures were exercised", FixtureCheck.checks > 300)
    }

    @Test
    fun usageReportAndFormatting() {
        val fails = UsageCheck.run()
        assertTrue(fails.joinToString("\n"), fails.isEmpty())
    }
}
