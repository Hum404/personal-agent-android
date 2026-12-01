package expo.modules.adapreview

import java.util.Base64
import org.junit.Assert.*
import org.junit.Test

class PreviewPolicyTest {
    private val search = PreviewProvider.SEARCH
    private val maps = PreviewProvider.MAPS

    @Test fun acceptsProviderDocumentsAndExpectedResources() {
        assertEquals(search, PreviewProvider.fromInitial("https://CN.BING.COM:443/search?q=%E5%AD%A6%E4%B9%A0"))
        assertEquals(maps, PreviewProvider.fromInitial("https://www.google.com/maps/search/?api=1&query=public%20library"))
        assertTrue(maps.allowsPage("https://www.google.com/maps/place/%E5%85%AC%E5%9B%AD"))
        assertTrue(search.allowsResource("https://www.bing.com/rb/123/abc.css?version=1"))
        assertTrue(search.allowsResource("https://cn.bing.com/rb/id/content/mobile.css"))
        assertFalse(search.allowsResource("https://www.bing.com/rb/123/track"))
        assertFalse(search.allowsPage("https://www.bing.com/rb/123/abc.css"))
        assertTrue(maps.allowsResource("https://www.google.com/images/branding/googlelogo/2x/logo.png"))
        assertFalse(maps.allowsPage("https://www.google.com/images/branding/googlelogo/2x/logo.png"))
        assertFalse(maps.allowsResource("https://www.google.com/images/private/upload.png"))
        assertTrue(search.allowsResource("https://r.bing.com/rp/core.css"))
        assertTrue(search.allowsResource("https://tse4.mm.bing.net/th?id=icon"))
        assertTrue(maps.allowsResource("https://maps.googleapis.com/maps/api/js?v=weekly"))
        assertTrue(maps.allowsResource("https://fonts.gstatic.com/s/roboto/font.woff2"))
        assertTrue(maps.allowsResource("https://www.google.com/maps/_/js/k=maps.m.en/m=base"))
        assertTrue(maps.allowsResource("https://www.gstatic.com/_/mss/boq-maps/_/js/k=boq-maps.en"))
        assertFalse(maps.allowsResource("https://www.gstatic.com/_/mss/boq-payments/_/js"))
        assertFalse(maps.allowsResource("https://maps.googleapis.com/maps/api/js/AuthenticationService.Authenticate"))
        assertFalse(maps.allowsResource("https://www.google.com/maps/billing/invoices"))
        assertTrue(maps.allowsResource("https://mt0.google.com/vt/lyrs=m&z=1"))
    }

    @Test fun pagesAndSubresourcesAreScopedIndependently() {
        for (url in listOf("https://www.bing.com/ck/a?u=a1abc", "https://r.bing.com/rp/core.css",
            "https://www.bing.com/search/", "https://www.bing.com/search?next=https://elsewhere.org",
            "https://www.google.com/maps/url?url=https://elsewhere.org",
            "https://www.google.com/maps/./place", "https://www.google.com/maps/%252e%252e/place")) {
            assertNull(url, PreviewProvider.fromInitial(url))
        }
        for (url in listOf("https://login.live.com/oauth", "https://www.bing.com/fd/ls/l?ping=yes",
            "https://accounts.google.com/maps", "https://maps.googleapis.com/analytics",
            "https://th.bing.com/unrelated", "https://www.google.com/maps/preview/log204")) {
            assertFalse(url, search.allowsResource(url)); assertFalse(url, maps.allowsResource(url))
        }
        assertFalse(search.allowsResource("https://maps.gstatic.com/mapfiles/pin.png"))
        assertFalse(maps.allowsResource("https://r.bing.com/rp/core.css"))
    }

    @Test fun malformedAuthorityAndEncodedDelimitersStayOutsidePreview() {
        for (url in listOf("http://www.bing.com/search", "intent://www.bing.com/search",
            "https://user@www.bing.com/search", "https://www.bing.com:8443/search", "https://www.bing.com:/search",
            "https://www.bing.com./search", "https://www.bing.com.elsewhere.org/search",
            "https://ｗｗｗ.bing.com/search", "https://www.bing.com\\@elsewhere.org/search",
            "https://www.google.com/maps/%2F%2Fevil.com", "https://www.google.com/maps/%2e%2e/accounts",
            "https://www.google.com/maps/%5cstart", "https://www.google.com/maps/\u0001here",
            "https://www.bing.com/search?q=%0D%0Aevil", "https://www.bing.com/search?q=%XY")) {
            assertNull(url, PreviewProvider.fromInitial(url)); assertFalse(url, search.allowsResource(url)); assertFalse(url, maps.allowsResource(url))
        }
    }

