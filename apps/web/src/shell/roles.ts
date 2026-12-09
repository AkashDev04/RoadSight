import { Bell, Camera, History, LayoutDashboard, Inbox, MapPinned, Navigation, Repeat, ShieldCheck, User, Wrench, type LucideIcon } from "lucide-react";

export type Role = "citizen" | "contractor" | "authority" | "platform_admin";
export type ViewId = "home" | "inbox" | "report" | "mine" | "drive" | "jobs" | "queue" | "orders" | "recurrence" | "ops" | "account";
export type NavItem = { id: ViewId; label: string; icon: LucideIcon; title: string; blurb: string };

const V: Record<ViewId, NavItem> = {
  report: { id: "report", label: "Report", icon: Camera, title: "Report a road hazard", blurb: "Analyze a photo, video or live camera. AI findings are candidates until an authority reviews them." },
  mine: { id: "mine", label: "My reports", icon: History, title: "My reports", blurb: "Track every sighting you submitted and its review status." },
  drive: { id: "drive", label: "Drive", icon: Navigation, title: "Hazards on the road", blurb: "Nearby reported hazards. A missing report never means a road is safe." },
  jobs: { id: "jobs", label: "My jobs", icon: Wrench, title: "Assigned work", blurb: "Only work assigned to your organization. You cannot change severity or verify your own repairs." },
  queue: { id: "queue", label: "Incidents", icon: Inbox, title: "Incident queue", blurb: "Review evidence, set official severity and decide what happens next." },
  orders: { id: "orders", label: "Work orders", icon: MapPinned, title: "Work orders", blurb: "Assign contractors, review repair evidence, verify or request rework." },
  recurrence: { id: "recurrence", label: "Recurrence", icon: Repeat, title: "Recurrence review", blurb: "Fresh positive evidence near resolved incidents. A human decides." },
  ops: { id: "ops", label: "Operations", icon: ShieldCheck, title: "Platform operations", blurb: "Organizations, users, service health and audit." },
  home: { id: "home", label: "Home", icon: LayoutDashboard, title: "Home", blurb: "" },
  inbox: { id: "inbox", label: "Inbox", icon: Bell, title: "Notifications", blurb: "Updates on reports, assignments and reviews." },
  account: { id: "account", label: "Account", icon: User, title: "Account", blurb: "Your session and sign-out." },
};

export const ROLE_LABEL: Record<Role, string> = { citizen: "Citizen", contractor: "Contractor", authority: "Municipal authority", platform_admin: "Platform admin" };
export const ROLE_NAV: Record<Role, ViewId[]> = {
  citizen: ["home", "report", "drive", "mine", "inbox", "account"],
  contractor: ["home", "jobs", "drive", "inbox", "account"],
  authority: ["home", "queue", "orders", "recurrence", "drive", "inbox", "account"],
  platform_admin: ["home", "ops", "queue", "recurrence", "inbox", "account"],
};
export const navFor = (role: Role): NavItem[] => ROLE_NAV[role].map((id) => V[id]);
export const resolveView = (role: Role, raw: string): ViewId => { const id = raw.replace(/^#\/?/, "") as ViewId; return ROLE_NAV[role].includes(id) ? id : ROLE_NAV[role][0]; };
