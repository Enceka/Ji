use ji_core::{
    AiClientConfig, DailyWeatherBaseline, EncryptedSyncPackage, EnrichmentStatus, EntryWithContext,
    EventEntry, EventTopic, ReportPeriodType, SqliteStore, SyncEnvelope,
    build_analysis_digest_json, compute_risk_lifts_from_date_keys, decrypt_envelope,
    encrypt_envelope, generate_uuidv7, should_incoming_win,
};
use serde::Deserialize;
use std::collections::HashSet;
use std::path::PathBuf;

fn vectors_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../spec/conformance-vectors")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CryptoVector {
    passphrase: String,
    wrong_passphrase: String,
    encrypted_package: EncryptedSyncPackage,
    expected_envelope: SyncEnvelope,
}

#[test]
fn test_golden_vector_crypto_e2ee_v1() {
    let raw = std::fs::read_to_string(vectors_dir().join("crypto-e2ee-v1.json")).unwrap();
    let vec: CryptoVector = serde_json::from_str(&raw).unwrap();

    // 1. Decrypt official cross-platform golden package
    let decrypted = decrypt_envelope(&vec.encrypted_package, &vec.passphrase).unwrap();
    assert_eq!(decrypted, vec.expected_envelope);

    // 2. Wrong passphrase must fail
    assert!(decrypt_envelope(&vec.encrypted_package, &vec.wrong_passphrase).is_err());

    // 3. Round-trip encrypt -> decrypt preserves envelope byte-for-byte
    let reencrypted = encrypt_envelope(&vec.expected_envelope, &vec.passphrase, None, None, None).unwrap();
    let roundtrip = decrypt_envelope(&reencrypted, &vec.passphrase).unwrap();
    assert_eq!(roundtrip, vec.expected_envelope);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LwwRecord {
    updated_at: i64,
    device_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LwwCase {
    name: String,
    local: LwwRecord,
    incoming: LwwRecord,
    expected_incoming_wins: bool,
}

#[derive(Deserialize)]
struct LwwVector {
    cases: Vec<LwwCase>,
}

#[test]
fn test_golden_vector_sync_lww_merge() {
    let raw = std::fs::read_to_string(vectors_dir().join("sync-lww-merge.json")).unwrap();
    let vec: LwwVector = serde_json::from_str(&raw).unwrap();

    for c in vec.cases {
        let actual = should_incoming_win(
            c.local.updated_at,
            &c.local.device_id,
            c.incoming.updated_at,
            &c.incoming.device_id,
        );
        assert_eq!(actual, c.expected_incoming_wins, "case {} failed", c.name);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BaselineRow {
    date_key: String,
    temp_min_c: Option<f64>,
    temp_max_c: Option<f64>,
    temp_delta_c: Option<f64>,
    humidity_mean_pct: Option<f64>,
    pm25_mean: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExpectedLift {
    exposed_days: usize,
    exposed_event_days: usize,
    exposed_rate: f64,
    control_days: usize,
    control_event_days: usize,
    control_rate: f64,
    relative_risk: f64,
    highlight: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalyticsVector {
    baselines: Vec<BaselineRow>,
    event_date_keys: Vec<String>,
    expected: std::collections::HashMap<String, ExpectedLift>,
}

#[test]
fn test_golden_vector_analytics_lift() {
    let raw = std::fs::read_to_string(vectors_dir().join("analytics-lift.json")).unwrap();
    let vec: AnalyticsVector = serde_json::from_str(&raw).unwrap();

    let baselines: Vec<DailyWeatherBaseline> = vec
        .baselines
        .into_iter()
        .enumerate()
        .map(|(i, b)| DailyWeatherBaseline {
            id: format!("b-{i}"),
            city_key: "beijing".into(),
            date_key: b.date_key,
            temp_min_c: b.temp_min_c,
            temp_max_c: b.temp_max_c,
            temp_delta_c: b.temp_delta_c,
            humidity_mean_pct: b.humidity_mean_pct,
            pm25_mean: b.pm25_mean,
            updated_at: 1000,
            deleted_at: None,
            device_id: "dev-1".into(),
            sync_version: 1,
        })
        .collect();

    let event_dates: HashSet<String> = vec.event_date_keys.into_iter().collect();
    let lifts = compute_risk_lifts_from_date_keys(&event_dates, &baselines);

    let expected = &vec.expected["humidity_lt_35"];
    let actual = lifts
        .iter()
        .find(|l| l.key == "humidity_lt_35")
        .expect("humidity_lt_35 missing");
    assert_eq!(actual.exposed_days, expected.exposed_days);
    assert_eq!(actual.exposed_event_days, expected.exposed_event_days);
    assert_eq!(actual.exposed_rate, expected.exposed_rate);
    assert_eq!(actual.control_days, expected.control_days);
    assert_eq!(actual.control_event_days, expected.control_event_days);
    assert_eq!(actual.control_rate, expected.control_rate);
    assert_eq!(actual.relative_risk, Some(expected.relative_risk));
    assert_eq!(actual.highlight, expected.highlight);
}

#[test]
fn test_sqlite_store_uuidv7_soft_delete_and_digest() {
    let id1 = generate_uuidv7(Some(1_798_000_000_000));
    let id2 = generate_uuidv7(Some(1_798_000_001_000));
    assert_eq!(id1.len(), 36);
    assert_eq!(&id1[14..15], "7");
    assert!(id2 > id1);

    let store = SqliteStore::open_in_memory().unwrap();
    let topic = store.ensure_default_topic().unwrap();
    assert_eq!(topic.name, "鼻炎鼻塞");

    let dev = store.get_device_id().unwrap();
    let mut entries = Vec::new();
    for i in 0..24 {
        let ts = 1_790_000_000_000 + i * 86_400_000;
        let entry = EventEntry {
            id: generate_uuidv7(Some(ts)),
            topic_id: topic.id.clone(),
            occurred_at: ts,
            recorded_at: ts,
            is_backfill: false,
            severity: ((i % 5) + 1) as i32,
            tags: vec!["晨起喷嚏".into()],
            note: format!("第 {} 天睡前开窗记录备注", i + 1),
            enrichment_status: EnrichmentStatus::Done,
            updated_at: ts,
            deleted_at: None,
            device_id: dev.clone(),
            sync_version: 1,
        };
        store.upsert_entry(&entry).unwrap();
        entries.push(EntryWithContext {
            entry,
            topic: Some(topic.clone()),
            contexts: vec![],
        });
    }

    let digest = build_analysis_digest_json(
        &topic.name,
        ReportPeriodType::Year,
        "2026",
        &entries,
        &[],
        &[],
        true,
        true,
    );
    assert!(digest.len() < 3000, "digest too large: {}", digest.len());
    assert!(digest.contains("第 1 天"), "should include earliest stratified note");
    assert!(digest.contains("第 24 天"), "should include latest stratified note");

    // Verify soft delete tombstone hides topic & entries from normal list
    store.soft_delete_topic(&topic.id, Some(1_799_000_000_000)).unwrap();
    assert!(store.list_topics(true).unwrap().is_empty());
    assert!(store.list_entries_with_context(None).unwrap().is_empty());

    // Custom AI system prompt & preference resolution
    let cfg = AiClientConfig {
        system_prompt: "自定义提示词正文".into(),
        custom_preference: "控制在 150 字以内".into(),
        ..Default::default()
    };
    let resolved = cfg.resolved_system_prompt();
    assert!(resolved.contains("自定义提示词正文"));
    assert!(resolved.contains("控制在 150 字以内"));
}

#[test]
fn test_cross_device_lww_merge_roundtrip() {
    let store_a = SqliteStore::open_in_memory().unwrap();
    let store_b = SqliteStore::open_in_memory().unwrap();

    let topic = EventTopic {
        id: "019b4a00-0000-7000-8000-000000000999".into(),
        name: "噩梦".into(),
        icon: "🌙".into(),
        color_token: "accent".into(),
        severity_scale: 1,
        quick_tags: vec!["仰卧".into(), "右侧卧".into()],
        enabled_providers: vec!["open_meteo_weather".into()],
        is_archived: false,
        created_at: 1000,
        updated_at: 2000,
        deleted_at: None,
        device_id: "dev-a".into(),
        sync_version: 1,
    };
    store_a.upsert_topic(&topic).unwrap();
    let env_a = store_a.export_sync_envelope(Some(2000)).unwrap();

    let merged = store_b.merge_sync_envelope(&env_a).unwrap();
    assert_eq!(merged.topics_merged, 1);
    let list_b = store_b.list_topics(true).unwrap();
    assert_eq!(list_b.len(), 1);
    assert_eq!(list_b[0].name, "噩梦");
    assert_eq!(list_b[0].severity_scale, 1);
}

#[test]
fn test_peer_sync_bidirectional_and_e2ee_and_auth() {
    use ji_core::{EnrichmentStatus, EventEntry, PeerSyncClient, PeerSyncServerHandle, generate_uuidv7};
    use std::time::{SystemTime, UNIX_EPOCH};

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let tmp_dir = std::env::temp_dir().join(format!("ji-peer-test-{nonce}"));
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let db_a = tmp_dir.join("a.sqlite3");
    let db_b = tmp_dir.join("b.sqlite3");

    let store_a = SqliteStore::open(&db_a).unwrap();
    let store_b = SqliteStore::open(&db_b).unwrap();
    store_a.ensure_default_topic().unwrap();
    store_b.ensure_default_topic().unwrap();

    let topic_a = store_a.list_topics(false).unwrap()[0].clone();
    store_a
        .upsert_entry(&EventEntry {
            id: generate_uuidv7(Some(1_760_000_000_000)),
            topic_id: topic_a.id.clone(),
            occurred_at: 1_760_000_000_000,
            recorded_at: 1_760_000_000_000,
            is_backfill: false,
            severity: 3,
            tags: vec!["来自A".into()],
            note: "A端记录".into(),
            enrichment_status: EnrichmentStatus::Done,
            updated_at: 1_760_000_000_000,
            deleted_at: None,
            device_id: "dev-a".into(),
            sync_version: 1,
        })
        .unwrap();

    let topic_b = store_b.list_topics(false).unwrap()[0].clone();
    store_b
        .upsert_entry(&EventEntry {
            id: generate_uuidv7(Some(1_760_000_060_000)),
            topic_id: topic_b.id.clone(),
            occurred_at: 1_760_000_060_000,
            recorded_at: 1_760_000_060_000,
            is_backfill: false,
            severity: 4,
            tags: vec!["来自B".into()],
            note: "B端记录".into(),
            enrichment_status: EnrichmentStatus::Done,
            updated_at: 1_760_000_060_000,
            deleted_at: None,
            device_id: "dev-b".into(),
            sync_version: 1,
        })
        .unwrap();

    let server = PeerSyncServerHandle::start(
        db_a.clone(),
        0,
        "482910".into(),
        "secret-pass".into(),
        None,
    )
    .unwrap();
    let url = format!("http://127.0.0.1:{}", server.port);

    assert!(PeerSyncClient::ping(&url, "000000").is_err());
    assert!(PeerSyncClient::ping(&url, "482910").is_ok());
    assert!(PeerSyncClient::sync_with_peer(&store_b, &url, "482910", "wrong-pass").is_err());

    let merged_on_b = PeerSyncClient::sync_with_peer(&store_b, &url, "482910", "secret-pass").unwrap();
    assert_eq!(merged_on_b.entries_merged, 1);

    let a_entries = store_a.list_entries_with_context(None).unwrap();
    let b_entries = store_b.list_entries_with_context(None).unwrap();
    assert_eq!(a_entries.len(), 2);
    assert_eq!(b_entries.len(), 2);

    server.stop();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}

#[test]
fn test_peer_qr_uri_and_udp_discovery() {
    use ji_core::{
        PeerDiscoveryScanner, PeerSyncServerHandle, build_peer_qr_uri, parse_peer_qr_uri,
    };
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    let uri = build_peer_qr_uri("http://192.168.1.8:17820", "482910");
    let (parsed_url, parsed_code) = parse_peer_qr_uri(&uri).expect("valid QR URI");
    assert_eq!(parsed_url, "http://192.168.1.8:17820");
    assert_eq!(parsed_code, "482910");
    assert!(parse_peer_qr_uri("https://example.com").is_none());

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let tmp_dir = std::env::temp_dir().join(format!("ji-disc-test-{nonce}"));
    std::fs::create_dir_all(&tmp_dir).unwrap();
    let db = tmp_dir.join("d.sqlite3");
    let _store = SqliteStore::open(&db).unwrap();

    let test_port: u16 = 27821;
    let scanner = PeerDiscoveryScanner::start(test_port).expect("scanner binds");
    let server = PeerSyncServerHandle::start_with_beacon(
        db,
        0,
        "123456".into(),
        String::new(),
        Some(test_port),
        None,
    )
    .unwrap();

    let mut found = Vec::new();
    for _ in 0..15 {
        std::thread::sleep(Duration::from_millis(120));
        found = scanner.snapshot(None);
        if !found.is_empty() {
            break;
        }
    }
    assert!(
        found.iter().any(|p| p.url == server.lan_url),
        "expected scanner to discover {}, got {:?}",
        server.lan_url,
        found
    );

    server.stop();
    scanner.stop();
    let _ = std::fs::remove_dir_all(&tmp_dir);
}
