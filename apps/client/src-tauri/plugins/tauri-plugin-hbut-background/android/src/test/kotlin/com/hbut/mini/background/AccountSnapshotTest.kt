package com.hbut.mini.background

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AccountSnapshotTest {
    @get:Rule val dir = TemporaryFolder()
    private val digest = "06ada57c26aa5cf429e9f2c0a99e3e4a42daecd45fc4c955d7c1399ab4227ae8"

    @Test
    fun `requires an exact account match from the same read`() {
        val file = dir.newFile()
        val sample = JSONObject().put("jwxt", "sample").put("chaoxing_jwxt", "course")
        file.writeText(sample.toString())
        assertNull(AccountSnapshot.read(file, "fixture-a"))
        file.writeText(sample.put("accountHash", digest).toString())
        assertFalse(AccountSnapshot.academic(file, "fixture-b").hasSession)
        assertNull(AccountSnapshot.read(file, "  "))
        val own = AccountSnapshot.academic(file, " fixture-a ")
        file.writeText("{}")
        assertEquals("sample", own.jwxtHeader)
        assertEquals("course", own.chaoxingJwxtHeader)
        assertFalse(AccountSnapshot.academic(file, "fixture-a").hasSession)
    }

    @Test
    fun `malformed non-string and multiline fields cannot be used as headers`() {
        val file = File(dir.root, "snapshot")
        assertNull(AccountSnapshot.read(file, "fixture-a"))
        file.writeText("{")
        assertNull(AccountSnapshot.read(file, "fixture-a"))
        val sample = JSONObject().put("accountHash", digest).put("jwxt", "bad\nvalue")
            .put("chaoxing_jwxt", 123).put("cookie", JSONObject.NULL)
        file.writeText(sample.toString())
        assertFalse(AccountSnapshot.academic(file, "fixture-a").hasSession)
        assertEquals("", AccountSnapshot.read(file, "fixture-a")?.header("cookie"))
    }
}
