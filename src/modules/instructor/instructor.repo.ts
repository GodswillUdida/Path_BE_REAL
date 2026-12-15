import type { PrismaClient, Prisma, LiveSessionStatus } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

const courseSummarySelect = {
  id: true,
  title: true,
  slug: true,
  code: true,
  description: true,
  thumbnail: true,
  level: true,
  status: true,
  totalDurationSeconds: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CourseSelect;

const cohortSummarySelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  centre: true,
  status: true,
  startsAt: true,
  endsAt: true,
  completionPolicy: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { members: true, courses: true } },
  courses: {
    select: {
      course: { select: { id: true, title: true, code: true, status: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.CohortSelect;

export async function findProfile(db: Db, userId: string) {
  return db.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, name: true, email: true, phone: true, profileImage: true, role: true, createdAt: true },
  });
}

export async function updateProfile(
  db: Db,
  userId: string,
  data: { name?: string | null; phone?: string | null; profileImage?: string | null },
) {
  return db.user.update({
    where: { id: userId },
    data,
    select: { id: true, name: true, email: true, phone: true, profileImage: true, role: true, updatedAt: true },
  });
}

export async function listAssignedCourses(
  db: Db,
  userId: string,
  q: { skip: number; take: number; search?: string },
) {
  const where: Prisma.CourseWhereInput = {
    deletedAt: null,
    AND: [
      { OR: [
        { instructorId: userId },
        { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } } },
      ] },
      ...(q.search ? [{ OR: [
        { title: { contains: q.search, mode: "insensitive" as const } },
        { code: { contains: q.search, mode: "insensitive" as const } },
      ] }] : []),
    ],
  };
  const [rows, total] = await Promise.all([
    db.course.findMany({ where, select: courseSummarySelect, orderBy: { title: "asc" }, skip: q.skip, take: q.take }),
    db.course.count({ where }),
  ]);
  return { rows, total };
}

export async function findAssignedCourse(db: Db, userId: string, courseId: string) {
  return db.course.findFirst({
    where: { id: courseId, deletedAt: null, OR: [
      { instructorId: userId },
      { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } } },
    ] },
    select: {
      ...courseSummarySelect,
      modules: {
        where: { deletedAt: null },
        select: {
          id: true,
          title: true,
          position: true,
          totalDurationSeconds: true,
          topics: {
            where: { deletedAt: null },
            select: { id: true, title: true, position: true, durationSeconds: true },
            orderBy: { position: "asc" },
          },
        },
        orderBy: { position: "asc" },
      },
      _count: { select: { enrollments: true, cohortCourses: true } },
    },
  });
}

