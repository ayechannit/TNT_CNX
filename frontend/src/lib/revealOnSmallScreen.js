// On phones and tablets the edit form sits below the list, out of sight.
// After a row is tapped, scroll the form into view so the user sees what
// opened. Desktop (form beside the list) is left alone.
export function revealOnSmallScreen(el) {
  if (!el || typeof window === "undefined") return;
  if (!window.matchMedia("(max-width: 860px)").matches) return;
  requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" }));
}
