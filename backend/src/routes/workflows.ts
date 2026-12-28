import { createHash, randomUUID } from "node:crypto";
import { notifyReporters } from "../domain/jurisdiction.js";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Express, Request, RequestHandler, Response } from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import type { Pool, PoolClient } from "pg";
import { authenticate } from "../auth/middleware.js";
import type { PublicUser, Role } from "../auth/security.js";
import { decideWorkOrderTransition, isOverdue, type WorkOrderAction, type WorkOrderStatus } from "../domain/workflow-state.js";

class WorkflowError extends Error {
  constructor(readonly statusCode: number, readonly errorCode: string, message: string) {
    super(message);
  }
}

type AsyncRoute = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncRoute): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch((error: unknown) => {
    if (error instanceof WorkflowError) {
      res.status(error.statusCode).json({ error: error.errorCode, message: error.message });
      return;
    }
    next(error);
  });
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowedSeverities = new Set(["minor", "moderate", "severe"]);
const allowedPriorities = new Set(["low", "normal", "high", "urgent"]);
const maxRepairEvidenceBytes = integerEnv("MAX_REPAIR_EVIDENCE_MB", 20, 1, 50) * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxRepairEvidenceBytes, files: 1, fields: 8 } });
const repairEvidenceLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });

function integerEnv(name: string, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(process.env[name] ?? fallback);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}
function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function asTrimmedString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length >= min && normalized.length <= max ? normalized : null;
}
function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : Number.NaN;
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
function requireUser(req: Request): PublicUser {
  if (!req.authUser) throw new WorkflowError(401, "authentication_required", "Sign in to access this resource.");
  return req.authUser;
}
function requireRoles(user: PublicUser, ...roles: Role[]): void {
  if (!roles.includes(user.role)) throw new WorkflowError(403, "forbidden", "Your role does not have permission to perform this action.");
}
function requireUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw new WorkflowError(400, "invalid_id", `${label} must be a UUID.`);
  return value;
}
function requireOrganization(user: PublicUser): string {
  if (!user.organizationId) throw new WorkflowError(403, "organization_required", "This account must belong to an active organization to perform this action.");
  return user.organizationId;
}
function rowWorkOrder(row: Record<string, unknown>): Record<string, unknown> {
  const evidence = Array.isArray(row.repair_evidence) ? row.repair_evidence : [];
  const workOrderId = String(row.id ?? "");
  return {
    ...row,
    repair_evidence: evidence.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null && !Array.isArray(item)).map((item) => ({
      id: item.id,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      sha256: item.sha256,
      originalFilename: item.originalFilename,
      uploadedAt: item.uploadedAt,
      uploadedBy: item.uploadedBy,
      downloadUrl: `/api/v1/work-orders/${workOrderId}/evidence/${String(item.id ?? "")}`,
    })),
  };
}
function checkImageFile(file: Express.Multer.File): { extension: string; mimeType: string } {
  const buffer = file.buffer;
  const jpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp = buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  if (jpeg && (file.mimetype === "image/jpeg" || file.mimetype === "image/jpg")) return { extension: ".jpg", mimeType: "image/jpeg" };
  if (png && file.mimetype === "image/png") return { extension: ".png", mimeType: "image/png" };
  if (webp && file.mimetype === "image/webp") return { extension: ".webp", mimeType: "image/webp" };
  throw new WorkflowError(415, "unsupported_repair_evidence", "Repair evidence must be a real JPEG, PNG, or WEBP image with a matching content type. SVG and video uploads are not accepted here.");
}

