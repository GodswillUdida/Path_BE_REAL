/**
 * Deterministic attendance duration and outcome calculation.
 * Pure functions — no I/O. Safe for unit tests and worker recalculation.
 */

import {
  ATTENDANCE_DEFAULTS,
  type AttendancePolicy,
  requiredSeconds,
} from "./attendance.policy";

export type AttendanceIntervalEvent = {
  type: "CHECK_IN" | "CHECK_OUT" | "PROVIDER_JOIN" | "PROVIDER_LEAVE";
  occurredAt: Date;
};

export type DurationResult = {
  attendedSeconds: number;
  intervals: Array<{ start: Date; end: Date; seconds: number }>;
  openInterval: boolean;
};

export type OutcomeInput = {
  sessionStartsAt: Date;
  sessionEndsAt: Date;
  attendedSeconds: number;
  firstCheckInAt: Date | null;
  lastCheckOutAt: Date | null;
  openInterval: boolean;
  excused: boolean;
  now?: Date;
  policy?: AttendancePolicy;
};

export type OutcomeResult = {
  outcome:
    | "PRESENT"
    | "LATE"
    | "LEFT_EARLY"
    | "ABSENT"
    | "EXCUSED"
    | "UNVERIFIED";
  attendedSeconds: number;
  requiredSeconds: number;
  lateBySeconds: number | null;
  leftEarlySeconds: number | null;
  qualifies: boolean;
};

const IN_TYPES = new Set(["CHECK_IN", "PROVIDER_JOIN"]);
const OUT_TYPES = new Set(["CHECK_OUT", "PROVIDER_LEAVE"]);

export function calculateAttendedDuration(
  events: AttendanceIntervalEvent[],
  clampStart: Date,
  clampEnd: Date,
): DurationResult {
  const sorted = [...events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime(),
  );

  const raw: Array<{ start: Date; end: Date }> = [];
  let open: Date | null = null;

  for (const ev of sorted) {
    if (IN_TYPES.has(ev.type)) {
      if (open === null) open = ev.occurredAt;
    } else if (OUT_TYPES.has(ev.type)) {
      if (open !== null) {
        raw.push({ start: open, end: ev.occurredAt });
        open = null;
      }
    }
  }

  let openInterval = false;
  if (open !== null) {
    raw.push({ start: open, end: clampEnd });
    openInterval = true;
  }

  const clamped = raw
    .map(({ start, end }) => {
      const s = new Date(Math.max(start.getTime(), clampStart.getTime()));
      const e = new Date(Math.min(end.getTime(), clampEnd.getTime()));
      return e > s ? { start: s, end: e } : null;
    })
    .filter((x): x is { start: Date; end: Date } => x !== null)
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  const merged: Array<{ start: Date; end: Date; seconds: number }> = [];
  for (const seg of clamped) {
    const last = merged[merged.length - 1];
    if (last && seg.start.getTime() <= last.end.getTime()) {
      if (seg.end > last.end) last.end = seg.end;
      last.seconds = Math.floor(
        (last.end.getTime() - last.start.getTime()) / 1000,
      );
    } else {
      merged.push({
        start: seg.start,
        end: seg.end,
        seconds: Math.floor((seg.end.getTime() - seg.start.getTime()) / 1000),
      });
    }
  }

  const attendedSeconds = merged.reduce((s, m) => s + m.seconds, 0);
  return { attendedSeconds, intervals: merged, openInterval };
}

