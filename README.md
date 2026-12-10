# macOS Meeting Muter

A [Hammerspoon 2](https://www.hammerspoon.org/2/1.0.0-beta.8/js/) script that toggles the microphone and camera of meeting apps such as Microsoft Teams, Zoom and Google Meet with a single key, **without the meeting app needing focus**.

- **F2** toggles the microphone, 
- **F3** toggles the camera
- F2 and F3 can be remapped to other keys, including use with modifiers
- Muting happens *inside the meeting app*, so the app's own UI and other participants see the change
- A menu bar item shows the state of the current call, e.g. `🎙️🔴 📷🟢` (mic muted, camera on), and hides when you're not in a call

## Supported apps

| App | Status |
|---|---|
| Microsoft Teams | ✅ Tested |
| Zoom | ✅ Tested |
| Google Meet in Chrome (incl. Dev / Beta / Canary) | ✅ Tested |
| Google Meet in Safari | ❌ Not supported<br>(menu bar status only) |
| Slack huddles | ✅ Tested |

If more than one app is in a call, the frontmost one wins. Otherwise the order of `PROVIDERS` in the script decides.

## Setup

1. Install and launch **Hammerspoon 2**.
2. Open **Hammerspoon 2 settings > Permissions** and click **Request** for **Accessibility** permissions
3. Update your Hammerspoon 2 config (`~/.config/Hammerspoon2/init.js`) to load the script by its absolute path:

```js
require("/path/to/macos-meeting-muter/meeting-muter.js");
```

4. Reload the config from the Hammerspoon 2 menu bar icon.

### Function keys

F2 and F3 must reach macOS as real function keys rather than brightness or media keys.

- **Apple keyboards:** enable System Settings → Keyboard → Keyboard Shortcuts → Function Keys → *Use F1, F2, etc. keys as standard function keys*, or hold **Fn**.
- **External keyboards:** many send function keys by default, but some send media keys. If nothing happens, check your keyboard's Fn-lock or mode settings.

## Configuration

Edit the `CONFIG` block at the top of `meeting-muter.js`:

| Setting | Default | Purpose |
|---|---|---|
| `micHotkey` / `camHotkey` | `{ mods: [], key: "f2" }` / `"f3"` | Hotkeys; `mods` takes `"cmd"`, `"alt"`, `"ctrl"`, `"shift"` |
| `showMenubar` | `true` | Show the menu bar status item |
| `pollSeconds` | `3` | How often the menu bar state is refreshed |
| `hideAfterMisses` | `2` | Refreshes with no call before the menu bar item hides, which avoids flicker while Teams joins a meeting |
| `maxAxNodes` | `4000` | Safety cap on each Accessibility tree search |
| `debug` | `false` | Log details to the Hammerspoon console |

## Development

Add `hs.ipc.start()` to `init.js` to use the `hs2` command-line tool against the running config:

```sh
# Inspect what the script currently sees
hs2 --no-prompt <<'EOF'
(() => { const m = require("/path/to/meeting-muter.js").activeMeeting(); return m && JSON.stringify({ app: m.provider.name, ...m.state }) })()
EOF
```

`require()` returns the already-loaded module, so this won't bind the hotkeys twice. It exports `activeMeeting`, `doToggle`, `refresh`, `CONFIG` and `hotkeys`.

Running `hs.reload()` through `hs2` always drops the connection, so expect an error from that command.
