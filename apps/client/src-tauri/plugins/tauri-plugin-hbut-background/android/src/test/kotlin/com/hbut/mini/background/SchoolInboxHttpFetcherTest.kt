// SchoolInboxHttpFetcher 单测：#615 Part B —— provider 可用性 / portal/chaoxing 解析 / 快照读取。

package com.hbut.mini.background

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

class SchoolInboxHttpFetcherTest {

    private lateinit var tempDir: File
    private lateinit var cookieFile: File
    private lateinit var noticeFile: File
    private lateinit var fetcher: SchoolInboxHttpFetcher

    @Before
    fun setUp() {
        tempDir = createTempDir(prefix = "school-fetcher-test")
        cookieFile = File(tempDir, "hbut_cookie_snapshot.json")
        noticeFile = File(tempDir, "hbut_notice_cookie_snapshot.json")
        fetcher = SchoolInboxHttpFetcher(cookieFile, noticeFile)
    }

    @After
    fun tearDown() {
        tempDir.deleteRecursively()
    }

    // ---- 快照读取 ----

    @Test
    fun `missing snapshot files return empty header`() {
        assertEquals("", fetcher.readSnapshotHeader(cookieFile, "jwxt", "fixture-a"))
        assertEquals("", fetcher.readSnapshotHeader(noticeFile, "cookie", "fixture-a"))
    }

    @Test
    fun `corrupt snapshot returns empty header`() {
        cookieFile.writeText("{broken")
        assertEquals("", fetcher.readSnapshotHeader(cookieFile, "jwxt", "fixture-a"))
    }

    @Test
    fun `snapshot header is read correctly`() {
        cookieFile.writeText("""{"accountHash":"06ada57c26aa5cf429e9f2c0a99e3e4a42daecd45fc4c955d7c1399ab4227ae8","jwxt":"JSESSIONID=abc","chaoxing_jwxt":"xxtenc=xyz"}""")
        assertEquals("JSESSIONID=abc", fetcher.readSnapshotHeader(cookieFile, "jwxt", "fixture-a"))
        assertEquals("xxtenc=xyz", fetcher.readSnapshotHeader(cookieFile, "chaoxing_jwxt", "fixture-a"))
    }

    // ---- portal 解析（与 Rust parse_portal_tzsjx_payload 最小字段对齐） ----