    @Test fun externalLinksHaveTrackingRemovedAndMeaningfulParametersPreserved() {
        val landed = "https://news.example.org/story?topic=%E4%B9%A6&utm_campaign=feed&offset=2&MSCLKID=z#part"
        val expected = "https://news.example.org/story?topic=%E4%B9%A6&offset=2#part"
        val payload = Base64.getUrlEncoder().withoutPadding().encodeToString(landed.toByteArray())
        assertEquals(expected, search.externalResult(landed))
        assertEquals(expected, search.externalResult("https://www.bing.com/ck/a?!&&u=a1$payload&ntb=1"))
        assertEquals("https://news.example.org/article", search.externalResult("https://cn.bing.com/ck/a?u=https%3A%2F%2Fnews.example.org%2Farticle"))
        assertNull(maps.externalResult("https://www.bing.com/ck/a?u=a1$payload"))
        assertNull(search.externalResult("https://www.bing.com/ck/a?u=a1$payload&u=a1$payload"))
        assertNull(search.externalResult("https://www.bing.com/ck/a?u=a1_x"))
        assertNull(search.externalResult("https://www.bing.com/ck/a?u=javascript%3Aalert(1)"))
    }

    @Test fun bingPayloadsAcceptBothOptionalPaddingVariants() {
        val lengths = mutableSetOf<Int>()
        for (suffix in listOf("a", "ab", "abc")) {
            val url = "https://b.io/" + suffix
            val padded = Base64.getUrlEncoder().encodeToString(url.toByteArray())
            lengths.add(padded.count { it == '=' })
            for (value in listOf(padded, padded.trimEnd('='))) {
                assertEquals(url, search.externalResult("https://www.bing.com/ck/a?u=a1$value"))
            }
        }
        assertEquals(setOf(0, 1, 2), lengths)
        for (bad in listOf("", "A", "AA=", "aa..", "%%%%")) {
            assertNull(search.externalResult("https://www.bing.com/ck/a?u=a1$bad"))
        }
    }

    @Test fun secretCarryingArticleLinksAreRejectedAtEveryEntryPoint() {
        val article = "https://news.site.org/report"
        assertTrue(allowsArticle("$article?sort=latest#part-2", article))
        for (key in listOf("access_token", "id_token", "authorization", "password", "session", "sessionId",
            "API-Key", "signature", "X-Amz-Credential", "X-Goog-Signature", "client_secret", "code",
            "%2561ccess_token")) {
            for (suffix in listOf("?x=1&$key=private", "#$key=private", "#/read?$key=private")) {
                val url = article + suffix
                assertNull(url, search.externalResult(url))
                assertFalse(url, allowsArticle(url, article))
                assertFalse(url, allowsArticle(article, url))
            }
        }
    }

    @Test fun externalTargetsAndArticlePinsMustBePublicHttps() {
        val pin = "https://news.example.org/article?page=2"
        assertTrue(allowsArticle("https://NEWS.example.org:443/sub/style.css", pin))
        assertFalse(allowsArticle("https://static.example.org/a.css", pin))
        assertFalse(allowsArticle("https://news.example.org/signin", pin))
        for (url in listOf("http://paper.example.org/a", "https://127.0.0.1/a", "https://[::1]/a",
            "https://2130706433/a", "https://router.local/a", "https://localhost/a", "https://my.home.arpa/a",
            "https://127-0-0-1.nip.io/", "https://xn--bad.example.org", "https://user@news.example.org/",
            "https://news.example.org:444/", "https://www.bing.com/aclick?url=x",
            "https://news.example.org/article?next=https%253A%252F%252Felsewhere.org", "https://news.example.org/" + "a".repeat(8300))) {
            assertNull(url, search.externalResult(url)); assertFalse(url, allowsArticle(url, url))
        }
    }
}
