# House Control status for Luma

This optional, read-only Lua widget shows how many lights are on. It uses the
[Luma 3.22.0 Widget SDK](https://github.com/ecklf/lg-luma/blob/v3.22.0/WIDGETS.md)
and does not need a custom Luma build.

## Preview

1. On a device paired to Luma, go to **Widgets → Lua widgets → Add widget**.
2. Import `house-control-status.lua` and paste `preview.json` into **Sample JSON**.
3. Choose **Preview**. The sample shows **2 / 5**, with freshness unknown
   because the fixture intentionally has no timestamp.

## Live data

Live use needs a separate read-only JSON endpoint. This prototype does not
provide or deploy one. The existing authenticated House Control `/v1/state`
endpoint cannot be used directly because the SDK cannot send an Authorization
header. Do not put credentials in the widget, its settings, or its URL, and do
not disable authentication on the existing bridge.

A status-only feed should return `source: "homeassistant"`, `lightsOn`,
`lightsTotal`, and `updatedAtMs` (Unix milliseconds). Keep device IDs, labels,
images, and credentials out of the feed. For a trusted private IPv4 endpoint,
enter its fixed URL under **JSON · GET** and explicitly enable **LAN**; remove
the preview fixture before saving. Home fetches once a minute while visible.
If the feed timestamp is more than three minutes old, the card shows it as stale.

The widget cannot control lights, run scenes, or launch the companion app.