async function writeAudit(client: PoolClient, user: PublicUser, entityType: string, entityId: string, action: string, details: Record<string, unknown>, organizationId: string | null = user.organizationId): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [user.id, organizationId, entityType, entityId, action, JSON.stringify(details)],
  );
}
async function notifyUser(client: PoolClient, recipientId: string, organizationId: string | null, type: string, entityType: string, entityId: string, title: string, message: string, payload: Record<string, unknown> = {}): Promise<void> {
  await client.query(
    `INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [recipientId, organizationId, type, entityType, entityId, title.slice(0, 180), message.slice(0, 1000), JSON.stringify(payload)],
  );
}
async function notifyOrganization(client: PoolClient, organizationId: string | null, type: string, entityType: string, entityId: string, title: string, message: string, payload: Record<string, unknown> = {}): Promise<void> {
  if (!organizationId) return;
  await client.query(
    `INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
     SELECT u.id, u.organization_id, $2, $3, $4, $5, $6, $7::jsonb
     FROM app_users u
     JOIN organizations o ON o.id = u.organization_id AND o.is_active = TRUE
     WHERE u.organization_id = $1 AND u.role = 'authority' AND u.is_active = TRUE`,
    [organizationId, type, entityType, entityId, title.slice(0, 180), message.slice(0, 1000), JSON.stringify(payload)],
  );
}

async function lockIncidentForAuthority(client: PoolClient, incidentId: string, user: PublicUser): Promise<Record<string, unknown>> {
  const result = await client.query(
    `SELECT id, incident_code, title, description, severity, status, authority_organization_id,
            created_by, verified_at, resolved_at
     FROM road_incidents WHERE id = $1 FOR UPDATE`, [incidentId],
  );
  const incident = result.rows[0] as Record<string, unknown> | undefined;
  if (!incident) throw new WorkflowError(404, "incident_not_found", "The incident does not exist.");
  if (user.role === "platform_admin") return incident;
  requireRoles(user, "authority");
  const organizationId = requireOrganization(user);
  const assignedOrg = incident.authority_organization_id as string | null;
  if (assignedOrg !== organizationId) throw new WorkflowError(403, "organization_scope_denied", "This incident is not assigned to your municipality.");
  return incident;
}
function checkWorkOrderAccess(row: Record<string, unknown>, user: PublicUser): void {
  if (user.role === "platform_admin") return;
  if (user.role === "contractor") {
    if (row.assigned_contractor_id !== user.id) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist or is not assigned to this contractor account.");
    return;
  }
  if (user.role === "authority") {
    const orgId = requireOrganization(user);
    if (row.authority_organization_id !== orgId) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist in this authority organization's scope.");
    return;
  }
  throw new WorkflowError(403, "forbidden", "Citizens cannot access contractor work orders.");
}
async function lockWorkOrder(client: PoolClient, workOrderId: string, user: PublicUser): Promise<Record<string, unknown>> {
  const result = await client.query(
    `SELECT wo.*, ri.incident_code, ri.title AS incident_title, ri.status AS incident_status,
            ri.authority_organization_id AS incident_authority_organization_id,
            contractor.display_name AS contractor_display_name, contractor.organization_id AS contractor_organization_id,
            contractor_org.name AS contractor_organization_name
     FROM work_orders wo
     JOIN road_incidents ri ON ri.id = wo.incident_id
     LEFT JOIN app_users contractor ON contractor.id = wo.assigned_contractor_id
     LEFT JOIN organizations contractor_org ON contractor_org.id = contractor.organization_id
     WHERE wo.id = $1 FOR UPDATE OF wo`, [workOrderId],
  );
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist.");
  // Old work orders created before Module 06 can inherit the incident's authority owner for reads.
  const scopedRow = { ...row, authority_organization_id: row.authority_organization_id ?? row.incident_authority_organization_id };
  checkWorkOrderAccess(scopedRow, user);
  return scopedRow;
}
async function requireMunicipalityOrganization(client: PoolClient, organizationId: string): Promise<void> {
  const result = await client.query<{ organization_type: string; is_active: boolean }>(
    "SELECT organization_type, is_active FROM organizations WHERE id = $1", [organizationId],
  );
  if (!result.rowCount || !result.rows[0]?.is_active || result.rows[0]?.organization_type !== "municipality") {
    throw new WorkflowError(403, "municipality_organization_required", "Authority actions require an active municipality organization.");
  }
}

export function registerWorkflowRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const requireSession = authenticate(pool, jwtSecret);

  app.get("/api/v1/workflows/board", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "contractor", "platform_admin");
    let incidents: Record<string, unknown>[] = [];
    let contractors: Record<string, unknown>[] = [];
    let municipalityOrganizations: Record<string, unknown>[] = [];
    if (user.role === "authority" || user.role === "platform_admin") {
      if (user.role === "authority") {
        const orgClient = await pool.connect();
        try { await requireMunicipalityOrganization(orgClient, requireOrganization(user)); }
        finally { orgClient.release(); }
      }
      const incidentResult = await pool.query(
        `SELECT ri.id, ri.incident_code, ri.title, ri.description, ri.severity, ri.status,
                ri.latitude, ri.longitude, ri.authority_organization_id, ri.first_observed_at,
                ri.last_observed_at, ri.verified_at, ri.resolved_at, ri.created_at, ri.updated_at,
                COUNT(s.id) FILTER (WHERE s.review_status <> 'rejected')::integer AS sighting_count,
                COUNT(s.id) FILTER (WHERE s.review_status = 'pending')::integer AS pending_sighting_count
         FROM road_incidents ri LEFT JOIN sightings s ON s.incident_id = ri.id
         WHERE ri.status NOT IN ('resolved', 'rejected')
           AND ($1::text = 'platform_admin' OR ri.authority_organization_id = $2::uuid)
         GROUP BY ri.id
         ORDER BY CASE ri.status WHEN 'candidate' THEN 0 WHEN 'reported' THEN 1 WHEN 'under_review' THEN 2 WHEN 'awaiting_verification' THEN 3 ELSE 4 END,
                  ri.last_observed_at DESC LIMIT 100`,
        [user.role, user.organizationId],
      );
      incidents = incidentResult.rows as Record<string, unknown>[];
      const contractorResult = await pool.query(
        `SELECT u.id, u.display_name, u.email, u.organization_id, o.name AS organization_name
         FROM app_users u JOIN organizations o ON o.id = u.organization_id
         WHERE u.role = 'contractor' AND u.is_active = TRUE AND o.is_active = TRUE AND o.organization_type = 'contractor'
         ORDER BY o.name, u.display_name LIMIT 250`,
      );
      contractors = contractorResult.rows as Record<string, unknown>[];
      if (user.role === "platform_admin") {
        const municipalityResult = await pool.query(
          `SELECT id, name FROM organizations WHERE organization_type='municipality' AND is_active=TRUE ORDER BY name LIMIT 250`,
        );
        municipalityOrganizations = municipalityResult.rows as Record<string, unknown>[];
      } else {
        municipalityOrganizations = [{ id: user.organizationId, name: "Your municipality" }];
      }
    }

    const workOrderParams: Array<string | number | null> = [];
    let scopeSql = "";
    if (user.role === "contractor") {
      workOrderParams.push(user.id);
      scopeSql = "AND wo.assigned_contractor_id = $1";
    } else if (user.role === "authority") {
      workOrderParams.push(user.organizationId);
      scopeSql = "AND COALESCE(wo.authority_organization_id, ri.authority_organization_id) = $1::uuid";
    }
    const workOrderResult = await pool.query(
      `SELECT wo.id, wo.work_order_code, wo.incident_id, wo.authority_organization_id,
              wo.organization_id AS contractor_organization_id, wo.assigned_contractor_id,
              wo.status, wo.priority, wo.due_at, wo.repair_submitted_at, wo.verified_at,
              wo.completion_notes, wo.repair_notes, wo.repair_evidence, wo.verification_notes,
              wo.rework_count, wo.sla_reminder_count, wo.created_at, wo.updated_at,
              ri.incident_code, ri.title AS incident_title, ri.severity AS incident_severity, ri.status AS incident_status,
              ri.latitude, ri.longitude, c.display_name AS contractor_display_name,
              co.name AS contractor_organization_name,
              (wo.due_at IS NOT NULL AND wo.due_at < now() AND wo.status NOT IN ('verified','rejected','cancelled')) AS is_overdue
       FROM work_orders wo JOIN road_incidents ri ON ri.id = wo.incident_id
       LEFT JOIN app_users c ON c.id = wo.assigned_contractor_id
       LEFT JOIN organizations co ON co.id = wo.organization_id
       WHERE TRUE ${scopeSql}
       ORDER BY CASE WHEN wo.due_at < now() AND wo.status NOT IN ('verified','rejected','cancelled') THEN 0 ELSE 1 END,
                wo.updated_at DESC LIMIT 100`,
      workOrderParams,
    );
    const notifications = await pool.query(
      `SELECT id, notification_type, entity_type, entity_id, title, message, payload, read_at, created_at
       FROM app_notifications WHERE recipient_user_id = $1 ORDER BY created_at DESC LIMIT 10`, [user.id],
    );
    res.json({ role: user.role, organizationId: user.organizationId, incidents, contractors, municipalityOrganizations,
      workOrders: workOrderResult.rows.map((row) => rowWorkOrder(row as Record<string, unknown>)),
      notifications: notifications.rows, note: "AI detections and duplicate matches are not official verification. Repair completion requires evidence and an authority decision." });
  }));

  app.post("/api/v1/incidents/:id/review", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "platform_admin");
    const incidentId = requireUuid(req.params.id, "Incident ID");
    const body = asObject(req.body);
    const action = body.action;
    if (!(["verify", "reject", "request_more_evidence"] as unknown[]).includes(action)) {
      throw new WorkflowError(400, "invalid_review_action", "action must be verify, reject, or request_more_evidence.");
    }
    const notes = body.notes === undefined ? null : asTrimmedString(body.notes, 1, 2000);
    if (body.notes !== undefined && !notes) throw new WorkflowError(400, "invalid_notes", "notes must contain 1–2000 characters when supplied.");
    const severity = body.severity;
    if (action === "verify" && (typeof severity !== "string" || !allowedSeverities.has(severity))) {
      throw new WorkflowError(400, "severity_required", "Choose an official severity: minor, moderate, or severe.");
    }
    const rejectionReason = action === "reject" ? asTrimmedString(body.rejectionReason ?? notes, 8, 2000) : null;
    if (action === "reject" && !rejectionReason) throw new WorkflowError(400, "rejection_reason_required", "Provide a rejection reason of at least 8 characters.");
    const claimedOrgId = user.role === "authority" ? requireOrganization(user)
      : typeof body.authorityOrganizationId === "string" ? requireUuid(body.authorityOrganizationId, "Authority organization ID") : null;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const incident = await lockIncidentForAuthority(client, incidentId, user);
      const currentStatus = String(incident.status);
      if (!["candidate", "reported", "under_review", "reopened"].includes(currentStatus)) {
        throw new WorkflowError(409, "incident_not_reviewable", `Incident status '${currentStatus}' cannot be reviewed with this action.`);
      }
      const reviewOrganizationId = claimedOrgId ?? incident.authority_organization_id as string | null;
      if (user.role === "platform_admin" && action !== "reject" && !reviewOrganizationId) {
        throw new WorkflowError(400, "authority_organization_required", "Choose an active municipality organization before verifying or triaging this incident.");
      }
      if (reviewOrganizationId) await requireMunicipalityOrganization(client, reviewOrganizationId);
      let newStatus: string;
      if (action === "verify") newStatus = "verified";
      else if (action === "reject") newStatus = "rejected";
      else newStatus = "under_review";
      const result = await client.query(
        `UPDATE road_incidents SET status = $2,
           severity = CASE WHEN $2 = 'verified' THEN $3 ELSE severity END,
           verified_at = CASE WHEN $2 = 'verified' THEN now() ELSE verified_at END,
           severity_assessed_by = CASE WHEN $2 = 'verified' THEN $4 ELSE severity_assessed_by END,
           severity_assessed_at = CASE WHEN $2 = 'verified' THEN now() ELSE severity_assessed_at END,
           rejected_at = CASE WHEN $2 = 'rejected' THEN now() ELSE NULL END,
           rejection_reason = CASE WHEN $2 = 'rejected' THEN $5 ELSE NULL END,
           reviewed_by = $4, reviewed_at = now(), authority_notes = COALESCE($6, authority_notes),
           authority_organization_id = COALESCE(authority_organization_id, $7::uuid),
           resolved_at = CASE WHEN $2 = 'verified' THEN NULL ELSE resolved_at END,
           updated_at = now()
         WHERE id = $1 RETURNING id, incident_code, title, severity, status, authority_organization_id, reviewed_by, reviewed_at, verified_at, rejected_at`,
        [incidentId, newStatus, action === "verify" ? severity : null, user.id, rejectionReason, notes, reviewOrganizationId],
      );
      await writeAudit(client, user, "road_incident", incidentId, `incident.${String(action)}`, {
        previousStatus: currentStatus, newStatus, severity: action === "verify" ? severity : null,
        notes, rejectionReason,
      }, reviewOrganizationId ?? user.organizationId);
      if (incident.created_by && action !== "verify") {
        await notifyUser(client, String(incident.created_by), reviewOrganizationId, "incident_reviewed", "road_incident", incidentId,
          action === "reject" ? "Road hazard report rejected" : "More evidence requested",
          action === "reject" ? `The report was rejected after authority review: ${rejectionReason}` : `The report needs further review. ${notes ?? "Please wait for an authority update."}`,
          { incidentCode: incident.incident_code, action });
      }
      if (action === "verify") await notifyReporters(client, incidentId, "Your report was verified", `${String(incident.incident_code ?? "The incident")} was reviewed and confirmed as a road hazard. A repair will be scheduled.`);
      await client.query("COMMIT");
      res.json({ incident: result.rows[0], message: action === "verify"
        ? "Incident verified by an authorized reviewer. Severity was set by that reviewer, not inferred by the model."
        : action === "reject" ? "Incident rejected and the reason was recorded." : "Incident moved to authority review; it has not been marked verified." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.post("/api/v1/incidents/:id/reopen", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "platform_admin");
    const incidentId = requireUuid(req.params.id, "Incident ID");
    const body = asObject(req.body);
    const reason = asTrimmedString(body.reason, 8, 2000);
    if (!reason) throw new WorkflowError(400, "reopen_reason_required", "Provide a reason of at least 8 characters explaining why the resolved hazard needs another repair cycle.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const incident = await lockIncidentForAuthority(client, incidentId, user);
      if (incident.status !== "resolved") throw new WorkflowError(409, "incident_not_resolved", "Only a resolved incident can be reopened for another repair cycle.");
      const orgId = user.role === "authority" ? requireOrganization(user) : incident.authority_organization_id as string | null;
      if (orgId) await requireMunicipalityOrganization(client, orgId);
      const updated = await client.query(
        `UPDATE road_incidents SET status='reopened', resolved_at=NULL, reviewed_by=$2, reviewed_at=now(),
           authority_organization_id=COALESCE(authority_organization_id,$3::uuid),
           authority_notes=concat_ws(E'\n', NULLIF(authority_notes,''), $4), updated_at=now()
         WHERE id=$1 RETURNING id, incident_code, title, status, severity, authority_organization_id, reviewed_at`,
        [incidentId, user.id, orgId, `Reopened: ${reason}`],
      );
      await writeAudit(client, user, "road_incident", incidentId, "incident.reopened", { reason }, orgId);
      if (incident.created_by) await notifyUser(client, String(incident.created_by), orgId, "incident_reviewed", "road_incident", incidentId,
        "Road hazard reopened", `The previously resolved road hazard has been reopened for another repair cycle: ${reason}`, { action: "reopened", incidentCode: incident.incident_code });
      await client.query("COMMIT");
      res.json({ incident: updated.rows[0], message: "Incident reopened. An authorized reviewer can now assign a new repair work order." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.post("/api/v1/incidents/:id/sightings/:sightingId/review", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "platform_admin");
    const incidentId = requireUuid(req.params.id, "Incident ID");
    const sightingId = requireUuid(req.params.sightingId, "Sighting ID");
    const body = asObject(req.body);
    const status = body.status;
    if (!(["accepted", "rejected", "duplicate"] as unknown[]).includes(status)) {
      throw new WorkflowError(400, "invalid_sighting_review", "status must be accepted, rejected, or duplicate.");
    }
    const note = asTrimmedString(body.note ?? "Reviewed by authority.", 1, 2000);
    if (!note) throw new WorkflowError(400, "invalid_note", "Review note must contain 1–2000 characters.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const incident = await lockIncidentForAuthority(client, incidentId, user);
      const orgId = user.role === "authority" ? requireOrganization(user) : (incident.authority_organization_id as string | null);
      if (orgId) await requireMunicipalityOrganization(client, orgId);
      const updated = await client.query(
        `UPDATE sightings SET review_status = $3, reviewed_by = $4, reviewed_at = now(), review_note = $5
         WHERE id = $1 AND incident_id = $2 AND review_status = 'pending'
         RETURNING id, incident_id, review_status, reviewed_by, reviewed_at, review_note`,
        [sightingId, incidentId, status, user.id, note],
      );
      if (!updated.rowCount) throw new WorkflowError(404, "pending_sighting_not_found", "The sighting is not linked to this incident or is no longer pending review.");
      await client.query("UPDATE road_incidents SET authority_organization_id = COALESCE(authority_organization_id, $2::uuid), updated_at = now() WHERE id = $1", [incidentId, orgId]);
      await writeAudit(client, user, "sighting", sightingId, `sighting.${String(status)}`, { incidentId, note }, orgId);
      await client.query("COMMIT");
      res.json({ sighting: updated.rows[0], message: "Sighting review recorded. The original evidence and matching history remain preserved." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.post("/api/v1/incidents/:id/work-orders", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "platform_admin");
    const incidentId = requireUuid(req.params.id, "Incident ID");
    const body = asObject(req.body);
    const contractorUserId = requireUuid(body.contractorUserId, "Contractor user ID");
    const priority = body.priority === undefined ? "normal" : body.priority;
    if (typeof priority !== "string" || !allowedPriorities.has(priority)) throw new WorkflowError(400, "invalid_priority", "priority must be low, normal, high, or urgent.");
    const dueAtValue = body.dueAt;
    let dueAt: string | null = null;
    if (dueAtValue !== undefined && dueAtValue !== null && dueAtValue !== "") {
      if (typeof dueAtValue !== "string" || !Number.isFinite(new Date(dueAtValue).getTime())) throw new WorkflowError(400, "invalid_due_date", "dueAt must be a valid ISO date string.");
      const parsed = new Date(dueAtValue);
      if (parsed.getTime() <= Date.now() || parsed.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) throw new WorkflowError(400, "invalid_due_date", "Due date must be in the future and within one year.");
      dueAt = parsed.toISOString();
    }
    const notes = body.notes === undefined ? null : asTrimmedString(body.notes, 1, 2000);
    if (body.notes !== undefined && !notes) throw new WorkflowError(400, "invalid_notes", "notes must contain 1–2000 characters when supplied.");
    const adminOrgId = user.role === "platform_admin" && typeof body.authorityOrganizationId === "string"
      ? requireUuid(body.authorityOrganizationId, "Authority organization ID") : null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const incident = await lockIncidentForAuthority(client, incidentId, user);
      if (incident.status !== "verified" && incident.status !== "reopened") throw new WorkflowError(409, "incident_not_verified", "Only a verified or reopened incident can receive a repair work order.");
      const contractorResult = await client.query(
        `SELECT u.id, u.organization_id, u.display_name, o.name AS organization_name
         FROM app_users u JOIN organizations o ON o.id = u.organization_id
         WHERE u.id = $1 AND u.role = 'contractor' AND u.is_active = TRUE
           AND o.is_active = TRUE AND o.organization_type = 'contractor' FOR SHARE OF u, o`, [contractorUserId],
      );
      const contractor = contractorResult.rows[0] as Record<string, unknown> | undefined;
      if (!contractor) throw new WorkflowError(400, "invalid_contractor", "Choose an active contractor user from an active contractor organization.");
      const existing = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM work_orders WHERE incident_id = $1 AND status NOT IN ('verified','rejected','cancelled') FOR UPDATE`, [incidentId],
      );
      if (existing.rowCount) throw new WorkflowError(409, "active_work_order_exists", "This incident already has an active work order. Review that order before creating another.");
      const authorityOrgId = user.role === "authority" ? requireOrganization(user)
        : adminOrgId ?? incident.authority_organization_id as string | null;
      if (!authorityOrgId) throw new WorkflowError(400, "authority_organization_required", "Select an active municipality organization for this work order.");
      await requireMunicipalityOrganization(client, authorityOrgId);
      const idResult = await client.query<{ id: string }>("SELECT gen_random_uuid()::text AS id");
      const workOrderId = idResult.rows[0]!.id;
      const code = `WO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${workOrderId.slice(0, 8).toUpperCase()}`;
      const inserted = await client.query(
        `INSERT INTO work_orders (
           id, work_order_code, incident_id, organization_id, authority_organization_id,
           assigned_contractor_id, assigned_by, status, priority, due_at, completion_notes, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'assigned',$8,$9,$10,$7)
         RETURNING id, work_order_code, incident_id, authority_organization_id, organization_id AS contractor_organization_id,
                   assigned_contractor_id, status, priority, due_at, created_at, updated_at`,
        [workOrderId, code, incidentId, contractor.organization_id, authorityOrgId, contractorUserId, user.id, priority, dueAt, notes],
      );
      await client.query("UPDATE road_incidents SET status='assigned', authority_organization_id=COALESCE(authority_organization_id,$2::uuid), updated_at=now() WHERE id=$1", [incidentId, authorityOrgId]);
      await notifyUser(client, contractorUserId, contractor.organization_id as string, "work_order_assigned", "work_order", workOrderId,
        "New road repair work order", `${code} has been assigned to you. Review the scope and accept it to begin.`, { workOrderCode: code, incidentId, priority });
      await notifyReporters(client, incidentId, "Repair scheduled", "A repair crew has been assigned to the pothole you reported.");
      await writeAudit(client, user, "work_order", workOrderId, "work_order.assigned", {
        incidentId, contractorUserId, contractorOrganizationId: contractor.organization_id, priority, dueAt,
      }, authorityOrgId);
      await writeAudit(client, user, "road_incident", incidentId, "incident.assigned", { workOrderId, workOrderCode: code }, authorityOrgId);
      await client.query("COMMIT");
      res.status(201).json({ workOrder: inserted.rows[0], message: "Work order assigned. The contractor must accept it and submit repair evidence; an authority must verify completion." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get("/api/v1/work-orders", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "contractor", "platform_admin");
    const limit = boundedInteger(req.query.limit, 50, 1, 100);
    const offset = boundedInteger(req.query.offset, 0, 0, 100000);
    const params: Array<string | number | null> = [];
    let scope = "";
    if (user.role === "contractor") { params.push(user.id); scope = "AND wo.assigned_contractor_id = $1::uuid"; }
    if (user.role === "authority") { params.push(requireOrganization(user)); scope = "AND COALESCE(wo.authority_organization_id, ri.authority_organization_id) = $1::uuid"; }
    const limitIndex = params.length + 1;
    params.push(limit, offset);
    const result = await pool.query(
      `SELECT wo.id, wo.work_order_code, wo.incident_id, wo.authority_organization_id,
              wo.organization_id AS contractor_organization_id, wo.assigned_contractor_id,
              wo.status, wo.priority, wo.due_at, wo.repair_submitted_at, wo.verified_at,
              wo.repair_notes, wo.repair_evidence, wo.verification_notes, wo.rework_count,
              wo.sla_reminder_count, wo.created_at, wo.updated_at,
              ri.incident_code, ri.title AS incident_title, ri.severity AS incident_severity, ri.status AS incident_status,
              ri.latitude, ri.longitude, c.display_name AS contractor_display_name, co.name AS contractor_organization_name,
              (wo.due_at IS NOT NULL AND wo.due_at < now() AND wo.status NOT IN ('verified','rejected','cancelled')) AS is_overdue
       FROM work_orders wo JOIN road_incidents ri ON ri.id=wo.incident_id
       LEFT JOIN app_users c ON c.id=wo.assigned_contractor_id LEFT JOIN organizations co ON co.id=wo.organization_id
       WHERE TRUE ${scope} ORDER BY wo.updated_at DESC LIMIT $${limitIndex} OFFSET $${limitIndex + 1}`,
      params,
    );
    res.json({ items: result.rows.map((row) => rowWorkOrder(row as Record<string, unknown>)), pagination: { limit, offset, count: result.rows.length } });
  }));

  app.get("/api/v1/work-orders/:id", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const workOrderId = requireUuid(req.params.id, "Work order ID");
    const result = await pool.query(
      `SELECT wo.*, ri.incident_code, ri.title AS incident_title, ri.status AS incident_status,
              ri.authority_organization_id AS incident_authority_organization_id,
              c.display_name AS contractor_display_name, co.name AS contractor_organization_name
       FROM work_orders wo JOIN road_incidents ri ON ri.id=wo.incident_id
       LEFT JOIN app_users c ON c.id=wo.assigned_contractor_id LEFT JOIN organizations co ON co.id=wo.organization_id
       WHERE wo.id=$1`, [workOrderId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist.");
    checkWorkOrderAccess({ ...row, authority_organization_id: row.authority_organization_id ?? row.incident_authority_organization_id }, user);
    res.json({ workOrder: rowWorkOrder(row), isOverdue: isOverdue(row.due_at as string | Date | null, row.status as WorkOrderStatus) });
  }));

  app.post("/api/v1/work-orders/:id/evidence", requireSession, repairEvidenceLimiter, upload.single("file"), asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "contractor");
    const workOrderId = requireUuid(req.params.id, "Work order ID");
    const file = req.file;
    if (!file) throw new WorkflowError(400, "repair_evidence_required", "Attach one image in the multipart field named 'file'.");
    const type = checkImageFile(file);
    const name = `${randomUUID()}${type.extension}`;
    const root = path.resolve(process.env.EVIDENCE_STORAGE_PATH ?? path.resolve(process.cwd(), "data/evidence"));
    const repairDir = path.join(root, "repairs");
    const finalPath = path.join(repairDir, name);
    const digest = createHash("sha256").update(file.buffer).digest("hex");
    const evidenceId = randomUUID();
    let written = false;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const row = await lockWorkOrder(client, workOrderId, user);
      if (row.assigned_contractor_id !== user.id) throw new WorkflowError(403, "contractor_assignment_mismatch", "Only the assigned contractor may upload repair evidence.");
      if (row.status !== "in_progress" && row.status !== "rework_required") throw new WorkflowError(409, "work_not_in_progress", "Repair evidence can be uploaded only while work is in progress or rework is required.");
      await mkdir(repairDir, { recursive: true });
      await writeFile(finalPath, file.buffer, { flag: "wx", mode: 0o600 });
      written = true;
      const existingEvidence = Array.isArray(row.repair_evidence) ? row.repair_evidence as Array<Record<string, unknown>> : [];
      if (existingEvidence.length >= 10) throw new WorkflowError(413, "repair_evidence_limit", "A work order can contain at most 10 repair evidence images.");
      const metadata = {
        id: evidenceId, workOrderId, storageKey: `repairs/${name}`, mimeType: type.mimeType,
        sizeBytes: file.size, sha256: digest, originalFilename: file.originalname.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 180),
        uploadedBy: user.id, uploadedAt: new Date().toISOString(),
      };
      const newEvidence = [...existingEvidence, metadata];
      await client.query("UPDATE work_orders SET repair_evidence=$2::jsonb, version=version+1, updated_at=now() WHERE id=$1", [workOrderId, JSON.stringify(newEvidence)]);
      await writeAudit(client, user, "work_order", workOrderId, "repair_evidence.uploaded", { evidenceId, sha256: digest, mimeType: type.mimeType, sizeBytes: file.size }, row.authority_organization_id as string | null);
      await client.query("COMMIT");
      res.status(201).json({ evidence: { id: evidenceId, mimeType: type.mimeType, sizeBytes: file.size, sha256: digest, originalFilename: metadata.originalFilename, uploadedAt: metadata.uploadedAt, downloadUrl: `/api/v1/work-orders/${workOrderId}/evidence/${evidenceId}` }, message: "Repair image stored. The assigned authority still needs to review it." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (written) await unlink(finalPath).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get("/api/v1/work-orders/:id/evidence/:evidenceId", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const workOrderId = requireUuid(req.params.id, "Work order ID");
    const evidenceId = requireUuid(req.params.evidenceId, "Evidence ID");
    const result = await pool.query(
      `SELECT wo.*, ri.authority_organization_id AS incident_authority_organization_id
       FROM work_orders wo JOIN road_incidents ri ON ri.id=wo.incident_id WHERE wo.id=$1`, [workOrderId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist.");
    checkWorkOrderAccess({ ...row, authority_organization_id: row.authority_organization_id ?? row.incident_authority_organization_id }, user);
    const evidence = Array.isArray(row.repair_evidence) ? row.repair_evidence as Array<Record<string, unknown>> : [];
    const item = evidence.find((entry) => entry.id === evidenceId);
    if (!item || typeof item.storageKey !== "string" || !/^repairs\/[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(item.storageKey)) {
      throw new WorkflowError(404, "repair_evidence_not_found", "The repair evidence does not exist or is not accessible.");
    }
    const root = path.resolve(process.env.EVIDENCE_STORAGE_PATH ?? path.resolve(process.cwd(), "data/evidence"));
    const filePath = path.resolve(root, item.storageKey);
    if (!filePath.startsWith(`${path.resolve(root)}${path.sep}`)) throw new WorkflowError(404, "repair_evidence_not_found", "The repair evidence does not exist.");
    let buffer: Buffer;
    try { buffer = await readFile(filePath); }
    catch { throw new WorkflowError(404, "repair_evidence_missing", "The database references evidence whose file is missing from local storage."); }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(String(item.mimeType ?? "application/octet-stream")).send(buffer);
  }));

  app.post("/api/v1/work-orders/:id/action", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const workOrderId = requireUuid(req.params.id, "Work order ID");
    const body = asObject(req.body);
    const action = body.action;
    if (!(["accept", "start", "submit_repair", "verify", "request_rework", "cancel"] as unknown[]).includes(action)) {
      throw new WorkflowError(400, "invalid_work_order_action", "action must be accept, start, submit_repair, verify, request_rework, or cancel.");
    }
    const notes = body.notes === undefined ? null : asTrimmedString(body.notes, 1, 2000);
    if (body.notes !== undefined && !notes) throw new WorkflowError(400, "invalid_notes", "notes must contain 1–2000 characters when supplied.");
    if (["submit_repair", "verify", "request_rework", "cancel"].includes(String(action)) && (!notes || notes.length < (action === "submit_repair" ? 20 : 8))) {
      throw new WorkflowError(400, "workflow_notes_required", action === "submit_repair"
        ? "Provide repair notes of at least 20 characters before submitting completion." : "Provide a note of at least 8 characters for this workflow action.");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const row = await lockWorkOrder(client, workOrderId, user);
      if (user.role === "contractor" && row.assigned_contractor_id !== user.id) throw new WorkflowError(403, "contractor_assignment_mismatch", "Only the assigned contractor may change this work order.");
      if ((action === "verify" || action === "request_rework" || action === "cancel") && user.role !== "authority" && user.role !== "platform_admin") {
        throw new WorkflowError(403, "authority_action_required", "Only the assigned authority or a platform administrator may perform this action.");
      }
      const decision = decideWorkOrderTransition(row.status as WorkOrderStatus, action as WorkOrderAction, user.role);
      if (!decision.allowed) throw new WorkflowError(409, "invalid_work_order_transition", decision.reason);
      const evidence = Array.isArray(row.repair_evidence) ? row.repair_evidence : [];
      if (action === "submit_repair" && evidence.length === 0) throw new WorkflowError(409, "repair_evidence_required", "Upload at least one repair image before submitting completion for authority verification.");
      if (action === "verify" && evidence.length === 0) throw new WorkflowError(409, "repair_evidence_required", "Repair verification requires at least one stored repair evidence image.");
      const authorityOrgId = (row.authority_organization_id as string | null) ?? (row.incident_authority_organization_id as string | null);
      if ((action === "verify" || action === "request_rework" || action === "cancel") && user.role === "authority") {
        if (!authorityOrgId || authorityOrgId !== requireOrganization(user)) throw new WorkflowError(403, "organization_scope_denied", "Only the work order's assigned authority organization can verify or change this order.");
      }
      const update = await client.query(
        `UPDATE work_orders SET status=$2,
           accepted_at=CASE WHEN $2='accepted' THEN now() ELSE accepted_at END,
           started_at=CASE WHEN $2='in_progress' THEN now() ELSE started_at END,
           repair_submitted_at=CASE WHEN $2='repair_submitted' THEN now() ELSE repair_submitted_at END,
           verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END,
           repair_notes=CASE WHEN $3='submit_repair' THEN $4 ELSE repair_notes END,
           verification_notes=CASE WHEN $3 IN ('verify','request_rework','cancel') THEN $4 ELSE verification_notes END,
           rework_requested_at=CASE WHEN $2='rework_required' THEN now() ELSE rework_requested_at END,
           rework_count=CASE WHEN $2='rework_required' THEN rework_count+1 ELSE rework_count END,
           sla_reminder_sent_at=CASE WHEN $2 IN ('verified','cancelled') THEN sla_reminder_sent_at ELSE NULL END,
           version=version+1, updated_at=now()
         WHERE id=$1 RETURNING id, work_order_code, incident_id, status, priority, due_at, accepted_at, started_at,
                       repair_submitted_at, verified_at, repair_notes, verification_notes, rework_count, updated_at`,
        [workOrderId, decision.nextStatus, action, notes],
      );
      if (action === "start") await client.query("UPDATE road_incidents SET status='in_progress', updated_at=now() WHERE id=$1 AND status IN ('assigned','verified','reopened')", [row.incident_id]);
      if (action === "submit_repair") await client.query("UPDATE road_incidents SET status='awaiting_verification', updated_at=now() WHERE id=$1 AND status IN ('in_progress','assigned')", [row.incident_id]);
      if (action === "verify") await client.query("UPDATE road_incidents SET status='resolved', resolved_at=now(), updated_at=now() WHERE id=$1", [row.incident_id]);
      if (action === "request_rework") await client.query("UPDATE road_incidents SET status='in_progress', resolved_at=NULL, updated_at=now() WHERE id=$1", [row.incident_id]);
      if (action === "cancel") await client.query("UPDATE road_incidents SET status='verified', resolved_at=NULL, updated_at=now() WHERE id=$1 AND status IN ('assigned', 'in_progress', 'awaiting_verification')", [row.incident_id]);

      const nextStatus = decision.nextStatus;
      await writeAudit(client, user, "work_order", workOrderId, `work_order.${String(action)}`, {
        previousStatus: row.status, nextStatus, note: notes, version: Number(row.version ?? 1) + 1,
      }, authorityOrgId);
      if (action === "accept") await notifyOrganization(client, authorityOrgId, "work_order_accepted", "work_order", workOrderId, "Contractor accepted work order", `${String(row.work_order_code)} was accepted by the assigned contractor.`, { workOrderCode: row.work_order_code });
      if (action === "start") await notifyReporters(client, String(row.incident_id), "Repair in progress", "Work has started on the pothole you reported.");
      if (action === "verify") await notifyReporters(client, String(row.incident_id), "Solved: pothole repaired", "The repair was verified by the municipality. Thank you for reporting it.");
      if (action === "start") await notifyOrganization(client, authorityOrgId, "work_started", "work_order", workOrderId, "Road repair started", `${String(row.work_order_code)} is now in progress.`, { workOrderCode: row.work_order_code });
      if (action === "submit_repair") await notifyOrganization(client, authorityOrgId, "repair_submitted", "work_order", workOrderId, "Repair ready for verification", `${String(row.work_order_code)} has repair notes and evidence ready for authority review.`, { workOrderCode: row.work_order_code });
      if (action === "verify" && row.assigned_contractor_id) await notifyUser(client, String(row.assigned_contractor_id), row.organization_id as string | null, "repair_verified", "work_order", workOrderId, "Repair verified", `${String(row.work_order_code)} was verified by the assigned authority.`, { workOrderCode: row.work_order_code });
      if (action === "request_rework" && row.assigned_contractor_id) await notifyUser(client, String(row.assigned_contractor_id), row.organization_id as string | null, "rework_requested", "work_order", workOrderId, "Changes requested for repair", `${String(row.work_order_code)} requires further work: ${notes}`, { workOrderCode: row.work_order_code });
      if (action === "cancel" && row.assigned_contractor_id) await notifyUser(client, String(row.assigned_contractor_id), row.organization_id as string | null, "work_order_cancelled", "work_order", workOrderId, "Work order cancelled", `${String(row.work_order_code)} was cancelled: ${notes}`, { workOrderCode: row.work_order_code });
      await client.query("COMMIT");
      res.json({ workOrder: update.rows[0], message: `Work order moved to '${nextStatus}'. All changes were recorded in the audit trail.` });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get("/api/v1/incidents/:id/audit", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "authority", "platform_admin");
    const incidentId = requireUuid(req.params.id, "Incident ID");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const incident = await lockIncidentForAuthority(client, incidentId, user);
      await client.query("COMMIT");
      const orgId = incident.authority_organization_id as string | null;
      const result = await pool.query(
        `SELECT ae.id, ae.entity_type, ae.entity_id, ae.action, ae.details, ae.occurred_at,
                u.display_name AS actor_display_name, u.role AS actor_role
         FROM audit_events ae LEFT JOIN app_users u ON u.id=ae.actor_id
         WHERE (ae.entity_type='road_incident' AND ae.entity_id=$1)
            OR ae.entity_id IN (SELECT id FROM work_orders WHERE incident_id=$1)
            OR ae.entity_id IN (SELECT id FROM sightings WHERE incident_id=$1)
         ORDER BY ae.occurred_at DESC LIMIT 200`, [incidentId],
      );
      res.json({ incidentId, authorityOrganizationId: orgId, items: result.rows });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));

  app.get("/api/v1/work-orders/:id/audit", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const workOrderId = requireUuid(req.params.id, "Work order ID");
    const check = await pool.query(
      `SELECT wo.*, ri.authority_organization_id AS incident_authority_organization_id
       FROM work_orders wo JOIN road_incidents ri ON ri.id=wo.incident_id WHERE wo.id=$1`, [workOrderId],
    );
    const row = check.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new WorkflowError(404, "work_order_not_found", "The work order does not exist.");
    checkWorkOrderAccess({ ...row, authority_organization_id: row.authority_organization_id ?? row.incident_authority_organization_id }, user);
    const result = await pool.query(
      `SELECT ae.id, ae.entity_type, ae.entity_id, ae.action, ae.details, ae.occurred_at,
              u.display_name AS actor_display_name, u.role AS actor_role
       FROM audit_events ae LEFT JOIN app_users u ON u.id=ae.actor_id
       WHERE ae.entity_type='work_order' AND ae.entity_id=$1 ORDER BY ae.occurred_at DESC LIMIT 100`, [workOrderId],
    );
    res.json({ workOrderId, items: result.rows });
  }));

  app.get("/api/v1/notifications", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const limit = boundedInteger(req.query.limit, 30, 1, 100);
    const result = await pool.query(
      `SELECT id, notification_type, entity_type, entity_id, title, message, payload, read_at, created_at
       FROM app_notifications WHERE recipient_user_id=$1 ORDER BY created_at DESC LIMIT $2`, [user.id, limit],
    );
    const count = await pool.query<{ unread: string }>("SELECT count(*)::text AS unread FROM app_notifications WHERE recipient_user_id=$1 AND read_at IS NULL", [user.id]);
    res.json({ items: result.rows, unreadCount: Number(count.rows[0]?.unread ?? 0) });
  }));

  app.post("/api/v1/notifications/:id/read", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    const notificationId = requireUuid(req.params.id, "Notification ID");
    const result = await pool.query(
      `UPDATE app_notifications SET read_at=COALESCE(read_at, now()) WHERE id=$1 AND recipient_user_id=$2
       RETURNING id, read_at`, [notificationId, user.id],
    );
    if (!result.rowCount) throw new WorkflowError(404, "notification_not_found", "The notification does not exist for this account.");
    res.json({ notification: result.rows[0] });
  }));

  /** Admin-triggered, idempotent SLA scan. Schedule this endpoint externally in a later deployment module. */
  app.post("/api/v1/platform/sla-scan", requireSession, asyncRoute(async (req, res) => {
    const user = requireUser(req);
    requireRoles(user, "platform_admin");
    const body = asObject(req.body);
    const limit = boundedInteger(body.limit, 100, 1, 500);
    const client = await pool.connect();
    let reminded = 0;
    try {
      await client.query("BEGIN");
      const due = await client.query(
        `SELECT wo.id, wo.work_order_code, wo.incident_id, wo.assigned_contractor_id,
                wo.organization_id AS contractor_organization_id, wo.authority_organization_id,
                wo.due_at, wo.status, ri.title AS incident_title
         FROM work_orders wo JOIN road_incidents ri ON ri.id=wo.incident_id
         WHERE wo.due_at < now() AND wo.status NOT IN ('verified','rejected','cancelled')
           AND (wo.sla_reminder_sent_at IS NULL OR wo.sla_reminder_sent_at < now() - interval '24 hours')
         ORDER BY wo.due_at ASC LIMIT $1 FOR UPDATE OF wo SKIP LOCKED`, [limit],
      );
      for (const row of due.rows as Array<Record<string, unknown>>) {
        const message = `${String(row.work_order_code)} is past its due date (${new Date(String(row.due_at)).toISOString()}). Current workflow status: ${String(row.status)}.`;
        if (row.assigned_contractor_id) await notifyUser(client, String(row.assigned_contractor_id), row.contractor_organization_id as string | null,
          "sla_reminder", "work_order", String(row.id), "Road repair is overdue", message, { workOrderCode: row.work_order_code, dueAt: row.due_at, status: row.status });
        await notifyOrganization(client, row.authority_organization_id as string | null, "sla_reminder", "work_order", String(row.id), "Overdue road repair", message, { workOrderCode: row.work_order_code, dueAt: row.due_at, status: row.status });
        await client.query("UPDATE work_orders SET sla_reminder_sent_at=now(), sla_reminder_count=sla_reminder_count+1, updated_at=now() WHERE id=$1", [row.id]);
        await writeAudit(client, user, "work_order", String(row.id), "work_order.sla_reminder_sent", { dueAt: row.due_at, status: row.status, scanBatchLimit: limit }, row.authority_organization_id as string | null);
        reminded += 1;
      }
      await client.query("COMMIT");
      res.json({ status: "completed", scanned: due.rowCount ?? 0, remindersSent: reminded, repeatIntervalHours: 24,
        note: "The scan creates notifications and audit events. It does not overwrite the work-order status." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));
}
