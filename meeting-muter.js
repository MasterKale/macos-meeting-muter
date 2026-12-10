// macOS Meeting Muter — Hammerspoon 2 (JavaScript)
//
// Toggles the microphone / camera *inside* the active meeting app (Teams, Zoom,
// Google Meet in a browser, ...) without needing that app to be focused, and
// shows the current state in the menu bar.
//
// Strategies, per app:
//   - "menu": click the app's own menu items (Zoom). Works in the background and
//             the item title tells us the current state.
//   - "ax":   find the in-call mic/camera buttons in the Accessibility tree and
//             read their labels for state. Toggle with AXPress only if the button
//             really supports it; Teams and Meet don't (they set preferShortcut).
//   - shortcut: send the app's keyboard shortcut directly to the app's process.
//             For browsers, the Meet window is made main first so it gets the keys.
//
// Requires: Accessibility + event-posting permissions for Hammerspoon 2.

const CONFIG = {
    micHotkey: { mods: [], key: "f2" },
    camHotkey: { mods: [], key: "f3" },
    showMenubar: true,
    pollSeconds: 3,       // how often to refresh the menu bar state
    hideAfterMisses: 2,   // hide the menu bar after this many refreshes with no call
    maxAxNodes: 4000,     // safety cap for each Accessibility tree search
    debug: false,
}

// Button labels (title / description / help) seen in meeting UIs.
// "live" = label offered while the device is ON (i.e. pressing it would turn it off).
// "Mute"/"Unmute" labels that aren't about the mic: browser tab audio (Chrome's
// "Mute tab", Safari's "Mute This Tab") and chat notifications (Slack's
// "Mute conversation" / "Unmute channel" in the conversation header).
const NOT_MIC = String.raw`(?!.*\b(tab|conversation|channel|thread|notifications?)\b)`
const LABELS = {
    // Also excludes "Mute all" (participant list).
    micLive:  new RegExp(String.raw`^(mute\b(?! all\b)${NOT_MIC}|turn off microphone|turn microphone off)`, "i"),
    micMuted: new RegExp(String.raw`^(unmute\b${NOT_MIC}|turn on microphone|turn microphone on)`, "i"),
    camLive:  /^(turn (the )?camera off|turn off camera|stop video|stop camera)/i,
    camOff:   /^(turn (the )?camera on|turn on camera|start video|start camera)/i,
}

const BROWSER_MEET_WINDOW = /(^|\s)Meet\b|meet\.google\.com/i

// Order = priority when more than one app is in a call.
const PROVIDERS = [
    {
        name: "Zoom",
        bundleIDs: ["us.zoom.xos"],
        strategy: "menu",
        // Items live in the "Meeting" menu, which only exists during a call.
        // Path lookups take ~1ms vs ~20-450ms for searching all menus by name.
        menu: {
            path: ["Meeting"],
            micLive: "Mute audio", micMuted: "Unmute audio",
            camLive: "Stop video", camOff: "Start video",
        },
        shortcuts: { mic: [["cmd", "shift"], "a"], cam: [["cmd", "shift"], "v"] },
    },
    {
        name: "Teams",
        bundleIDs: ["com.microsoft.teams2", "com.microsoft.teams"],
        strategy: "ax",       // AX is used to read state ("Mute mic" / "Turn camera off")...
        preferShortcut: true, // ...but its buttons ignore AXPress, so toggle via shortcut.
        shortcuts: { mic: [["cmd", "shift"], "m"], cam: [["cmd", "shift"], "o"] },
    },
    {
        name: "Slack",
        bundleIDs: ["com.tinyspeck.slackmacgap"],
        strategy: "ax",
        // Huddle buttons support AXPress, so they are pressed directly (no shortcut needed).
    },
    {
        name: "Meet",
        bundleIDs: [
            "com.google.Chrome", "com.google.Chrome.dev",
            "com.google.Chrome.beta", "com.google.Chrome.canary",
        ],
        strategy: "ax",           // AX reads state ("Turn off microphone" / "Turn off camera")...
        preferShortcut: true,     // ...but Meet's buttons ignore AXPress, so toggle via shortcut.
        windowFilter: BROWSER_MEET_WINDOW,
        // The Meet window is made the browser's main window before sending, so the
        // keystroke reaches the Meet tab (it must be the active tab in that window).
        shortcuts: { mic: [["cmd"], "d"], cam: [["cmd"], "e"] },
    },
    {
        // Status only: in the background, Safari ignores both AXPress on Meet's
        // buttons and keystrokes posted to it.
        name: "Meet",
        bundleIDs: ["com.apple.Safari"],
        strategy: "ax",
        windowFilter: BROWSER_MEET_WINDOW,
        readOnly: true,
    },
]

