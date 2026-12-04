/** Tells the sidebar to reload its items after an admin change (a new object, a reorder). */
export const NAV_CHANGED = "q2c:nav-changed";
export const notifyNavChanged = () => window.dispatchEvent(new Event(NAV_CHANGED));
