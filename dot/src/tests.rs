use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as URL64};
use mailparse::MailHeaderMap;
const OWNER: &str = "owner@example.com";
const DOT: &str = "helper@dotmail.com";

fn sent() -> Value {
    json!({"id":"a1","threadId":"abc","labelIds":["SENT"],"payload":{"headers":[
        {"name":"From","value":OWNER},{"name":"To","value":DOT},{"name":"Message-ID","value":"<a@example.com>"}]}})
}
fn reply() -> Value {
    json!({"id":"b2","threadId":"abc","labelIds":["INBOX"],"payload":{
        "mimeType":"multipart/mixed","headers":[
            {"name":"From","value":"Helper <helper@dotmail.com>"},{"name":"To","value":OWNER},
            {"name":"Message-ID","value":"<b@dotmail.com>"},{"name":"Subject","value":"Re: Herdr Dot test"}],
        "parts":[{"filename":"body.txt","mimeType":"text/plain","body":{"data":URL64.encode("irrelevant")}},
        {"mimeType":"multipart/alternative","parts":[{"mimeType":"text/plain","body":{"data":URL64.encode("OK ✔")}},
        {"mimeType":"text/html","body":{"data":URL64.encode("<p>not rendered</p>")}}]}]}})
}
fn init() -> State {
    State {
        tag: "test".into(),
        ..Default::default()
    }
}
#[test]
fn addresses_and_injection() {
    assert!(dot_address(DOT));
    assert!(dot_address("test@work-123.dotmail.com"));
    for s in [
        "a@dotmail.com.fake",
        "a@fakedotmail.com",
        "a@b@dotmail.com",
        "a@dotmail.com\r\nBcc:x@dotmail.com",
        ",@dotmail.com",
        "a@.dotmail.com",
    ] {
        assert!(mail::outgoing(&init(), OWNER, s, "hello", None).is_err())
    }
    assert!(mail::outgoing(&init(), OWNER, DOT, " ", None).is_err());
    assert!(mail::outgoing(&init(), OWNER, DOT, "test", Some(&vec![0; 1024 * 1024 + 1])).is_err());
}
#[test]
fn mime_and_attachment_roundtrip() {
    let raw = mail::outgoing(
        &init(),
        OWNER,
        DOT,
        "Check ✔\r\nBcc: other@example.com",
        Some(b"attachment-102"),
    )
    .unwrap();
    let bytes = URL64.decode(raw["raw"].as_str().unwrap()).unwrap();
    let msg = mailparse::parse_mail(&bytes).unwrap();
    assert_eq!(msg.headers.get_first_value("To").unwrap(), DOT);
    assert!(msg.headers.get_first_value("Bcc").is_none());
    assert_eq!(
        msg.subparts[0].get_body().unwrap(),
        "Check ✔\r\nBcc: other@example.com"
    );
    assert_eq!(msg.subparts[1].get_body_raw().unwrap(), b"attachment-102");
}
#[test]
fn journal_prevents_second_send_after_timeout() {
    let d = tempfile::tempdir().unwrap();
    let path = d.path().join("state");
    let mut s = init();
    assert!(s.submit(&path, "test".into(), || bail!("timeout")).is_err());
    let mut fresh = State::read(&path).unwrap();
    assert_eq!(fresh.status(), "uncertain");
    assert!(
        fresh
            .submit(&path, "test".into(), || panic!("sent twice"))
            .is_err()
    );
}
#[test]
fn thread_roundtrip_survives_restart() {
    let d = tempfile::tempdir().unwrap();
    let path = d.path().join("state");
    let mut s = init();
    assert_eq!(s.status(), "ready");
    s.submit(&path, "hello".into(), || Ok(sent())).unwrap();
    let mut fresh = State::read(&path).unwrap();
    assert_eq!(fresh.status(), "waiting");
    assert!(
        fresh
            .submit(&path, "oops".into(), || panic!("sent twice"))
            .is_err()
    );
    let v = json!({"id":"abc","messages":[sent(),reply()]});
    for _ in 0..2 {
        mail::receive(&mut fresh, &v, OWNER, DOT).unwrap();
    }
    fresh.save(&path).unwrap();
    let loaded = State::read(&path).unwrap();
    assert_eq!(loaded.status(), "received");
    assert_eq!(loaded.items.len(), 2);
    assert_eq!(loaded.display_name.as_deref(), Some("Helper"));
    assert_eq!(loaded.items[1].body, "OK ✔");
    let follow = mail::outgoing(&loaded, OWNER, DOT, "next", None).unwrap();
    assert_eq!(follow["threadId"], "abc");
    let bytes = URL64.decode(follow["raw"].as_str().unwrap()).unwrap();
    let parsed = mailparse::parse_mail(&bytes).unwrap();
    for key in ["In-Reply-To", "References"] {
        assert_eq!(
            parsed.headers.get_first_value(key).unwrap(),
            "<b@dotmail.com>"
        )
    }
}
#[test]
fn rejects_unrelated_replies() {
    let mut s = State {
        sent: "a1".into(),
        thread: "abc".into(),
        ..init()
    };
    for (path, value) in [
        ("/threadId", "other"),
        ("/payload/headers/0/value", "helper@dotmail.com.fake"),
        ("/payload/headers/1/value", "other@example.com"),
        ("/payload/headers/2/value", "<abc@dotmail.com>\nBcc: x"),
        ("/payload/headers/3/value", "Other"),
        ("/labelIds/0", "SPAM"),
    ] {
        let mut other = reply();
        *other.pointer_mut(path).unwrap() = json!(value);
        mail::receive(
            &mut s,
            &json!({"id":"abc","messages":[sent(),other]}),
            OWNER,
            DOT,
        )
        .unwrap();
        assert!(s.items.is_empty())
    }
    assert!(
        mail::receive(
            &mut s,
            &json!({"id":"xyz","messages":[sent(),reply()]}),
            OWNER,
            DOT
        )
        .is_err()
    );
    assert!(
        mail::receive(
            &mut s,
            &json!({"id":"abc","messages":[reply()]}),
            OWNER,
            DOT
        )
        .is_err()
    );
    assert!(s.items.is_empty())
}

#[test]
fn configured_sender_and_recipient_must_both_match() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("owner-address"), format!("{OWNER}\n")).unwrap();
    fs::write(d.path().join("dot-address"), DOT).unwrap();
    check_pair(d.path(), OWNER, DOT).unwrap();
    assert!(check_pair(d.path(), "different@example.com", DOT).is_err());
    assert!(check_pair(d.path(), OWNER, "other@dotmail.com").is_err());
}

#[test]
fn distinguish_missing_reply_from_filtered_mail_without_disclosing_it() {
    let mut s = State {
        sent: "a1".into(),
        thread: "abc".into(),
        ..init()
    };
    let mut filtered = reply();
    filtered["payload"]["mimeType"] = json!("text/html");
    for (messages, ignored) in [
        (json!([sent()]), 0),
        (json!([sent(), filtered]), 1),
        (json!([sent(), reply()]), 0),
        (json!([sent(), reply()]), 0),
    ] {
        let v = json!({"id":"abc","messages":messages});
        assert_eq!(mail::receive(&mut s, &v, OWNER, DOT).unwrap(), ignored);
    }
    assert_eq!(s.items.len(), 1);
}
