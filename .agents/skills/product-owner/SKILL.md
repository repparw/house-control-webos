---
name: product-owner
description: "Scope or integrate House Control for webOS changes and check release readiness across the UI, Home Assistant and TV packaging."
---

# House Control for webOS

Start with the requested user interaction and the [architectural invariants](../../../docs/webos.md#architectural-invariants). Use current source, tags and open work to establish scope. The completed v1 backlog is historical.

## Divide work by ownership

Trace the affected state through `web/src/api.js`, the webOS adapter and its callers. Settle shared payloads, state transitions and failure behavior before splitting work. Give each slice an observable acceptance case. Keep one owner for shared integration files such as `main.js` and `style.css`. Coordinate on the agreed revision without requiring a push to main.

Choose the boundary that the change could break.

- For Home Assistant, exercise a stale snapshot arriving after a newer event, a pending command that fails, or a reconnect after backgrounding. Offline controls must never queue real commands.
- For setup or plan import, check cancellation, credential isolation and the distinction between simulated devices and failed linked devices. Keep automated checks on fixtures.
- For TV interaction, check remote focus and key-repeat behavior. For rendering, exercise the packaged app in WebGL2.

## Integrate and release

Work from `web/`. For a fresh checkout use `pnpm install --frozen-lockfile` with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` and a supported local Chromium. Add a regression to the nearest existing test. Use [headless acceptance](../../../web/webos/acceptance.mjs) for WebGL and [Playwright](../../../web/playwright.config.mjs) for repeatable interactions against the mock backend. Both use the built app. Run `pnpm run check` on the integrated change. Follow [the repository browser and TV rules](../../../AGENTS.md) for any remaining live check. SSH, installation and relaunch on the C3 require an explicit TV request.

For a release, compare the requested version with `web/package.json`, `web/webos/appinfo.json` and the built manifest. Check the packaged notices in `dist/LICENSE`, `dist/UPSTREAM-LICENSE` and `dist/webostv/LICENSE-2.0.txt` against their sources. Verify the IPK name against the [release workflow](../../../.github/workflows/webos.yml). Pushing a matching version tag publishes a release. Obtain explicit approval for that action.

Report the integrated revision, checks run and remaining hardware or release decisions.
