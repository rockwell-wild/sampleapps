/**
 * Kept apart from settings.ts (a client module) so the server, the proxy and next.config can read it:
 * the Content-Security-Policy allows this one inline script by its hash.
 */
export const SETTINGS_KEY = "q2c:settings";

/** Runs before first paint so a chosen theme does not flash. Uses `SETTINGS_KEY`. */
export const THEME_BOOTSTRAP = `try{var s=JSON.parse(localStorage.getItem("${SETTINGS_KEY}")||"{}");if(s.theme==="light"||s.theme==="dark")document.documentElement.dataset.theme=s.theme}catch(e){}`;
