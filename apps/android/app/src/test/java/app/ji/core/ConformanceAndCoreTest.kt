package app.ji.core

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class ConformanceAndCoreTest {
    private fun specVectorFile(name: String): File {
        // Gradle runs tests with working dir apps/android/app
        val candidates = listOf(
            File("../../../spec/conformance-vectors/$name"),
            File("../../spec/conformance-vectors/$name"),
            File("spec/conformance-vectors/$name"),
        )
        return candidates.firstOrNull { it.exists() }
            ?: error("Could not locate spec/conformance-vectors/$name from ${File(".").absolutePath}")
    }

    @Test
    fun goldenVectorCryptoE2EE() {
        val root = JSONObject(specVectorFile("crypto-e2ee-v1.json").readText())
        val passphrase = root.getString("passphrase")
        val wrongPassphrase = root.getString("wrongPassphrase")
        val pkg = JsonCodec.decodeEncryptedPackage(root.getJSONObject("encryptedPackage").toString())
        val expected = JsonCodec.decodeEnvelope(root.getJSONObject("expectedEnvelope").toString())

        // 1. Decrypt golden WebCrypto ciphertext
        val decrypted = CryptoEnvelope.decrypt(pkg, passphrase)
        assertEquals(expected, decrypted)

        // 2. Wrong passphrase must fail
        var failed = false
        try {
            CryptoEnvelope.decrypt(pkg, wrongPassphrase)
        } catch (_: Exception) {
            failed = true
        }
        assertTrue("Expected decryption with wrong passphrase to fail", failed)

        // 3. Round-trip with JVM/Android javax.crypto
        val reEncrypted = CryptoEnvelope.encrypt(expected, passphrase)
        assertEquals("ji-e2ee-v1", reEncrypted.format)
        assertEquals(expected, CryptoEnvelope.decrypt(reEncrypted, passphrase))
    }

    @Test
    fun goldenVectorSyncLwwMerge() {
        val root = JSONObject(specVectorFile("sync-lww-merge.json").readText())
        val cases = root.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val local = c.getJSONObject("local")
            val incoming = c.getJSONObject("incoming")
            val actual = SyncMerge.shouldIncomingWin(
                localUpdatedAt = local.getLong("updatedAt"),
                localDeviceId = local.getString("deviceId"),
                incomingUpdatedAt = incoming.getLong("updatedAt"),
                incomingDeviceId = incoming.getString("deviceId"),
            )
            assertEquals("Case ${c.getString("name")} failed", c.getBoolean("expectedIncomingWins"), actual)
        }
    }

    @Test
    fun goldenVectorAnalyticsLift() {
        val root = JSONObject(specVectorFile("analytics-lift.json").readText())
        val bArr = root.getJSONArray("baselines")
        val baselines = (0 until bArr.length()).map { i ->
            val o = bArr.getJSONObject(i)
            DailyWeatherBaseline(
                id = "b-$i",
                cityKey = "beijing",
                dateKey = o.getString("dateKey"),
                tempMinC = o.optDouble("tempMinC"),
                tempMaxC = o.optDouble("tempMaxC"),
                tempDeltaC = o.optDouble("tempDeltaC"),
                humidityMeanPct = o.optDouble("humidityMeanPct"),
                pm25Mean = o.optDouble("pm25Mean"),
                updatedAt = 1000L,
                deviceId = "dev-test",
            )
        }
        val evArr = root.getJSONArray("eventDateKeys")
        val entries = (0 until evArr.length()).map { i ->
            val ms = DateKeyUtils.parseLocalDateKey(evArr.getString(i), hour = 9)
            EntryWithContext(
                entry = EventEntry(
                    id = "e-$i",
                    topicId = "t-1",
                    occurredAt = ms,
                    recordedAt = ms,
                    isBackfill = false,
                    severity = 3,
                    tags = emptyList(),
                    note = "",
                    updatedAt = 1000L,
                    deviceId = "dev-test",
                ),
                topic = null,
                contexts = emptyList(),
            )
        }

        val report = JiAnalytics.analyzeLocalCorrelations(entries, baselines)
        val actual = report.riskLifts.first { it.key == "humidity_lt_35" }
        val expected = root.getJSONObject("expected").getJSONObject("humidity_lt_35")

        assertEquals(expected.getInt("exposedDays"), actual.exposedDays)
        assertEquals(expected.getInt("exposedEventDays"), actual.exposedEventDays)
        assertEquals(expected.getDouble("exposedRate"), actual.exposedRate, 0.001)
        assertEquals(expected.getInt("controlDays"), actual.controlDays)
        assertEquals(expected.getInt("controlEventDays"), actual.controlEventDays)
        assertEquals(expected.getDouble("controlRate"), actual.controlRate, 0.001)
        assertEquals(expected.getDouble("relativeRisk"), actual.relativeRisk ?: 0.0, 0.001)
        assertEquals(expected.getBoolean("highlight"), actual.highlight)
    }

    @Test
    fun uuidV7AndCrossTopicLag1() {
        val id1 = UUIDv7.generate(1_798_000_000_000L)
        val id2 = UUIDv7.generate(1_798_000_001_000L)
        assertEquals(36, id1.length)
        assertEquals('7', id1[14])
        assertTrue(id1 < id2)

        val coffee = EventTopic("t-c", "午后咖啡", "☕", createdAt = 1L, updatedAt = 1L, deviceId = "d")
        val migraine = EventTopic("t-m", "偏头痛", "☁️", createdAt = 2L, updatedAt = 2L, deviceId = "d")
        val entries = mutableListOf<EntryWithContext>()
        for (day in listOf(1, 4, 8, 12)) {
            val ms = DateKeyUtils.parseLocalDateKey("2026-10-${day.toString().padStart(2, '0')}", 14)
            entries.add(EntryWithContext(EventEntry("c-$day", coffee.id, ms, ms, false, 1, emptyList(), "", updatedAt = ms, deviceId = "d"), coffee, emptyList()))
        }
        for (day in listOf(2, 5, 9, 20)) {
            val ms = DateKeyUtils.parseLocalDateKey("2026-10-${day.toString().padStart(2, '0')}", 9)
            entries.add(EntryWithContext(EventEntry("m-$day", migraine.id, ms, ms, false, 4, emptyList(), "", updatedAt = ms, deviceId = "d"), migraine, emptyList()))
        }
        val links = JiAnalytics.analyzeCrossTopicLinks(migraine.id, listOf(coffee, migraine), entries)
        val link = links.first { it.sourceTopicId == coffee.id }
        assertEquals(1, link.lagDays)
        assertEquals(3, link.coOccurrenceDays)
        assertTrue(link.highlight)

        val csv = JiAnalytics.exportEntriesToCsv(entries)
        assertTrue(csv.contains("午后咖啡"))
        assertTrue(csv.contains("偏头痛"))
    }
}