    @Test
    fun `portal parse extracts provider-prefixed ids`() {
        val body = """{"rows":[{"id":"101","title":"选课通知","releaseDate":"2026-08-01"},{"id":"102","title":"放假通知","releaseDate":"2026-08-02"}]}"""
        val result = fetcher.parsePortal(isLoginRedirect = false, body = body, contentType = "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        val response = result as SchoolInboxFetchResult.Response
        assertEquals("portal", response.provider)
        assertEquals(2, response.items.size)
        assertEquals("portal:tzsjx:101", response.items[0].id)
        assertEquals("选课通知", response.items[0].title)
    }

    @Test
    fun `portal empty rows returns empty response`() {
        val result = fetcher.parsePortal(false, """{"rows":[]}""", "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        assertTrue((result as SchoolInboxFetchResult.Response).items.isEmpty())
    }

    @Test
    fun `portal login redirect maps to auth expired`() {
        val result = fetcher.parsePortal(true, "<html><title>login</title></html>", "text/html")
        assertTrue(result is SchoolInboxFetchResult.Failure)
        assertEquals(SchoolInboxErrorKind.AUTH_EXPIRED, (result as SchoolInboxFetchResult.Failure).kind)
    }

    @Test
    fun `portal html without login maps to parse error`() {
        val result = fetcher.parsePortal(false, "<html><body>error</body></html>", "text/html")
        assertTrue(result is SchoolInboxFetchResult.Failure)
        assertEquals(SchoolInboxErrorKind.PARSE_ERROR, (result as SchoolInboxFetchResult.Failure).kind)
    }

    // ---- chaoxing 解析（与 Rust parse_chaoxing_notice_payload 最小字段对齐） ----

    @Test
    fun `chaoxing parse extracts ids and read flag from title prefix`() {
        val body = """{"result":"1","msg":"ok","data":{"notices":[{"id":"501","title":"教学安排","createTime":"2026-08-01"},{"id":"502","title":"【已读】历史通知","createTime":"2026-08-02"}]}}"""
        val result = fetcher.parseChaoxing(body, "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        val response = result as SchoolInboxFetchResult.Response
        assertEquals("chaoxing", response.provider)
        assertEquals(2, response.items.size)
        assertEquals("chaoxing:notice:501", response.items[0].id)
        assertEquals("教学安排", response.items[0].title)
        assertEquals(false, response.items[0].isRead)
        assertEquals("【已读】前缀 -> isRead=true 且标题去前缀", "历史通知", response.items[1].title)
        assertEquals(true, response.items[1].isRead)
    }

    @Test
    fun `chaoxing business error maps to parse error`() {
        val result = fetcher.parseChaoxing("""{"result":"0","msg":"需要登录"}""", "application/json")
        assertTrue(result is SchoolInboxFetchResult.Failure)
        assertEquals(SchoolInboxErrorKind.PARSE_ERROR, (result as SchoolInboxFetchResult.Failure).kind)
    }

    @Test
    fun `chaoxing empty body maps to parse error`() {
        val result = fetcher.parseChaoxing("", "application/json")
        assertTrue(result is SchoolInboxFetchResult.Failure)
        assertEquals(SchoolInboxErrorKind.PARSE_ERROR, (result as SchoolInboxFetchResult.Failure).kind)
    }

    @Test
    fun `portal parse supports results array and dqstatus read flag`() {
        val body = """{"total":2,"results":[{"id":"201","title":"20251期末考试排考通知","releaseDate":"2025-12-20","dqstatus":"1"},{"id":"202","title":"新排考通知","releaseDate":"2026-11-30","dqstatus":"0"}]}"""
        val result = fetcher.parsePortal(isLoginRedirect = false, body = body, contentType = "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        val response = result as SchoolInboxFetchResult.Response
        assertEquals(2, response.items.size)
        assertEquals("portal:tzsjx:201", response.items[0].id)
        assertEquals(true, response.items[0].isRead)
        assertEquals("portal:tzsjx:202", response.items[1].id)
        assertEquals(false, response.items[1].isRead)
    }

    @Test
    fun `chaoxing parse supports nested notices list and isread flag`() {
        val body = """{"result":1,"data":{"notices":{"list":[{"id":601,"title":"课程通知","sendTime":"2026-11-30 10:00:00","isread":0},{"id":602,"title":"历史通知","sendTime":"2026-09-01 08:00:00","isread":1}]}}}"""
        val result = fetcher.parseChaoxing(body, "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        val response = result as SchoolInboxFetchResult.Response
        assertEquals(2, response.items.size)
        assertEquals("chaoxing:notice:601", response.items[0].id)
        assertEquals(false, response.items[0].isRead)
        assertEquals("2026-11-30 10:00:00", response.items[0].createdAt)
        assertEquals("chaoxing:notice:602", response.items[1].id)
        assertEquals(true, response.items[1].isRead)
    }

    @Test
    fun `json null sendTime falls back to createTime without literal null`() {
        val body = """{"result":1,"data":{"notices":{"list":[{"id":701,"title":"空时间测试","sendTime":null,"createTime":"2026-11-30 12:00:00","isread":0}]}}}"""
        val result = fetcher.parseChaoxing(body, "application/json")
        assertTrue(result is SchoolInboxFetchResult.Response)
        val item = (result as SchoolInboxFetchResult.Response).items[0]
        assertEquals("2026-11-30 12:00:00", item.createdAt)
    }
}
