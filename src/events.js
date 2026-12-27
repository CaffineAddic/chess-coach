// Announces what a visitor did ("report", "poster-save", "poster-share", "link-copy") as a page event, without
// usernames. Nothing in this repo listens: a site owner can count them with document.addEventListener("chess-coach", …).
export const emit = (name) => document.dispatchEvent(new CustomEvent("chess-coach", { detail: { name } }));

export async function copyLink(link, btn) {
  try { await navigator.clipboard.writeText(link); }
  catch {   // no clipboard permission: use the old way
    const t = document.createElement("textarea"); t.value = link; t.readOnly = true; t.style.cssText = "position:fixed;top:0;opacity:0"; btn.after(t); t.select();
    const ok = document.execCommand("copy"); t.remove(); btn.focus({ preventScroll: true });
    if (!ok) { btn.textContent = "Couldn't copy"; return; }
  }
  const old = btn.dataset.label ||= btn.textContent; btn.textContent = "Link copied"; emit("link-copy");
  clearTimeout(btn.copyTimer); btn.copyTimer = setTimeout(() => { btn.textContent = old; }, 2500);
}
