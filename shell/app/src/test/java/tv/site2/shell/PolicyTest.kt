package tv.site2.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import tv.site2.shell.NavigationPolicy.Verdict.ALLOW
import tv.site2.shell.NavigationPolicy.Verdict.ASK
import tv.site2.shell.NavigationPolicy.Verdict.BLOCK

class PolicyTest {
    private val policy = NavigationPolicy("https://www.tube.org/", listOf("login.example.com"))

    @Test fun staysOnTheSite() {
        assertEquals(ALLOW, policy.check("https://tube.org/watch?v=1|2", false))
        assertEquals(ALLOW, policy.check("https://player.tube.org/x", false))
        assertEquals(ALLOW, policy.check("https://login.example.com/start", false))
    }

    @Test fun blocksRedirectsAndAsksForLinks() {
        assertEquals(BLOCK, policy.check("https://ads.test/win", false))
        assertEquals(ASK, policy.check("https://other.test/", true))
        assertEquals(BLOCK, policy.check("https://nottube.org.evil.test/", false))
        assertEquals(BLOCK, policy.check("https://faketube.org/", false))
    }

    @Test fun neverOpensOtherApps() {
        assertEquals(BLOCK, policy.check("intent://scan/#Intent;scheme=zxing;end", true))
        assertEquals(BLOCK, policy.check("market://details?id=x", true))
        assertEquals(BLOCK, policy.check("javascript:alert(1)", true))
    }

    @Test fun followsAMovedSite() {
        policy.adopt("https://tube.net/home")
        assertEquals(ALLOW, policy.check("https://www.tube.net/a", false))
    }

    @Test fun knowsSharedEndings() {
        assertEquals("bbc.co.uk", NavigationPolicy.siteOf("video.bbc.co.uk"))
        assertEquals("tube.org", NavigationPolicy.siteOf("a.b.tube.org"))
        assertEquals("10.0.2.2", NavigationPolicy.siteOf("10.0.2.2"))
    }

    @Test fun resumesOnlyTheSameUnfinishedVideo() {
        assertTrue(ResumeStore.isWorthSaving(600.0, 3600.0))
        assertFalse(ResumeStore.isWorthSaving(5.0, 3600.0))
        assertFalse(ResumeStore.isWorthSaving(3500.0, 3600.0))
        assertTrue(ResumeStore.matches(ResumeStore.Spot(600.0, 3600.0), 3600.4))
        assertFalse(ResumeStore.matches(ResumeStore.Spot(600.0, 3600.0), 30.0))
    }

    @Test fun formatsTheClock() {
        assertEquals("01:05", PlayerOverlay.format(65.0))
        assertEquals("2:00:09", PlayerOverlay.format(7209.9))
    }
}
