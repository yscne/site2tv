package tv.site2.shell

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FeedTest {
    private fun source(items: String = "data", link: String = "/w/{id}", image: String? = "{thumbs.1.url}") = RowSource(
        JSONObject().put("title", "New").put("json", "https://tube.test/api/list?a=1").put("items", items)
            .put("link", link).put("label", "{name}").put("image", image),
    )

    @Test fun readsCardsFromAFeed() {
        val feed = """{"data":[
            {"id":7,"name":"Seven","thumbs":[{"url":"/a.jpg"},{"url":"//cdn.test/b.jpg"}]},
            {"id":8,"name":["Eight","Acht"]},
            {"id":9,"name":null},
            {"name":"No id"}, 5]}"""
        assertEquals(
            listOf(
                Card("https://tube.test/w/7", "Seven", "https://cdn.test/b.jpg"),
                Card("https://tube.test/w/8", "Eight", null),
            ),
            HomeFeed.cardsFromJson(source(), feed),
        )
    }

    @Test fun acceptsABareListAndFullAddresses() {
        val cards = HomeFeed.cardsFromJson(source("", "{url}", null), """[{"url":"https://tube.test/x","name":"X"}]""")
        assertEquals(listOf(Card("https://tube.test/x", "X", null)), cards)
        assertEquals(emptyList<Card>(), HomeFeed.cardsFromJson(source("no.such.list"), "{}"))
    }

    @Test fun fillsTemplatesOnlyCompletely() {
        val item = JSONObject("""{"a":{"b":"x"},"n":null}""")
        assertEquals("/x/x", HomeFeed.fill("/{a.b}/{a.b}", item))
        assertNull(HomeFeed.fill("/{n}", item))
        assertNull(HomeFeed.fill("/{a}", item))
    }

    @Test fun rowsSurviveTheCache() {
        val rows = listOf(Row("A", listOf(Card("https://t.test/1", "One", null), Card("https://t.test/2", "Two", "https://t.test/2.jpg"))))
        assertEquals(rows, HomeFeed.fromJson(JSONArray(HomeFeed.toJson(rows).toString())))
    }

    @Test fun readsTheConfigOfAnAppWithoutProfile() {
        val site = SiteConfig(JSONObject("""{"url":"https://t.test/","color":"#102030","page":{}}"""))
        assertEquals(emptyList<RowSource>(), site.rows)
        assertNull(site.stream)
        assertEquals("{}", site.page.toString())
    }
}
