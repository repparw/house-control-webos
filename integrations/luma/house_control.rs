use luma_widget_runtime::{Frame, Item, Line, Source};
use serde_json::{Value, json};

fn render(data: Value, host: Value) -> Frame {
    let mut source: Source = serde_json::from_str(include_str!("house-bindings.json")).unwrap();
    source.code = include_str!("house-control-status.lua").into();
    let frame = source
        .render_frame(&json!({"unix":1000}), &data, &host)
        .unwrap();
    for action in items(&frame).iter().filter_map(|i| i.action.as_ref()) {
        assert!(source.actions.contains_key(action));
    }
    frame
}

fn sample() -> Value {
    serde_json::from_str(include_str!("preview.json")).unwrap()
}

fn demo() -> Value {
    let mut data = sample();
    data["updatedAtMs"] = json!(1000000);
    json!({"feeds":{"demo":data},"status":{"feeds":{"demo":{"stale":false,"updated":1000}}}})
}

fn items(frame: &Frame) -> Vec<&Item> {
    frame
        .rows
        .iter()
        .filter_map(|row| match row {
            Line::Item(item) => Some(item),
            _ => None,
        })
        .collect()
}

fn read_only(frame: &Frame) {
    assert!(items(frame).iter().all(|i| i.action.is_none()));
    assert!(frame.state.is_none());
}

#[test]
fn preview_and_house_are_read_only() {
    let preview = render(sample(), json!({}));
    assert_eq!(items(&preview)[0].label, "Living room · On");
    read_only(&preview);
    let mut host = demo();
    let mut house = host["feeds"]["demo"].clone();
    house["source"] = json!("homeassistant");
    host["feeds"]["house"] = house;
    host["status"]["feeds"]["house"] = json!({"stale":false,"updated":1000});
    let live = render(Value::Null, host.clone());
    assert_eq!(items(&live)[1].label, "Kitchen · Off");
    read_only(&live);
    host["feeds"]["house"] = Value::Null;
    read_only(&render(Value::Null, host));
}

#[test]
fn stable_rows_and_markers_follow_confirmed_state() {
    let mut host = demo();
    let first = render(Value::Null, host.clone());
    let rows = items(&first);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].id, "living_room");
    assert_eq!(rows[0].action.as_deref(), Some("demo_living_room_off"));
    assert_eq!(rows[1].action.as_deref(), Some("demo_kitchen_on"));
    let colors = |frame: &Frame| {
        let Line::Layout { kind, items, .. } = &frame.rows[0] else {
            panic!()
        };
        assert_eq!(kind, "stack");
        assert_eq!(items.len(), 3);
        items
            .iter()
            .skip(1)
            .map(|line| {
                let Line::Row(row) = line else { panic!() };
                row.items[0].color.clone()
            })
            .collect::<Vec<_>>()
    };
    let before = colors(&first);
    assert_ne!(before[0], before[1]);
    host["state"] = first.state.unwrap();
    host["feeds"]["demo"]["lights"][0]["on"] = json!(false);
    host["feeds"]["demo"]["lights"]
        .as_array_mut()
        .unwrap()
        .reverse();
    for stamp in [999999, 1000000] {
        host["feeds"]["demo"]["updatedAtMs"] = json!(stamp);
        read_only(&render(Value::Null, host.clone()));
    }
    host["feeds"]["demo"]["updatedAtMs"] = json!(1000001);
    let confirmed = render(Value::Null, host);
    assert_eq!(
        items(&confirmed)[0].action.as_deref(),
        Some("demo_living_room_on")
    );
    assert_eq!(colors(&confirmed)[0], before[1]);
}

#[test]
fn stale_unknown_or_ambiguous_data_cannot_select_an_action() {
    for (path, value) in [
        ("/status/feeds/demo/stale", json!(true)),
        ("/status/feeds/demo/updated", json!(819)),
        ("/status/feeds/demo", Value::Null),
        ("/feeds/demo/updatedAtMs", json!(819999)),
        ("/feeds/demo/updatedAtMs", json!(1030001)),
        ("/feeds/demo/updatedAtMs", Value::Null),
        ("/feeds/demo/source", json!("homeassistant")),
    ] {
        let mut host = demo();
        *host.pointer_mut(path).unwrap() = value;
        read_only(&render(Value::Null, host));
    }
    for lights in [
        json!([]),
        json!([{"id":"living_room","on":"false","available":true}]),
        json!([{"id":"living_room","on":true,"available":false}]),
        json!([{"id":"living_room","on":true,"available":true},{"id":"living_room"}]),
    ] {
        let mut host = demo();
        host["feeds"]["demo"]["lights"] = lights;
        let frame = render(Value::Null, host);
        assert_eq!(items(&frame).len(), 2);
        assert!(items(&frame).iter().all(|i| i.action.is_none()));
    }
}
