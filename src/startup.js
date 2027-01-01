/**
 * "Start with Windows": one entry under HKCU\...\CurrentVersion\Run for the current user.
 * The same options are needed to read the entry back, so both functions share them.
 */
function entry(app) {
  // Electron writes both as given, so paths with spaces must be quoted here.
  // Started from source, electron.exe needs the project folder as its argument.
  return { path: `"${process.execPath}"`, args: app.isPackaged ? [] : [`"${app.getAppPath()}"`] };
}

/** False as well if the user switched the entry off in Task Manager. */
export function startsWithWindows(app) {
  return app.getLoginItemSettings(entry(app)).executableWillLaunchAtLogin;
}

export function setStartWithWindows(app, enabled, name = 'AI Notch') {
  app.setLoginItemSettings({ ...entry(app), name, openAtLogin: enabled });
}
