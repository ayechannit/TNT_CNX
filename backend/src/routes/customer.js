const { createCrudRouter } = require("../lib/genericCrud");

// Maps to PatientMaster in the legacy schema - exposed as "customers" in the
// new app since this business doesn't use "patient" terminology.
module.exports = createCrudRouter({
  table: '"PatientMaster"',
  idColumn: "PatientID",
  columns: ["PatientName", "Age", "PhoneNo", "memberID"],
  searchColumns: ["PatientName", "PhoneNo", "memberID"],
  defaultSort: "PatientName",
  // ?membersOnly=1 - the Sale screen's "use another member's discount"
  // picker. Filtered on the server: most customers aren't members, so a
  // 20-row page filtered in the browser would usually be empty. Legacy
  // non-members carry an empty-string memberID, not NULL.
  listFilter: (q) => (q.membersOnly === "1" ? `"memberID" IS NOT NULL AND "memberID" <> ''` : null),
});
