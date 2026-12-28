export type WorkflowRole = "citizen" | "authority" | "contractor" | "platform_admin";
export type WorkOrderStatus = "open" | "assigned" | "accepted" | "in_progress" | "repair_submitted" | "rework_required" | "verified" | "rejected" | "cancelled" | "overdue";
export type WorkOrderAction = "accept" | "start" | "submit_repair" | "verify" | "request_rework" | "cancel";

export type TransitionDecision = { allowed: true; nextStatus: WorkOrderStatus } | { allowed: false; reason: string };

/** Pure state-machine policy. Routes still enforce record ownership, organization scope and evidence requirements. */
export function decideWorkOrderTransition(
  currentStatus: WorkOrderStatus,
  action: WorkOrderAction,
  role: WorkflowRole,
): TransitionDecision {
  if (role === "contractor") {
    if (action === "accept" && currentStatus === "assigned") return { allowed: true, nextStatus: "accepted" };
    if (action === "start" && currentStatus === "accepted") return { allowed: true, nextStatus: "in_progress" };
    if (action === "start" && currentStatus === "rework_required") return { allowed: true, nextStatus: "in_progress" };
    if (action === "submit_repair" && currentStatus === "in_progress") return { allowed: true, nextStatus: "repair_submitted" };
    return { allowed: false, reason: "Contractors may only accept assigned work, start accepted/rework work, or submit a repair from in_progress." };
  }

  if (role === "authority" || role === "platform_admin") {
    if (action === "verify" && currentStatus === "repair_submitted") return { allowed: true, nextStatus: "verified" };
    if (action === "request_rework" && currentStatus === "repair_submitted") return { allowed: true, nextStatus: "rework_required" };
    if (action === "cancel" && ["open", "assigned", "accepted", "rework_required"].includes(currentStatus)) {
      return { allowed: true, nextStatus: "cancelled" };
    }
    return { allowed: false, reason: "Authorities may verify submitted repairs, request rework, or cancel work before active repair begins." };
  }

  return { allowed: false, reason: "Citizens cannot change official work-order state." };
}

export function isTerminalWorkOrderStatus(status: WorkOrderStatus): boolean {
  return status === "verified" || status === "rejected" || status === "cancelled";
}

export function isOverdue(dueAt: Date | string | null, status: WorkOrderStatus, now = new Date()): boolean {
  if (!dueAt || isTerminalWorkOrderStatus(status)) return false;
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  return Number.isFinite(due.getTime()) && due.getTime() < now.getTime();
}
