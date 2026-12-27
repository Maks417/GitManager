// Loaded into Electron's main process before the app (see launch.ts).
const { app, BrowserWindow } = require('electron')

// Last guard for the developer's own profile: stop before the app has read or written anything.
if (app.getPath('userData') !== process.env.GM_E2E_PROFILE) {
  console.error('The smoke suite did not get its throwaway profile')
  process.exit(1)
}

// Windows open without taking the focus from whoever works on this computer meanwhile.
app.on('browser-window-created', (_event, win) => {
  win.show = () => win.showInactive()
})

// So none has the focus (under xvfb none ever does), but the menu sends its commands to the focused one.
BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows()[0] ?? null
