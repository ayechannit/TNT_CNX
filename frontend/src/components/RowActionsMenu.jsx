import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreIcon } from "./icons";
import "./RowActionsMenu.css";

/**
 * Compact "..." action menu for table rows, used wherever a row would
 * otherwise need many action buttons crammed into one cell.
 * actions: [{ label, onClick, danger? }]
 */
export default function RowActionsMenu({ actions }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const dropRef = useRef(null);
  const [pos, setPos] = useState(null);

  // The menu is fixed to the screen (not to its row) so a table that
  // scrolls sideways on a phone cannot clip it. It opens below the button,
  // or above it when there is no room left below, and follows the button
  // when the page scrolls; it closes only once the button is out of sight.
  function place() {
    if (!triggerRef.current || !dropRef.current) return;
    const b = triggerRef.current.getBoundingClientRect();
    if (b.bottom < 0 || b.top > window.innerHeight || b.width === 0) { setOpen(false); return; }
    const h = dropRef.current.offsetHeight;
    const below = b.bottom + 6;
    const top = below + h > window.innerHeight - 8 && b.top - 6 - h > 8 ? b.top - 6 - h : below;
    setPos({ top, right: Math.max(8, window.innerWidth - b.right) });
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (open) place(); }, [open]);

  useEffect(() => {
    if (!open) return;
    const follow = () => place();
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => { window.removeEventListener("resize", follow); window.removeEventListener("scroll", follow, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  // The dropdown closes as soon as an action is picked, so the only place
  // left to show that the click is still working (and to block a repeat
  // click on the same row before it finishes) is the trigger itself.
  async function runAction(fn) {
    setOpen(false);
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="row-actions-menu" ref={ref}>
      <button
        ref={triggerRef}
        className="row-actions-trigger"
        onClick={() => { setPos(null); setOpen((o) => !o); }}
        aria-label="More actions"
        disabled={busy}
      >
        {busy ? <span className="row-actions-spinner" /> : <MoreIcon />}
      </button>
      {open && (
        <div className="row-actions-dropdown" ref={dropRef}
          style={pos ? { top: pos.top, right: pos.right } : { top: 0, right: 0, visibility: "hidden" }}>
          {actions.map((a, i) => (
            <div key={i}>
              {a.danger && i > 0 && !actions[i - 1].danger && <div className="row-actions-divider" />}
              <button
                className={a.danger ? "row-actions-item danger" : "row-actions-item"}
                onClick={() => runAction(a.onClick)}
              >
                {a.icon && <span className="row-actions-icon">{a.icon}</span>}
                {a.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
