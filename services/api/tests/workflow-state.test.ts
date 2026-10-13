import test from "node:test";
import assert from "node:assert/strict";
import { decideWorkOrderTransition, isOverdue, isTerminalWorkOrderStatus } from "../src/domain/workflow-state.js";

test("contractor state machine follows assigned -> accepted -> in_progress -> repair_submitted", () => {
  assert.deepEqual(decideWorkOrderTransition("assigned", "accept", "contractor"), { allowed: true, nextStatus: "accepted" });
  assert.deepEqual(decideWorkOrderTransition("accepted", "start", "contractor"), { allowed: true, nextStatus: "in_progress" });
  assert.deepEqual(decideWorkOrderTransition("in_progress", "submit_repair", "contractor"), { allowed: true, nextStatus: "repair_submitted" });
});

test("contractor cannot self-verify a submitted repair", () => {
  const result = decideWorkOrderTransition("repair_submitted", "verify", "contractor");
  assert.equal(result.allowed, false);
});

test("authority can request rework and contractor can resume it", () => {
  assert.deepEqual(decideWorkOrderTransition("repair_submitted", "request_rework", "authority"), { allowed: true, nextStatus: "rework_required" });
  assert.deepEqual(decideWorkOrderTransition("rework_required", "start", "contractor"), { allowed: true, nextStatus: "in_progress" });
});

test("citizens never transition work orders", () => {
  assert.equal(decideWorkOrderTransition("assigned", "accept", "citizen").allowed, false);
  assert.equal(decideWorkOrderTransition("repair_submitted", "verify", "citizen").allowed, false);
});

test("authority cannot verify before repair evidence submission", () => {
  for (const status of ["open", "assigned", "accepted", "in_progress", "rework_required"] as const) {
    assert.equal(decideWorkOrderTransition(status, "verify", "authority").allowed, false);
  }
});

test("only permitted pre-start states may be cancelled", () => {
  assert.equal(decideWorkOrderTransition("assigned", "cancel", "authority").allowed, true);
  assert.equal(decideWorkOrderTransition("in_progress", "cancel", "authority").allowed, false);
  assert.equal(decideWorkOrderTransition("repair_submitted", "cancel", "platform_admin").allowed, false);
});

test("terminal work orders are not active and due dates are interpreted conservatively", () => {
  assert.equal(isTerminalWorkOrderStatus("verified"), true);
  assert.equal(isOverdue("2020-01-01T00:00:00Z", "assigned", new Date("2020-01-02T00:00:00Z")), true);
  assert.equal(isOverdue("2020-01-01T00:00:00Z", "verified", new Date("2020-01-02T00:00:00Z")), false);
  assert.equal(isOverdue(null, "assigned"), false);
});
