import assert from "node:assert/strict";
import test from "node:test";
import { shouldAutoSave, type Offer, type SavedMark } from "./autosave";

const base: Offer = { detectionCount: 1, maxConfidence: 0.6, hasReceipt: true, location: { lat: 16.7, lng: 74.24 }, now: 100_000 };
const why = (o: Partial<Offer>, recent: SavedMark[] = [], min = 0.35) => { const r = shouldAutoSave({ ...base, ...o }, min, recent); return r.ok ? "ok" : r.reason; };

test("saves a confident detection with a validated location", () => assert.equal(why({}), "ok"));
test("never saves without GPS, receipt, detections or enough confidence", () => {
  assert.equal(why({ location: null }), "no_gps");
  assert.equal(why({ hasReceipt: false }), "no_receipt");
  assert.equal(why({ detectionCount: 0 }), "no_detection");
  assert.equal(why({ maxConfidence: 0.3 }), "low_confidence");
  assert.equal(why({ maxConfidence: null }), "low_confidence");
});
test("suppresses the same pothole seen in consecutive frames", () => {
  const near: SavedMark = { lat: 16.7001, lng: 74.24, at: 95_000 }; // ~11 m, 5 s ago
  assert.equal(why({}, [near]), "duplicate");
  assert.equal(why({}, [{ ...near, at: 70_000 }]), "ok"); // 30 s ago
  assert.equal(why({}, [{ lat: 16.7005, lng: 74.24, at: 95_000 }]), "ok"); // ~55 m away
});
test("caps saves per minute", () => {
  const many: SavedMark[] = Array.from({ length: 12 }, (_, i) => ({ lat: 16.8 + i * 0.01, lng: 74.3, at: 90_000 + i }));
  assert.equal(why({}, many), "rate_limited");
});
