// Shows the list of AIs next to the tray icon while the mouse is over the icon or the list.

const CHECK_MS = 100;
// Long enough to move the mouse from the icon to the list.
const LEAVE_MS = 400;
const GAP = 4;

export const PANEL_WIDTH = 380;
export const PANEL_HEIGHT = 340;

const contains = (rect, { x, y }) =>
  x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

/** The panel sits above the icon, centred on it, and stays on the screen. */
export function panelPosition(icon, workArea) {
  const clamp = (value, min, max) => Math.round(Math.max(min, Math.min(value, max)));
  return {
    x: clamp(icon.x + icon.width / 2 - PANEL_WIDTH / 2, workArea.x, workArea.x + workArea.width - PANEL_WIDTH),
    y: clamp(icon.y - GAP - PANEL_HEIGHT, workArea.y, workArea.y + workArea.height - PANEL_HEIGHT)
  };
}

export class TrayPanel {
  constructor({ window, tray, screen, mayOpen, beforeOpen }) {
    Object.assign(this, { window, tray, screen, mayOpen, beforeOpen });
    this.listHovered = false; // reported by the page
    this.menuOpen = false;
    this.timer = null;
    // Windows may not repeat mouse-enter after the list was closed, so moving counts too.
    tray.on('mouse-enter', () => this.open());
    tray.on('mouse-move', () => this.open());
  }

  open() {
    if (this.timer || this.menuOpen || !this.mayOpen()) return;
    const cursor = this.screen.getCursorScreenPoint();
    const bounds = this.tray.getBounds();
    // For an icon in the "^" menu, Windows may report the place of the "^" button instead.
    this.icon = contains(bounds, cursor)
      ? bounds
      : { x: cursor.x - 16, y: cursor.y - 16, width: 32, height: 32 };
    const { x, y } = panelPosition(this.icon, this.screen.getDisplayNearestPoint(cursor).workArea);

    this.beforeOpen();
    this.window.setBounds({ x, y, width: PANEL_WIDTH, height: PANEL_HEIGHT });
    this.window.showInactive();
    this.window.moveTop(); // above the "^" menu
    this.lastOver = Date.now();
    this.timer = setInterval(() => this._check(), CHECK_MS);
  }

  close() {
    clearInterval(this.timer);
    this.timer = null;
    this.listHovered = false;
    if (this.window.isDestroyed()) return;
    this.window.setIgnoreMouseEvents(true, { forward: true });
    this.window.hide();
  }

  setMenuOpen(open) {
    this.menuOpen = open;
    if (open) this.close();
  }

  _check() {
    if (this.listHovered || contains(this.icon, this.screen.getCursorScreenPoint())) {
      this.lastOver = Date.now();
    } else if (Date.now() - this.lastOver > LEAVE_MS) {
      this.close();
    }
  }
}
