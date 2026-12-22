import "./SaleDetailModal.css";
import "./MessageBox.css";

/**
 * A small modal message box, styled like the app's other modals.
 *
 *   title    heading text
 *   message  body text (string) - or pass children for richer content
 *   buttons  [{ label, onClick, primary, danger }]; defaults to a single OK
 *   onClose  called by the close (X) button, the overlay and the default OK
 */
export default function MessageBox({ title, message, children, buttons, onClose }) {
  const list = buttons && buttons.length ? buttons : [{ label: "OK", onClick: onClose, primary: true }];
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box message-box" role="alertdialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close">&#10005;</button>
        </div>
        {message && <p className="message-box-text">{message}</p>}
        {children}
        <div className="message-box-buttons">
          {list.map((b) => (
            <button
              key={b.label}
              className={b.danger ? "btn-danger" : b.primary ? "btn-primary" : "btn-secondary"}
              onClick={b.onClick}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
