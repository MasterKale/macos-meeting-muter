# macOS Meeting Muter

A Hammerspoon project that can be used to toggle the microphone and camera of meeting applications like Microsoft Teams, Zoom, Chrome (when in a Google Meet) and others.

## Goals

- Meetings are muted in app-specific ways, rather than globally toggling microphone or camera state
- Applications should not require focus for F2 and F3 to toggle these states
- Keyboard Fn keys should be able to be used to toggle these states (i.e. F2 for toggling mic, F3 for toggling camera, ideally configurable)
- (Stretch) Portray meeting app name and mic and camera status in the menu bar
- Script is defined as a Hammerspoon 2 script, in JavaScript
  - Docs for Hammerspoon 2: https://www.hammerspoon.org/2/1.0.0-beta.8/js/
  - `hs2` is installed and available via commandline