export function deriveOutcome(input: OutcomeInput): OutcomeResult {
  const policy = input.policy ?? ATTENDANCE_DEFAULTS;
  const now = input.now ?? new Date();
  const sessionSeconds = Math.max(
    0,
    Math.floor(
      (input.sessionEndsAt.getTime() - input.sessionStartsAt.getTime()) / 1000,
    ),
  );
  const req = requiredSeconds(sessionSeconds, policy);

  if (input.excused) {
    return {
      outcome: "EXCUSED",
      attendedSeconds: input.attendedSeconds,
      requiredSeconds: req,
      lateBySeconds: null,
      leftEarlySeconds: null,
      qualifies: false,
    };
  }

  const graceMs = policy.missingCheckoutGraceMinutes * 60_000;
  if (
    input.openInterval &&
    now.getTime() > input.sessionEndsAt.getTime() + graceMs
  ) {
    return {
      outcome: "UNVERIFIED",
      attendedSeconds: input.attendedSeconds,
      requiredSeconds: req,
      lateBySeconds: null,
      leftEarlySeconds: null,
      qualifies: false,
    };
  }

  if (input.attendedSeconds <= 0 && !input.firstCheckInAt) {
    if (now < input.sessionEndsAt) {
      return {
        outcome: "UNVERIFIED",
        attendedSeconds: 0,
        requiredSeconds: req,
        lateBySeconds: null,
        leftEarlySeconds: null,
        qualifies: false,
      };
    }
    return {
      outcome: "ABSENT",
      attendedSeconds: 0,
      requiredSeconds: req,
      lateBySeconds: null,
      leftEarlySeconds: null,
      qualifies: false,
    };
  }

  const lateGraceMs = policy.lateGraceMinutes * 60_000;
  const earlyGraceMs = policy.earlyLeaveGraceMinutes * 60_000;

  let lateBySeconds: number | null = null;
  if (input.firstCheckInAt) {
    const lateMs =
      input.firstCheckInAt.getTime() -
      (input.sessionStartsAt.getTime() + lateGraceMs);
    if (lateMs > 0) lateBySeconds = Math.floor(lateMs / 1000);
  }

  let leftEarlySeconds: number | null = null;
  if (input.lastCheckOutAt && !input.openInterval) {
    const earlyMs =
      input.sessionEndsAt.getTime() -
      earlyGraceMs -
      input.lastCheckOutAt.getTime();
    if (earlyMs > 0) leftEarlySeconds = Math.floor(earlyMs / 1000);
  }

  const qualifies = input.attendedSeconds >= req;

  if (!qualifies) {
    if (lateBySeconds && lateBySeconds > 0) {
      return {
        outcome: "LATE",
        attendedSeconds: input.attendedSeconds,
        requiredSeconds: req,
        lateBySeconds,
        leftEarlySeconds,
        qualifies: false,
      };
    }
    if (leftEarlySeconds && leftEarlySeconds > 0) {
      return {
        outcome: "LEFT_EARLY",
        attendedSeconds: input.attendedSeconds,
        requiredSeconds: req,
        lateBySeconds,
        leftEarlySeconds,
        qualifies: false,
      };
    }
    if (input.attendedSeconds > 0) {
      return {
        outcome: "PRESENT",
        attendedSeconds: input.attendedSeconds,
        requiredSeconds: req,
        lateBySeconds,
        leftEarlySeconds,
        qualifies: false,
      };
    }
    return {
      outcome: "ABSENT",
      attendedSeconds: 0,
      requiredSeconds: req,
      lateBySeconds: null,
      leftEarlySeconds: null,
      qualifies: false,
    };
  }

  if (lateBySeconds && lateBySeconds > 0) {
    return {
      outcome: "LATE",
      attendedSeconds: input.attendedSeconds,
      requiredSeconds: req,
      lateBySeconds,
      leftEarlySeconds,
      qualifies: true,
    };
  }
  if (leftEarlySeconds && leftEarlySeconds > 0) {
    return {
      outcome: "LEFT_EARLY",
      attendedSeconds: input.attendedSeconds,
      requiredSeconds: req,
      lateBySeconds,
      leftEarlySeconds,
      qualifies: true,
    };
  }
  return {
    outcome: "PRESENT",
    attendedSeconds: input.attendedSeconds,
    requiredSeconds: req,
    lateBySeconds,
    leftEarlySeconds,
    qualifies: true,
  };
}

export function computeAttendancePercentage(
  rows: Array<{ outcome: string; qualifies?: boolean }>,
): {
  percentage: number | null;
  qualified: number;
  denominator: number;
  excused: number;
  unverified: number;
  absent: number;
  coverage: number;
  total: number;
} {
  const total = rows.length;
  let qualified = 0;
  let excused = 0;
  let unverified = 0;
  let absent = 0;
  let resolved = 0;

  for (const r of rows) {
    if (r.outcome === "EXCUSED") {
      excused += 1;
      continue;
    }
    if (r.outcome === "UNVERIFIED") {
      unverified += 1;
      continue;
    }
    resolved += 1;
    if (
      r.outcome === "PRESENT" ||
      r.outcome === "LATE" ||
      r.outcome === "LEFT_EARLY"
    ) {
      qualified += 1;
    } else if (r.outcome === "ABSENT") {
      absent += 1;
    }
  }

  const denominator = resolved;
  const percentage =
    denominator === 0
      ? null
      : Math.round((qualified / denominator) * 10000) / 100;
  const coverage =
    total === 0 ? 0 : Math.round(((total - unverified) / total) * 10000) / 100;

  return {
    percentage,
    qualified,
    denominator,
    excused,
    unverified,
    absent,
    coverage,
    total,
  };
}
