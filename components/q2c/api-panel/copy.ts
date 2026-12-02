/** Clipboard write with a fallback for contexts where the async API is unavailable (e.g. some pop-outs). */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    const nav = doc.defaultView?.navigator ?? navigator;
    if (nav.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = doc.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    doc.body.appendChild(ta);
    ta.select();
    const ok = doc.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
