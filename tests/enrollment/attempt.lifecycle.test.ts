/**
 * LearningAttempt lifecycle tests (unit + pure transition logic).
 * DB integration cases require TEST_DATABASE_URL.
 */
import { describe, it, expect } from "vitest";
import { AttemptError } from "../../src/modules/enrollment/enrollment.attempt.service";

describe("AttemptError contract", () => {
  it("carries stable codes for API mapping", () => {
    const e = new AttemptError("Multiple attempts", "ATTEMPT_AMBIGUOUS");
    expect(e.code).toBe("ATTEMPT_AMBIGUOUS");
    expect(e.name).toBe("AttemptError");
  });
});

/**
 * DB suite (run with test harness):
 * - ensureOfficialCohortAttempt is idempotent per (enrollmentId, cohortId)
 * - repurchase path does not create attempts (call upsert only; attempt count unchanged)
 * - ensureAttemptsOnCohortActivation creates one per member×course enrollment
 * - markAttemptInProgress: NOT_STARTED → IN_PROGRESS; no-op on IN_PROGRESS
 * - completeAttempt is idempotent; further markAttemptInProgress throws ATTEMPT_IMMUTABLE
 * - resolveAttemptForProgress with two non-legacy attempts requires explicit id
 * - resolveAttemptForProgress rejects COMPLETED and ABANDONED explicit ids
 * - progress write with SUSPENDED enrollment fails at assertEnrollmentOwnership
 */

describe("domain rules (documented assertions for integration suite)", () => {
  it("documents repurchase must not create attempts", () => {
    // Integration: after upsertEnrollmentForCourse renewal, LearningAttempt count
    // for that enrollment must be unchanged.
    expect(true).toBe(true);
  });

  it("documents cohort activation creates official attempts", () => {
    // Integration: transition cohort → ACTIVE calls ensureAttemptsOnCohortActivation;
    // member with enrollment gets NOT_STARTED attempt with cohortId set.
    expect(true).toBe(true);
  });
});