export async function listAssignedCohorts(
  db: Db,
  userId: string,
  q: { skip: number; take: number; search?: string },
) {
  const where: Prisma.CohortWhereInput = {
    deletedAt: null,
    instructors: { some: { userId } },
    ...(q.search ? { OR: [
      { name: { contains: q.search, mode: "insensitive" } },
      { centre: { contains: q.search, mode: "insensitive" } },
    ] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.cohort.findMany({ where, select: cohortSummarySelect, orderBy: [{ startsAt: "desc" }, { name: "asc" }], skip: q.skip, take: q.take }),
    db.cohort.count({ where }),
  ]);
  return { rows, total };
}

export async function findAssignedCohort(db: Db, userId: string, cohortId: string) {
  return db.cohort.findFirst({
    where: { id: cohortId, deletedAt: null, instructors: { some: { userId } } },
    select: {
      ...cohortSummarySelect,
      instructors: { select: { user: { select: { id: true, name: true, profileImage: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
}

export async function listCohortStudents(
  db: Db,
  userId: string,
  cohortId: string,
  q: { skip: number; take: number; search?: string; status?: "ACTIVE" | "SUSPENDED" | "EXPIRED" | "COMPLETED" | "REMOVED" },
) {
  const where: Prisma.CohortMemberWhereInput = {
    cohortId,
    cohort: { deletedAt: null, instructors: { some: { userId } } },
    ...(q.status ? { status: q.status } : {}),
    ...(q.search ? { student: { user: { OR: [
      { name: { contains: q.search, mode: "insensitive" } },
      { email: { contains: q.search, mode: "insensitive" } },
    ] } } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.cohortMember.findMany({
      where,
      select: {
        id: true, status: true, source: true, joinedAt: true, leftAt: true, expiresAt: true,
        student: { select: { id: true, studentCode: true, status: true, user: { select: { id: true, name: true, email: true, phone: true, profileImage: true } } } },
      },
      orderBy: [{ joinedAt: "desc" }, { id: "desc" }],
      skip: q.skip, take: q.take,
    }),
    db.cohortMember.count({ where }),
  ]);
  return { rows, total };
}

export async function listCourseStudents(
  db: Db,
  userId: string,
  courseId: string,
  q: { skip: number; take: number; search?: string },
) {
  const where: Prisma.EnrollmentWhereInput = {
    courseId,
    course: { deletedAt: null, OR: [
      { instructorId: userId },
      { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } } },
    ] },
    AND: [
      {
        OR: [
          { course: { instructorId: userId } },
          {
            user: {
              studentProfile: {
                is: {
                  cohortMemberships: {
                    some: {
                      cohort: {
                        instructors: { some: { userId } },
                        courses: { some: { courseId } },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      ...(q.search ? [{ user: { OR: [
        { name: { contains: q.search, mode: "insensitive" as const } },
        { email: { contains: q.search, mode: "insensitive" as const } },
      ] } }] : []),
    ],
  };
  const [rows, total] = await Promise.all([
    db.enrollment.findMany({
      where,
      select: {
        id: true, status: true, source: true, startedAt: true, expiresAt: true, progressPercentage: true,
        user: { select: { id: true, name: true, email: true, phone: true, profileImage: true, studentProfile: { select: { studentCode: true, status: true } } } },
      },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      skip: q.skip, take: q.take,
    }),
    db.enrollment.count({ where }),
  ]);
  return { rows, total };
}

export async function findAssignedStudent(db: Db, instructorId: string, studentId: string) {
  return db.user.findFirst({
    where: {
      id: studentId,
      deletedAt: null,
      OR: [
        {
          studentProfile: {
            is: {
              cohortMemberships: {
                some: { cohort: { instructors: { some: { userId: instructorId } } } },
              },
            },
          },
        },
        { enrollments: { some: { course: { instructorId } } } },
      ],
    },
    select: {
      id: true, name: true, email: true, phone: true, profileImage: true, createdAt: true,
      studentProfile: { select: { id: true, studentCode: true, status: true, registrationSource: true, registeredAt: true, cohortMemberships: {
        where: { cohort: { instructors: { some: { userId: instructorId } } } },
        select: { id: true, status: true, joinedAt: true, expiresAt: true, cohort: { select: { id: true, name: true, status: true } } },
      } } },
      enrollments: {
        where: { OR: [
          { course: { instructorId } },
          { cohort: { instructors: { some: { userId: instructorId } } } },
        ] },
        select: { id: true, status: true, source: true, startedAt: true, expiresAt: true, progressPercentage: true, course: { select: { id: true, title: true, code: true } } },
      },
    },
  });
}

export async function listAssignedSessions(db: Db, userId: string, q: { skip: number; take: number; from?: Date; to?: Date; status?: LiveSessionStatus }) {
  const where: Prisma.LiveSessionWhereInput = {
    cohorts: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } },
    ...(q.status ? { status: q.status } : {}),
    ...(q.from || q.to ? { startsAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.liveSession.findMany({
      where,
      select: {
        id: true, title: true, description: true, startsAt: true, endsAt: true, provider: true, status: true,
        deliveryMode: true, attendanceEnabled: true, joinUrl: true, fallbackJoinUrl: true,
        course: { select: { id: true, title: true, code: true } },
        cohorts: { select: { cohort: { select: { id: true, name: true } } } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      skip: q.skip, take: q.take,
    }),
    db.liveSession.count({ where }),
  ]);
  return { rows, total };
}


export async function findAssignedSession(db: Db, userId: string, sessionId: string) {
  return db.liveSession.findFirst({
    where: {
      id: sessionId,
      cohorts: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } },
    },
    select: {
      id: true, title: true, description: true, startsAt: true, endsAt: true,
      provider: true, status: true, deliveryMode: true, attendanceEnabled: true,
      qrAttendanceEnabled: true, joinUrl: true, passcode: true, fallbackJoinUrl: true,
      recordingUrl: true,
      course: { select: { id: true, title: true, code: true } },
      cohorts: { select: { cohort: { select: { id: true, name: true, status: true } } } },
      _count: { select: { attendances: true } },
    },
  });
}

export async function getDashboard(db: Db, userId: string) {
  const cohortWhere: Prisma.CohortWhereInput = { deletedAt: null, instructors: { some: { userId } } };
  const [assignedCourses, assignedCohorts, activeStudents, upcomingSessions, completedSessions, pendingSessions, upcoming] = await Promise.all([
    db.course.count({ where: { deletedAt: null, OR: [
      { instructorId: userId },
      { cohortCourses: { some: { cohort: { deletedAt: null, instructors: { some: { userId } } } } } },
    ] } }),
    db.cohort.count({ where: cohortWhere }),
    db.studentProfile.count({ where: { status: "ACTIVE", cohortMemberships: { some: { status: "ACTIVE", cohort: cohortWhere } } } }),
    db.liveSession.count({ where: { cohorts: { some: { cohort: cohortWhere } }, status: { in: ["SCHEDULED", "LIVE"] }, startsAt: { gte: new Date() } } }),
    db.liveSession.count({ where: { cohorts: { some: { cohort: cohortWhere } }, status: "ENDED" } }),
    db.liveSession.count({ where: { cohorts: { some: { cohort: cohortWhere } }, status: "SCHEDULED" } }),
    db.liveSession.findMany({
      where: { cohorts: { some: { cohort: cohortWhere } }, status: { in: ["SCHEDULED", "LIVE"] }, startsAt: { gte: new Date() } },
      select: { id: true, title: true, startsAt: true, endsAt: true, status: true, deliveryMode: true, cohorts: { select: { cohort: { select: { id: true, name: true } } } } },
      orderBy: { startsAt: "asc" }, take: 5,
    }),
  ]);
  return { statistics: { assignedCourses, assignedCohorts, activeStudents, upcomingSessions, completedSessions, pendingSessions }, upcomingSessions: upcoming };
}