function log(...args) {
    if (CONFIG.debug) console.log("[meeting-muter]", ...args)
}

// ---------------------------------------------------------------------------
// Accessibility helpers
// ---------------------------------------------------------------------------

function safe(fn, fallback = null) {
    try { return fn() } catch (e) { return fallback }
}

function labelOf(el) {
    return [
        safe(() => el.title),
        safe(() => el.elementDescription),
        safe(() => el.attributeValue("AXHelp")),
    ].filter(s => typeof s === "string" && s.length > 0)
}

function classify(el) {
    for (const label of labelOf(el)) {
        for (const kind of Object.keys(LABELS)) {
            if (LABELS[kind].test(label.trim())) return kind
        }
    }
    return null
}

const BUTTON_ROLES = new Set(["AXButton", "AXCheckBox", "AXToggle", "AXMenuButton"])

// Chromium/Electron apps only expose their web content to AX when asked.
const enabledManualAX = new Set()
function enableWebAccessibility(app) {
    if (enabledManualAX.has(app.pid)) return
    enabledManualAX.add(app.pid)
    const ax = safe(() => app.axElement())
    if (!ax) return
    safe(() => ax.setAttributeValue("AXManualAccessibility", true))
}

// Breadth-first search of the given roots for mic + camera buttons.
function findControls(roots) {
    const found = {}
    const queue = [...roots]
    let visited = 0
    while (queue.length && visited < CONFIG.maxAxNodes) {
        const el = queue.shift()
        visited++
        const role = safe(() => el.role)
        if (BUTTON_ROLES.has(role)) {
            const kind = classify(el)
            if (kind) {
                const dev = kind.startsWith("mic") ? "mic" : "cam"
                if (!found[dev]) found[dev] = el
                if (found.mic && found.cam) break
            }
            continue // buttons don't contain other buttons we care about
        }
        const kids = safe(() => el.children(), [])
        for (const k of kids) queue.push(k)
    }
    log(`AX search visited ${visited} nodes; mic=${!!found.mic} cam=${!!found.cam}`)
    return found
}

function windowRoots(app, filter) {
    const appEl = safe(() => app.axElement())
    if (!appEl) return []
    const wins = safe(() => appEl.children(), []).filter(w => safe(() => w.role) === "AXWindow")
    if (!filter) return wins
    return wins.filter(w => filter.test(safe(() => w.title, "") || ""))
}

// Cache found elements per pid so polling stays cheap.
const axCache = new Map()

function axControls(provider, app) {
    enableWebAccessibility(app)
    const cached = axCache.get(app.pid)
    if (cached) {
        const stillValid = ["mic", "cam"].every(d => !cached[d] || classify(cached[d]))
        // Only trust a complete result: a search made while the page was still
        // loading may have found only one control.
        if (stillValid && cached.mic && cached.cam) return cached
    }
    const found = findControls(windowRoots(app, provider.windowFilter))
    if (found.mic || found.cam) axCache.set(app.pid, found)
    else axCache.delete(app.pid)
    return found
}

// ---------------------------------------------------------------------------
// Per-strategy state + toggle
// ---------------------------------------------------------------------------

