/**
 * Organization attendance defaults.
 * Programme/course overrides can be layered later without changing calculation code.
 */

export const ATTENDANCE_DEFAULTS = {
  attendanceRequired: false,
  minAttendanceRatio: 0.75,
  lateGraceMinutes: 15,
  earlyLeaveGraceMinutes: 10,
  missingCheckoutGraceMinutes: 30,
  studentCorrectionWindowHours: 48,
  instructorExceptionWindowDays: 7,
  qrTokenTtlMinutes: 30,
  autoFinalizeEnabled: true,
  autoCalculateEnabled: true,
} as const;

export type AttendancePolicy = typeof ATTENDANCE_DEFAULTS;

export function resolveAttendancePolicy(
  overrides?: Partial<AttendancePolicy>,
): AttendancePolicy {
  return { ...ATTENDANCE_DEFAULTS, ...overrides };
}

export function requiredSeconds(
  sessionDurationSeconds: number,
  policy: AttendancePolicy = ATTENDANCE_DEFAULTS,
): number {
  return Math.ceil(sessionDurationSeconds * policy.minAttendanceRatio);
}
