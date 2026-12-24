package tv.site2.shell

import org.junit.Assert.*
import org.junit.Test
import java.io.File

class DomainIndexTest {
    @Test fun matchesOnlyOnLabelBoundaries() {
        val rules = DomainIndex("a.test\nm.test\nz.test\n")
        for (name in listOf("a.test", "a.b.M.TEST.", "z.test", "analytics.google.com")) assertTrue(rules.blocks(name))
        for (name in listOf(null, "notm.test", "a.test.safe.org", "localhost", "archive.org")) assertFalse(rules.blocks(name))
    }

    @Test fun packagedListIsSortedAndUsable() {
        val hosts = File("src/main/assets/filters/domains.txt").readLines()
        assertTrue(hosts.size > 50000)
        assertEquals(hosts.distinct().sorted(), hosts)
        val rules = DomainIndex(hosts.joinToString("\n"))
        for (host in hosts) assertTrue(host, rules.blocks(host))
        for (host in listOf("archive.org", "image.tmdb.org", "api.themoviedb.org")) assertFalse(rules.blocks(host))
        assertTrue(rules.blocks("www.clarity.ms"))
    }
}