// Returns { inCall, mic: true|false|null, cam: true|false|null } (true = live/on)
function readState(provider, app) {
    if (provider.strategy === "menu") {
        const m = provider.menu
        const has = name => {
            const item = safe(() => app.findMenuItemByPath([...m.path, name]))
            return !!(item && item.enabled !== false)
        }
        const mic = has(m.micLive) ? true : has(m.micMuted) ? false : null
        const cam = has(m.camLive) ? true : has(m.camOff) ? false : null
        return { inCall: mic !== null || cam !== null, mic, cam }
    }
    const c = axControls(provider, app)
    const micKind = c.mic ? classify(c.mic) : null
    const camKind = c.cam ? classify(c.cam) : null
    return {
        inCall: !!(micKind || camKind),
        mic: micKind === "micLive" ? true : micKind === "micMuted" ? false : null,
        cam: camKind === "camLive" ? true : camKind === "camOff" ? false : null,
    }
}

function toggle(provider, app, device /* "mic" | "cam" */) {
    if (provider.readOnly) return false
    if (provider.strategy === "menu") {
        const m = provider.menu
        const names = device === "mic" ? [m.micLive, m.micMuted] : [m.camLive, m.camOff]
        for (const n of names) {
            if (safe(() => app.selectMenuItemByPath([...m.path, n]), false)) return true
        }
    } else if (!provider.preferShortcut) {
        // Only press elements that really support AXPress: some web views
        // (e.g. new Teams) report success for AXPress but ignore it.
        const el = axControls(provider, app)[device]
        const pressable = el && safe(() => el.actionNames(), []).includes("AXPress")
        if (pressable && safe(() => el.performAction("AXPress"), false)) {
            axCache.delete(app.pid) // label changes; re-validate next time
            return true
        }
    }
    axCache.delete(app.pid)
    return sendShortcut(provider, app, device)
}

function sendShortcut(provider, app, device) {
    const sc = provider.shortcuts && provider.shortcuts[device]
    if (!sc) return false
    if (provider.windowFilter) {
        // Only send if the target window exists, and make it the app's main
        // window (without activating the app) so the keystroke lands there.
        const win = windowRoots(app, provider.windowFilter)[0]
        if (!win) return false
        safe(() => win.setAttributeValue("AXMain", true))
    }
    log(`shortcut to ${provider.name}: ${sc[0].join("+")}+${sc[1]}`)
    hs.eventtap.keyStroke(sc[0], sc[1], app)
    return true
}

// ---------------------------------------------------------------------------
// Choosing the target meeting
// ---------------------------------------------------------------------------

function runningProviders() {
    const out = []
    for (const provider of PROVIDERS) {
        for (const id of provider.bundleIDs) {
            const app = safe(() => hs.application.matchingBundleID(id))
            if (app) out.push({ provider, app })
        }
    }
    return out
}

// Prefer: frontmost app in a call > first app in a call (priority order) >
// first running app that has a shortcut fallback.
function activeMeeting() {
    const running = runningProviders()
    const front = safe(() => hs.application.frontmost())
    let best = null
    for (const r of running) {
        const state = readState(r.provider, r.app)
        if (!state.inCall) continue
        const candidate = { ...r, state }
        if (front && front.pid === r.app.pid) return candidate
        if (!best) best = candidate
    }
    if (best) return best
    const fallback = running.find(r => r.provider.shortcuts)
    return fallback ? { ...fallback, state: { inCall: false, mic: null, cam: null } } : null
}

// ---------------------------------------------------------------------------
// Menu bar
// ---------------------------------------------------------------------------

let menubar = null
const hotkeys = [] // keep references so they are never garbage collected

function stateText(v, on, off) {
    return v === true ? on : v === false ? off : "?"
}

// Consecutive refreshes that found no call. Teams briefly shows no controls while
// switching from the pre-join screen to the meeting, so don't hide on one miss.
let missedRefreshes = 0

