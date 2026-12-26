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

    @Test
    fun peerSyncBidirectionalE2EEAndAuth() {
        val topicA = EventTopic("t-a", "鼻炎鼻塞", "🌬️", createdAt = 1L, updatedAt = 1L, deviceId = "dev-a")
        val entryA = EventEntry("e-a", topicA.id, 1_760_000_000_000L, 1_760_000_000_000L, false, 3, listOf("A"), "来自A", "done", 1_760_000_000_000L, null, "dev-a", 1)
        val entryB = EventEntry("e-b", topicA.id, 1_760_000_060_000L, 1_760_000_060_000L, false, 4, listOf("B"), "来自B", "done", 1_760_000_060_000L, null, "dev-b", 1)

        val entriesA = mutableMapOf(entryA.id to entryA)
        val entriesB = mutableMapOf(entryB.id to entryB)

        fun envOf(dev: String, map: Map<String, EventEntry>) = SyncEnvelope(
            schemaVersion = 1,
            exportedAt = System.currentTimeMillis(),
            deviceId = dev,
            records = SyncEnvelopeRecords(topics = listOf(topicA), entries = map.values.toList()),
        )

        fun mergeInto(target: MutableMap<String, EventEntry>, incoming: SyncEnvelope): MergeResult {
            var count = 0
            for (e in incoming.records.entries) {
                val cur = target[e.id]
                if (cur == null || e.updatedAt > cur.updatedAt) {
                    target[e.id] = e
                    count += 1
                }
            }
            return MergeResult(entriesMerged = count)
        }

        val server = PeerSyncServer(
            preferredPort = 0,
            pairCode = "482910",
            passphrase = "android-peer-pass",
            exportEnvelope = { envOf("dev-a", entriesA) },
            mergeEnvelope = { mergeInto(entriesA, it) },
        )
        try {
            val url = "http://127.0.0.1:${server.port}"
            var wrongCodeFailed = false
            try {
                PeerSyncClient.ping(url, "000000")
            } catch (_: Exception) {
                wrongCodeFailed = true
            }
            assertTrue(wrongCodeFailed)

            PeerSyncClient.ping(url, "482910")

            val merged = PeerSyncClient.syncWithPeer(
                baseUrl = url,
                pairCode = "482910",
                passphrase = "android-peer-pass",
                exportEnvelope = { envOf("dev-b", entriesB) },
                mergeEnvelope = { mergeInto(entriesB, it) },
            )
            assertEquals(1, merged.entriesMerged)
            assertEquals(2, entriesA.size)
            assertEquals(2, entriesB.size)
        } finally {
            server.stop()
        }
    }

    @Test
    fun peerQrUriAndUdpDiscovery() {
        val uri = PeerSyncDefaults.buildPeerQrUri("http://192.168.1.9:17820", "482910")
        assertTrue(uri.startsWith("ji-sync://peer?"))
        val parsed = PeerSyncDefaults.parsePeerQrUri(uri)
        assertNotNull(parsed)
        assertEquals("http://192.168.1.9:17820", parsed?.first)
        assertEquals("482910", parsed?.second)
        assertNull(PeerSyncDefaults.parsePeerQrUri("https://example.com"))

        val beaconPort = 27823
        val latch = java.util.concurrent.CountDownLatch(1)
        var found: List<DiscoveredPeer> = emptyList()
        val scanner = PeerDiscoveryScanner(discoveryPort = beaconPort) { peers ->
            if (peers.isNotEmpty()) {
                found = peers
                latch.countDown()
            }
        }
        val emptyEnv = SyncEnvelope(
            schemaVersion = 1,
            exportedAt = System.currentTimeMillis(),
            deviceId = "dev-beacon",
            records = SyncEnvelopeRecords(),
        )
        val server = PeerSyncServer(
            preferredPort = 0,
            pairCode = "654321",
            passphrase = "secret",
            beaconPort = beaconPort,
            exportEnvelope = { emptyEnv },
            mergeEnvelope = { MergeResult() },
        )
        try {
            assertTrue(latch.await(4, java.util.concurrent.TimeUnit.SECONDS))
            assertTrue(found.any { it.url == server.lanUrl && it.encrypted })
            val qrParsed = PeerSyncDefaults.parsePeerQrUri(server.qrUri)
            assertEquals(server.lanUrl, qrParsed?.first)
            assertEquals("654321", qrParsed?.second)
        } finally {
            server.stop()
            scanner.stop()
        }
    }

    @Test
    fun largeDatasetAnalyticsCsvCryptoAndPeerSync() {
        // 1. Verify 6,000 monotonic UUIDv7 IDs under same-millisecond bursts
        val burstIds = (0 until 6000).map { idx -> UUIDv7.generate(1_704_067_200_000L + (idx / 25)) }
        assertEquals(6000, burstIds.toSet().size)
        for (i in 1 until burstIds.size) {
            assertTrue("UUIDv7 must be strictly monotonic at index $i", burstIds[i - 1] < burstIds[i])
        }

        val topics = listOf(
            EventTopic("t-rhinitis", "鼻炎鼻塞", "🌬️", severityScale = 5, quickTags = listOf("晨起喷嚏", "干燥"), createdAt = 1L, updatedAt = 1L, deviceId = "dev-a"),
            EventTopic("t-migraine", "偏头痛", "☁️", severityScale = 5, quickTags = listOf("熬夜"), createdAt = 2L, updatedAt = 2L, deviceId = "dev-a"),
            EventTopic("t-coffee", "午后咖啡", "☕", severityScale = 1, quickTags = listOf("冰美式"), createdAt = 3L, updatedAt = 3L, deviceId = "dev-a"),
        )

        val startMs = DateKeyUtils.parseLocalDateKey("2023-01-01", hour = 0)
        val dayMs = 86_400_000L

        // 2. Build 1,095 days (3 years) of weather baselines
        val baselines = (0 until 1095).map { d ->
            val ts = startMs + d * dayMs
            val isDry = d % 5 == 0
            DailyWeatherBaseline(
                id = "b-$d",
                cityKey = "nanjing",
                dateKey = DateKeyUtils.formatLocalDateKey(ts),
                tempMinC = if (isDry) 2.0 else 13.0,
                tempMaxC = if (isDry) 15.0 else 21.0,
                tempDeltaC = if (isDry) 13.0 else 8.0,
                humidityMeanPct = if (isDry) 24.0 else 58.0,
                pm25Mean = if (d % 9 == 0) 86.0 else 30.0,
                updatedAt = ts,
                deviceId = "dev-a",
            )
        }

        // 3. Build 6,000 entries + 6,000 context snapshots across 3 years
        val entriesWithCtx = ArrayList<EntryWithContext>(6000)
        val rawEntries = ArrayList<EventEntry>(6000)
        val rawContexts = ArrayList<ContextSnapshot>(6000)

        for (i in 0 until 6000) {
            val topic: EventTopic
            val dayOffset: Int
            val hourOffsetMs: Long
            when {
                i < 3000 -> {
                    topic = topics[0]
                    dayOffset = if (i % 5 < 4) ((i * 5) % 1090) - (((i * 5) % 1090) % 5) else (i % 1090)
                    hourOffsetMs = 8 * 3_600_000L
                }
                i < 4500 -> {
                    topic = topics[2]
                    dayOffset = ((i - 3000) * 3) % 1086
                    hourOffsetMs = 14 * 3_600_000L
                }
                else -> {
                    topic = topics[1]
                    val k = i - 4500
                    dayOffset = if (k % 5 < 4) (((k * 3) % 1086) + 1) else ((k * 3 + 2) % 1086)
                    hourOffsetMs = 21 * 3_600_000L
                }
            }
            val occurredAt = startMs + dayOffset * dayMs + hourOffsetMs + (i % 60) * 60_000L
            val eid = burstIds[i]
            val isDry = dayOffset % 5 == 0
            val entry = EventEntry(
                id = eid,
                topicId = topic.id,
                occurredAt = occurredAt,
                recordedAt = occurredAt + 60_000L,
                isBackfill = i % 10 == 0,
                severity = if (topic.severityScale <= 1) 1 else (i % topic.severityScale) + 1,
                tags = topic.quickTags,
                note = if (i % 6 == 0) "大数据集样本#$i：睡眠偏少,含\"引号\"测试" else "",
                enrichmentStatus = "done",
                updatedAt = occurredAt + 1000L,
                deviceId = "dev-a",
            )
            val ctx = ContextSnapshot(
                id = "ctx-$i",
                entryId = eid,
                providerKey = "open_meteo_weather",
                sourceMode = "live",
                capturedAt = occurredAt + 500L,
                latitude = 32.06,
                longitude = 118.79,
                locationLabel = "南京",
                temperatureC = if (isDry) 3.0 else 18.0,
                humidityPct = if (isDry) 25.0 else 58.0,
                pressureHpa = 1015.0,
                tempDelta24hC = if (isDry) 12.0 else 6.0,
                aqi = if (isDry) 84 else 40,
                pm25 = if (isDry) 79.0 else 28.0,
                weatherCode = "0",
                rawPayloadJson = """{"weatherText":"晴","sleepHours":6.5,"steps":7200}""",
                updatedAt = occurredAt + 1000L,
                deviceId = "dev-a",
            )
            rawEntries.add(entry)
            rawContexts.add(ctx)
            entriesWithCtx.add(EntryWithContext(entry, topic, listOf(ctx)))
        }

        // 4. Verify analytics, heatmaps, risk lift, cross-topic lag, digest budget, and CSV
        val rhinitisEntries = entriesWithCtx.filter { it.entry.topicId == topics[0].id }
        val year2024 = JiAnalytics.buildYearSummary(rhinitisEntries, 2024)
        assertEquals(366, year2024.heatmapDays.size)

        val quarterSum = JiAnalytics.buildQuarterSummary(rhinitisEntries, 2024, 1)
        assertEquals(3, quarterSum.months.size)

        val corr = JiAnalytics.analyzeLocalCorrelations(rhinitisEntries, baselines)
        val dryLift = corr.riskLifts.first { it.key == "humidity_lt_35" }
        assertTrue((dryLift.relativeRisk ?: 0.0) > 2.0)

        val cross = JiAnalytics.analyzeCrossTopicLinks(topics[1].id, topics, entriesWithCtx)
        val coffeeLag = cross.first { it.sourceTopicId == topics[2].id }
        assertEquals(1, coffeeLag.lagDays)
        assertTrue(coffeeLag.highlight)

        val digestJson = JiAnalytics.buildDigestJson(
            topicName = topics[0].name,
            periodType = "year",
            periodKey = "2024",
            entries = rhinitisEntries,
            baselines = baselines,
            crossLinks = cross,
        )
        assertTrue("Digest should stay compact (<6500 chars), got ${digestJson.length}", digestJson.length < 6500)
        assertFalse(digestJson.contains("118.79"))

        val csv = JiAnalytics.exportEntriesToCsv(entriesWithCtx)
        assertEquals(6001, csv.trimEnd().split("\n").size)
        assertTrue(csv.contains("\"\"引号\"\""))

        // 5. Verify multi-MB E2EE PeerSyncServer + PeerSyncClient transfer of 6,000 entries + 6,000 contexts
        val serverEnv = SyncEnvelope(
            schemaVersion = 1,
            exportedAt = System.currentTimeMillis(),
            deviceId = "dev-a",
            records = SyncEnvelopeRecords(topics = topics, entries = rawEntries, contexts = rawContexts),
        )
        var clientReceivedEntries = 0
        var clientReceivedContexts = 0
        val server = PeerSyncServer(
            preferredPort = 0,
            pairCode = "739182",
            passphrase = "android-large-e2ee-pass",
            beaconPort = null,
            exportEnvelope = { serverEnv },
            mergeEnvelope = { MergeResult() },
        )
        try {
            val res = PeerSyncClient.syncWithPeer(
                baseUrl = "http://127.0.0.1:${server.port}",
                pairCode = "739182",
                passphrase = "android-large-e2ee-pass",
                exportEnvelope = {
                    SyncEnvelope(1, System.currentTimeMillis(), "dev-b", SyncEnvelopeRecords())
                },
                mergeEnvelope = { incoming ->
                    clientReceivedEntries = incoming.records.entries.size
                    clientReceivedContexts = incoming.records.contexts.size
                    MergeResult(
                        topicsMerged = incoming.records.topics.size,
                        entriesMerged = incoming.records.entries.size,
                        contextsMerged = incoming.records.contexts.size,
                    )
                },
            )
            assertEquals(6000, res.entriesMerged)
            assertEquals(6000, res.contextsMerged)
            assertEquals(6000, clientReceivedEntries)
            assertEquals(6000, clientReceivedContexts)
        } finally {
            server.stop()
        }
    }
}
