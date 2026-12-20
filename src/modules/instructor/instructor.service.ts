import { forbidden, notFound } from "@/utils/errors";
import * as repo from "./instructor.repo";
import type { ListQuery, ListCohortStudentsQuery, ListSessionsQuery, UpdateProfileInput } from "./instructor.schema";

type Actor = { id: string; role: string };

function dataScope(actor: Actor): "all" | "assigned" {
  return actor.role === "admin" || actor.role === "superadmin" ? "all" : "assigned";
}

function pageMeta(page: number, limit: number, total: number) {
  const pages = Math.ceil(total / limit);
  return { page, limit, total, pages, hasMore: page < pages };
}

export async function getProfile(actor: Actor) {
  const profile = await repo.findProfile(actor.id);
  if (!profile) throw notFound("Profile not found");
  return profile;
}

export async function updateProfile(actor: Actor, input: UpdateProfileInput) {
  await getProfile(actor);
  return repo.updateProfile(actor.id, input);
}

export async function getAssignments(actor: Actor) {
  const [courses, cohorts] = await Promise.all([
    repo.listAssignedCourses(actor.id, { skip: 0, take: 100 }, dataScope(actor)),
    repo.listAssignedCohorts(actor.id, { skip: 0, take: 100 }, dataScope(actor)),
  ]);
  return { courses: courses.rows, cohorts: cohorts.rows };
}

export async function listCourses(actor: Actor, query: ListQuery) {
  const result = await repo.listAssignedCourses(actor.id, {
    skip: (query.page - 1) * query.limit, take: query.limit, search: query.search,
  }, dataScope(actor));
  return { data: result.rows, meta: pageMeta(query.page, query.limit, result.total) };
}

export async function getCourse(actor: Actor, courseId: string) {
  const course = await repo.findAssignedCourse(actor.id, courseId, dataScope(actor));
  if (!course) throw notFound("Course not found");
  return course;
}

export async function listCourseStudents(actor: Actor, courseId: string, query: ListQuery) {
  const course = await repo.findAssignedCourse(actor.id, courseId, dataScope(actor));
  if (!course) throw notFound("Course not found");
  const result = await repo.listCourseStudents(actor.id, courseId, {
    skip: (query.page - 1) * query.limit, take: query.limit, search: query.search,
  }, dataScope(actor));
  return { data: result.rows, meta: pageMeta(query.page, query.limit, result.total) };
}

export async function listCohorts(actor: Actor, query: ListQuery) {
  const result = await repo.listAssignedCohorts(actor.id, {
    skip: (query.page - 1) * query.limit, take: query.limit, search: query.search,
  }, dataScope(actor));
  return { data: result.rows, meta: pageMeta(query.page, query.limit, result.total) };
}

export async function getCohort(actor: Actor, cohortId: string) {
  const cohort = await repo.findAssignedCohort(actor.id, cohortId, dataScope(actor));
  if (!cohort) throw notFound("Cohort not found");
  return cohort;
}

export async function listCohortStudents(actor: Actor, cohortId: string, query: ListCohortStudentsQuery) {
  const cohort = await repo.findAssignedCohort(actor.id, cohortId, dataScope(actor));
  if (!cohort) throw notFound("Cohort not found");
  const result = await repo.listCohortStudents(actor.id, cohortId, {
    skip: (query.page - 1) * query.limit, take: query.limit, search: query.search, status: query.status,
  }, dataScope(actor));
  return { data: result.rows, meta: pageMeta(query.page, query.limit, result.total) };
}

export async function getStudent(actor: Actor, studentId: string) {
  const student = await repo.findAssignedStudent(actor.id, studentId, dataScope(actor));
  if (!student) throw notFound("Student not found");
  return student;
}

export async function listSessions(actor: Actor, query: ListSessionsQuery) {
  const result = await repo.listAssignedSessions(actor.id, {
    skip: (query.page - 1) * query.limit, take: query.limit,
    from: query.from, to: query.to, status: query.status,
  }, dataScope(actor));
  return { data: result.rows, meta: pageMeta(query.page, query.limit, result.total) };
}

export async function getSession(actor: Actor, sessionId: string) {
  const session = await repo.findAssignedSession(actor.id, sessionId, dataScope(actor));
  if (!session) throw notFound("Live session not found");
  return session;
}

export async function getDashboard(actor: Actor) {
  return repo.getDashboard(actor.id, dataScope(actor));
}
