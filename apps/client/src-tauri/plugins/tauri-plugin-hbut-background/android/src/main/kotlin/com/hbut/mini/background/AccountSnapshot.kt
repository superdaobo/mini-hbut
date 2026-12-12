package com.hbut.mini.background

import java.io.File
import java.security.MessageDigest
import java.util.Locale
import org.json.JSONObject

/** 只给匹配的账号提供同一次读取的内容。旧快照归属未知，等待前台登录后刷新。 */
internal class AccountSnapshot private constructor(private val data: JSONObject) {
    fun header(name: String): String {
        val value = data.opt(name) as? String ?: return ""
        if ('\r' in value || '\n' in value) return ""
        return value.trim()
    }

    companion object {
        fun read(file: File, scope: String): AccountSnapshot? {
            if (scope.isBlank() || !file.isFile) return null
            return try {
                val data = JSONObject(file.readText())
                val expected = MessageDigest.getInstance("SHA-256")
                    .digest(scope.trim().toByteArray(Charsets.UTF_8))
                    .joinToString("") { "%02x".format(Locale.ROOT, it) }
                if (data.opt("accountHash") == expected) AccountSnapshot(data) else null
            } catch (_: Exception) {
                null
            }
        }

        fun academic(file: File, scope: String): CookieSnapshot {
            val data = read(file, scope)
            return CookieSnapshot(data?.header("jwxt").orEmpty(), data?.header("chaoxing_jwxt").orEmpty())
        }
    }
}
