import { useEffect, useState } from "react";
import { api } from "../api/client";
import { cleanHistory, prescriptionFromHistory } from "../lib/powerHistory";
import "./PowerHistory.css";

const SHOW_FIRST = 3;
const show = (v) => (v === null || v === undefined || v === "" ? "–" : v);

// The chosen customer's eye power over time (registration + earlier sales),
// newest first, so staff can compare before measuring. "Use" copies a line
// into today's power fields.
export default function PowerHistory({ customerId, onUse, disabled = false }) {
  // The last answer and the customer it belongs to: while it belongs to a
  // different customer, the box shows "Loading".
  const [result, setResult] = useState({ forId: null, rows: [], failed: false });
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!customerId) return undefined;
    let cancelled = false;
    api.getCustomerPowerHistory(customerId)
      .then((r) => { if (!cancelled) setResult({ forId: customerId, rows: cleanHistory(r.rows), failed: false }); })
      .catch(() => { if (!cancelled) setResult({ forId: customerId, rows: [], failed: true }); });
    return () => { cancelled = true; };
  }, [customerId]);

  if (!customerId) return null;
  const state = result.forId !== customerId ? "loading" : result.failed ? "error" : "ready";
  const rows = state === "ready" ? result.rows : [];
  const visible = showAll ? rows : rows.slice(0, SHOW_FIRST);

  return (
    <section className="power-history" aria-label="Power history">
      <div className="power-history-head">
        <span className="power-history-title">Power history</span>
        {state === "ready" && rows.length > 0 && (
          <>
            {" "}
            <span className="power-history-count">{rows.length} visit{rows.length > 1 ? "s" : ""}, newest first</span>
          </>
        )}
      </div>
      {state === "loading" && <p className="muted">Loading power history...</p>}
      {state === "error" && <p className="muted">Could not load the power history. Choose the customer again to retry.</p>}
      {state === "ready" && rows.length === 0 && <p className="muted">No power recorded for this customer yet.</p>}
      {state === "ready" && rows.length > 0 && (
        <>
          <div className="table-scroll">
            <table className="ph-table">
              <thead>
                <tr className="ph-group">
                  <th colSpan={2}></th>
                  <th colSpan={4} className="ph-eye-group">Right (OD)</th>
                  <th colSpan={4} className="ph-eye-group">Left (OS)</th>
                  <th colSpan={3}></th>
                </tr>
                <tr>
                  <th>Date</th><th>From</th>
                  <th className="ph-start">Sph</th><th>Cyl</th><th>Axis</th><th>Prism</th>
                  <th className="ph-start">Sph</th><th>Cyl</th><th>Axis</th><th>Prism</th>
                  <th className="ph-start">PD</th><th>ADD</th><th></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => (
                  <tr key={`${r.Date}-${r.Source}-${i}`}>
                    <td className="ph-date">{r.Date}</td>
                    <td className="ph-source">{r.Source.replace(/^Sale /, "")}</td>
                    <td className="ph-start">{show(r.SphereOD)}</td><td>{show(r.CylinderOD)}</td><td>{show(r.AxisOD)}</td><td>{show(r.PrismOD)}</td>
                    <td className="ph-start">{show(r.SphereOS)}</td><td>{show(r.CylinderOS)}</td><td>{show(r.AxisOS)}</td><td>{show(r.PrismOS)}</td>
                    <td className="ph-start">{show(r.PD)}</td><td>{show(r.AddPower)}</td>
                    <td>
                      {!disabled && (
                        <button type="button" className="btn-secondary ph-use" onClick={() => onUse(prescriptionFromHistory(r))}
                          aria-label={`Use the power from ${r.Date} for this sale`}>
                          Use
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > SHOW_FIRST && (
            <button type="button" className="ph-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show fewer" : `Show all ${rows.length} visits`}
              <span className={`ph-more-arrow${showAll ? " is-open" : ""}`} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </section>
  );
}
