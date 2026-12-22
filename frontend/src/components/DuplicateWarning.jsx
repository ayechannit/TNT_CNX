import MessageBox from "./MessageBox";

/**
 * "Possible duplicate" warning shown before saving a customer/supplier that
 * matches existing records. A warning, not a rule: the user can save anyway.
 *
 *   title, intro      heading and first line
 *   matches           records the server found
 *   describe(m)       one line of text per match
 *   onUse(m)          optional - adds a "Use this one" button per match
 *   onSaveAnyway, onCancel
 */
export default function DuplicateWarning({ title, intro, matches, describe, onUse, onSaveAnyway, onCancel }) {
  return (
    <MessageBox
      title={title}
      message={intro}
      onClose={onCancel}
      buttons={[
        { label: "Save anyway", primary: true, onClick: onSaveAnyway },
        { label: "Cancel", onClick: onCancel },
      ]}
    >
      <ul className="message-box-list">
        {matches.map((m, i) => (
          <li key={i}>
            {describe(m)}
            {onUse && (
              <>
                {" "}
                <button type="button" className="btn-secondary message-box-use" onClick={() => onUse(m)}>Use this one</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </MessageBox>
  );
}