function updateMenubar(meeting) {
    if (!menubar) return
    if (!meeting || !meeting.state.inCall) {
        missedRefreshes++
        if (missedRefreshes >= CONFIG.hideAfterMisses) menubar.hide()
        return
    }
    missedRefreshes = 0
    const { provider, state } = meeting
    const dot = v => v === true ? "🟢" : v === false ? "🔴" : "⚪️"
    menubar.title = `🎙️${dot(state.mic)} 📷${dot(state.cam)}`
    menubar.setTooltip(`${provider.name}: mic ${stateText(state.mic, "live", "muted")}, camera ${stateText(state.cam, "on", "off")}`)
    menubar.setMenu([
        { title: `${provider.name} (${meeting.app.name})` },
        { title: "-" },
        { title: `Microphone: ${stateText(state.mic, "live", "muted")}  —  toggle (${CONFIG.micHotkey.key.toUpperCase()})`, fn: () => doToggle("mic") },
        { title: `Camera: ${stateText(state.cam, "on", "off")}  —  toggle (${CONFIG.camHotkey.key.toUpperCase()})`, fn: () => doToggle("cam") },
        { title: "-" },
        { title: "Reload config", fn: () => hs.reload() },
    ])
    menubar.show()
}

// Apps can take ~1s to reflect a toggle in their UI (Zoom's menu does), so after
// a toggle we show the expected state immediately and keep showing it until the
// app catches up or the grace period expires.
const PENDING_MS = 3000
const CONFIRM_DELAYS = [0.3, 0.7, 1.2, 1.8, 2.5]
const pending = {} // device -> { expected, until }
let lastMeeting = null

function applyPending(meeting) {
    if (!meeting || !meeting.state.inCall) return
    for (const device of Object.keys(pending)) {
        const p = pending[device]
        if (Date.now() > p.until || meeting.state[device] === p.expected) delete pending[device]
        else meeting.state[device] = p.expected
    }
}

function refresh() {
    const meeting = safe(() => activeMeeting())
    applyPending(meeting)
    lastMeeting = meeting
    updateMenubar(meeting)
    return meeting
}

// ---------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------

function doToggle(device) {
    // Reuse the last poll's result (saves a full lookup) if it's still a live call.
    const cached = lastMeeting && lastMeeting.state.inCall && safe(() => lastMeeting.app.isRunning, false)
    const meeting = cached ? lastMeeting : activeMeeting()
    if (!meeting) {
        console.log("[meeting-muter] no meeting app found")
        return
    }
    if (meeting.provider.readOnly) {
        safe(() => hs.notify.show("Meeting Muter",
            `Can't toggle ${meeting.provider.name} in ${meeting.app.name}; use the in-app controls.`))
        return
    }
    const ok = toggle(meeting.provider, meeting.app, device)
    log(`toggle ${device} in ${meeting.provider.name}: ${ok}`)
    const current = meeting.state[device]
    if (ok && meeting.state.inCall && current !== null) {
        pending[device] = { expected: !current, until: Date.now() + PENDING_MS }
        meeting.state[device] = !current
        updateMenubar(meeting)
    }
    for (const delay of CONFIRM_DELAYS) hs.timer.doAfter(delay, refresh)
}

function start() {
    if (safe(() => hs.permissions.checkEventPosting(), true) === false) {
        console.log("[meeting-muter] event posting permission missing; shortcut fallback will not work")
    }
    hotkeys.push(hs.hotkey.bind(CONFIG.micHotkey.mods, CONFIG.micHotkey.key, () => doToggle("mic")))
    hotkeys.push(hs.hotkey.bind(CONFIG.camHotkey.mods, CONFIG.camHotkey.key, () => doToggle("cam")))
    if (CONFIG.showMenubar) {
        menubar = hs.menubar.create(true)
        refresh()
        hs.timer.doEvery(CONFIG.pollSeconds, refresh)
    }
    console.log("[meeting-muter] loaded")
}

start()

if (typeof module !== "undefined" && module.exports) {
    module.exports = { CONFIG, activeMeeting, doToggle, refresh, hotkeys }
}
