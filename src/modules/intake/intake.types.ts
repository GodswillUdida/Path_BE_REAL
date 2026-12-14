// Domain types for intake module
import { ApplicantStatus, StudentStatus, LearningMode } from "@prisma/client";

export interface CreateApplicantInput {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  lectureCenter?: string;
  previousCenter?: string;
  isNewStudent: boolean;
  programId: string;
  learningMode: LearningMode;
  level?: string;
  careerChallenges?: string;
  referredBy?: string;
  documents?: string[];
  papers: string[];
  employment?: {
    placeOfWork?: string;
    position?: string;
  };
  sponsor?: {
    name?: string;
    phone?: string;
    email?: string;
    location?: string;
    workplace?: string;
  };
  password?: string;
  cohortOfferId?: string;
}

export interface UpdateApplicantInput {
  fullName?: string;
  email?: string;
  phone?: string;
  address?: string;
  lectureCenter?: string;
  previousCenter?: string;
  isNewStudent?: boolean;
  programId?: string;
  learningMode?: LearningMode;
  level?: string;
  careerChallenges?: string;
  referredBy?: string;
  documents?: string[];
  papers?: string[];
  employment?: {
    placeOfWork?: string;
    position?: string;
  };
  sponsor?: {
    name?: string;
    phone?: string;
    email?: string;
    location?: string;
    workplace?: string;
  };
  cohortOfferId?: string;
}

export interface ApplicantResponse {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  address: string;
  lectureCenter: string | null;
  previousCenter: string | null;
  isNewStudent: boolean;
  level: string | null;
  careerChallenges: string | null;
  referredBy: string | null;
  documents: string[];
  status: ApplicantStatus;
  userId: string | null;
  programId: string | null;
  learningMode: LearningMode;
  program: { id: string; title: string; slug: string } | null;
  cohortOfferId: string | null;
  approvedAt: Date | null;
  autoApproved: boolean;
  createdAt: Date;
  updatedAt: Date;
  papers: Array<{
    id: string;
    paperName: string;
    courseId: string | null;
    course: { id: string; title: string; code: string } | null;
  }>;
  employment?: {
    id: string;
    placeOfWork: string | null;
    position: string | null;
  } | null;
  sponsor?: {
    id: string;
    name: string | null;
    phone: string | null;
    email: string | null;
    location: string | null;
    workplace: string | null;
  } | null;
  studentProfile?: {
    id: string;
    status: StudentStatus;
    registrationSource: string;
    userId: string;
  } | null;
}

export interface ListApplicantsQuery {
  page?: number;
  limit?: number;
  status?: ApplicantStatus;
  search?: string;
  sortBy?: "createdAt" | "fullName";
  sortOrder?: "asc" | "desc";
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: { page: number; limit: number; total: number; pages: number };
}
