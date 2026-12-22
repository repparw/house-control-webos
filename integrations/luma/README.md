# House Control for Luma

Import [the 2×2 widget](house-control-status.lua) separately from the webOS IPK.
It uses the [Luma v3.26.0 SDK](https://github.com/ecklf/lg-luma/blob/v3.26.0/WIDGETS.md).
The two rooms and [floor plan](plan.png) are fictional. Amber means on, gray
means off. Each room has a focusable text row even if its reading is missing.

## Preview without a server

In the paired editor, open **Widgets → Lua widgets → Add widget**. Import the
Lua file, paste [preview.json](preview.json) into **Sample JSON** and choose
**Preview**. Expect Living room on and Kitchen off. Preview uses an image
placeholder and cannot send commands.

## Synthetic demo

The optional Node 24 server holds two booleans in memory. It has no credentials,
forwarding or connection to Home Assistant. Running `node demo.mjs` here binds
only loopback for local testing. Luma's LAN mode requires a private IPv4 address.

For an authorized test on an isolated network, run
`node demo.mjs <local-private-IPv4>` on the test computer. Anyone who can reach
port 8787 can change the fictional lights. Stop with Ctrl+C to discard the state.

1. Clear Sample JSON and leave the primary URL blank. Paste the printed
   `feeds` and `images` objects into **ctx.feeds** and **ui.image** respectively.
   Start with **actions** empty. Check the plan and both rows in read-only mode.
2. Bind the printed **actions** object only to this demo. Move focus with
   Up/Down. The server should log nothing. Press OK once on Kitchen and expect
   one `demo_kitchen_on`. Luma locks pending requests and refreshes after success.
   The marker and row change only on a fresh reading. An identical POST sets
   the same value again.
3. Stop the server and wait for a failed refresh. Stale rows cannot act.
   Restarting the server should restore the initial readings without replaying OK.

The widget refreshes every minute. It rejects missing timestamps, readings over
three minutes old or more than 30 seconds ahead, and duplicate or unavailable
lights. Only the demo saves a timestamp and two states to reject older or
contradictory same-time snapshots.

## House Control status

Use a separate installation with only a named `house` JSON feed and **no actions**.
House Control owns Home Assistant authentication. A read-only projection must
supply `source: "homeassistant"`, `updatedAtMs` (Unix milliseconds of observation)
and the two light aliases from the sample with boolean `on` and `available`.
Map the aliases to the intended rooms before use. Other IDs are ignored.
The optional `plan` image must be safe to display without authentication.

This repository does not deploy that projection. Luma can attach a dedicated
read-only bearer grant to an exact public HTTPS named feed. Keep credentials
out of Lua, settings and URLs. Never reuse a Home Assistant or write-capable
bridge token. Grants do not cover LAN, images or actions. Empty POST actions
cannot send the authenticated JSON command House Control requires, so real
lights remain read-only.

## Offline checks

Run `node --test demo.test.mjs` here for the loopback check. With Node 24,
Rust and a disposable checkout of Luma v3.26.0, run
`bash test.sh /path/to/lg-luma`. The script copies fixtures into that checkout
and runs the card in the SDK using generated bindings without contacting a TV.
