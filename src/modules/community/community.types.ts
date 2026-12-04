/**
 * Shared community domain types.
 * Membership and authorization outcomes used by announcements, live sessions, chat.
 */

export type CommunityAction =
  | "READ"
  | "CONTENT_READ"
  | "PARTICIPATE"
  | "POST"
  | "MODERATE"
  | "MANAGE";

export type CommunityActor = {
  id: string;
  role: string;
};

export type MembershipSnapshot = {
  userId: string;
  cohortId: string;
  memberStatus: string | null;
  memberExpiresAt: Date | null;
  chatMutedUntil: Date | null;
  profileStatus: string | null;
  isInstructor: boolean;
  cohortStatus: string;
  completionPolicy: string;
  cohortEndsAt: Date | null;
  cohortDeletedAt: Date | null;
};

export type AccessDecision = {
  allowed: boolean;
  reason?: string;
  readOnly?: boolean;
  canPost?: boolean;
  canModerate?: boolean;
  canManage?: boolean;
};

export type EligibleRecipient = {
  userId: string;
  email: string | null;
};
