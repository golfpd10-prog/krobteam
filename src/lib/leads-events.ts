// Window event LeadsManager fires after a status change or delete, so the
// Sidebar's "new leads" badge refreshes without a reload. Separate tiny
// module so Sidebar (on every admin page) doesn't import LeadsManager.
export const LEADS_CHANGED_EVENT = "krob:leads-changed";
