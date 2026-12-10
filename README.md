# macOS Meeting Muter

A [Hammerspoon 2](https://www.hammerspoon.org/2/1.0.0-beta.8/js/) script that toggles the microphone and camera of meeting apps such as Microsoft Teams, Zoom and Google Meet with a single key, **without the meeting app needing focus**.

- **F2** toggles the microphone, **F3** toggles the camera (configurable)
- Muting happens *inside the meeting app*, so the app's own UI and other participants see the change. Nothing is muted system-wide.
- A menu bar item shows the state of the current call, e.g. `🎙️🔴 📷🟢` (mic muted, camera on), and hides when you're not in a call

## Supported apps

| App | Detecting the call and reading state | Toggling | Status |
|---|---|---|---|
| Microsoft Teams (new) | Accessibility labels ("Mute mic", "Turn camera off") | `⌘⇧M` / `⌘⇧O` sent to Teams in the background | ✅ Tested |
| Zoom | Items in the **Meeting** menu ("Mute audio", "Start video") | Clicks those menu items | ✅ Tested |
| Google Meet in Chrome (incl. Dev / Beta / Canary) | Accessibility labels ("Turn off microphone", "Turn off camera") | `⌘D` / `⌘E` sent to the browser's Meet window | ✅ Tested |
| Google Meet in Safari | Same as Chrome | ❌ Not supported: menu bar status only | ✅ Tested |
| Slack huddles | Accessibility labels ("Mute microphone", "Turn off camera") | Presses the huddle buttons directly | ✅ Tested |

If more than one app is in a call, the frontmost one wins. Otherwise the order of `PROVIDERS` in the script decides.

Teams also shows its state on its pre-join screen, so you can check your mic and camera before you join.

## Setup

1. Install and launch **Hammerspoon 2**.
2. Grant Hammerspoon 2 **Accessibility** permission and permission to **post keyboard events**, both in System Settings → Privacy & Security.
3. Load the script from your Hammerspoon 2 config (`~/.config/Hammerspoon2/init.js`) by its absolute path:

   ```js
   require("/path/to/macos-hammerspoon-meeting-muter/meeting-muter.js");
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

## How it works

The script looks for a meeting in every running app it knows (`PROVIDERS`) and reads the mic and camera state in one of two ways:

- **Accessibility (`"ax"`)**: it searches the app's windows for in-call buttons and reads their labels. A label offering "Mute" means the mic is live; one offering "Unmute" means it's muted. The patterns are in `LABELS`. For Chromium-based apps (Chrome, Teams, Slack), it sets `AXManualAccessibility` so the web content shows up in the Accessibility tree.
- **Menu (`"menu"`)**: for Zoom, it checks which items exist in the **Meeting** menu. That menu only exists during a call.

To toggle, it prefers whatever the app actually responds to:

- **Teams and Meet:** their buttons list no press action, and pressing them anyway reports success but does nothing. These providers set `preferShortcut: true` and get the app's own shortcut, sent straight to the app's process, so the app never comes to the front.
- **Meet (and any provider with a `windowFilter`):** before sending the shortcut, the script makes the matching window the browser's main window. That way the keystroke reaches the Meet tab even when another browser window is in front.
- **Zoom:** its menu items are clicked directly.
- **Slack:** its huddle buttons do support `AXPress`, so they're pressed directly.
- **Other apps:** a button is pressed only if it really lists `AXPress`; otherwise the shortcut is sent.

Apps can take about a second to reflect a toggle (Zoom's menu does), so the menu bar updates as soon as you press the key. It then checks a few times over the next 2.5 seconds to confirm, and falls back to what the app reports after 3 seconds.

## Limitations

- **The Meet tab must be the active tab** in its browser window, because the window title is how the script finds Meet. Background tabs are invisible to it.
- **Meet in Safari can't be toggled.** With Safari in the background, it ignores both Meet's buttons and keystrokes sent to it, so F2/F3 show a notification instead. Two possible approaches remain: briefly bringing Safari forward to send `⌘D`/`⌘E`, or clicking the button with JavaScript run through AppleScript. The second requires Safari's *Allow JavaScript from Apple Events* setting.
- **Safari hides the page while a permission prompt is open**, such as the camera/microphone "Allow" dialog, so no call is detected until you answer it.
- Labels and menu names come from current app versions. If an app renames its buttons, update `LABELS` or the provider's `menu` names.
- Zoom's pre-join screen isn't detected; the menu bar item appears once you're in the call.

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
