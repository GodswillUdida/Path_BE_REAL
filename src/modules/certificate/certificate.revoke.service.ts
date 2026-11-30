import prisma from "@/lib/prisma";
import { forbidden, notFound, badRequest } from "../../utils/errors";

export async function revokeCertificateService(
  actor: { id: string; role: string },
  input: { certificateId: string; reason: string },
) {
  if (actor.role !== "admin" && actor.role !== "superadmin") {
    throw forbidden("Admin access required to revoke certificates");
  }
  if (!input.reason?.trim()) throw badRequest("reason is required");

  return prisma.$transaction(async (tx) => {
    const cert = await tx.certificate.findUnique({
      where: { id: input.certificateId },
      select: { id: true, revokedAt: true, verification: true },
    });
    if (!cert) throw notFound("Certificate not found");
    if (cert.revokedAt) {
      return { id: cert.id, alreadyRevoked: true, verification: cert.verification };
    }

    const updated = await tx.certificate.update({
      where: { id: cert.id },
      data: {
        revokedAt: new Date(),
        revocationReason: input.reason.trim(),
        revokedById: actor.id,
      },
      select: { id: true, verification: true, revokedAt: true },
    });

    await tx.adminAuditLog.create({
      data: {
        adminId: actor.id,
        action: "CERTIFICATE_REVOKED",
        targetType: "Certificate",
        targetId: cert.id,
        metadata: {
          reason: input.reason,
          verification: cert.verification,
        },
      },
    });

    return { id: updated.id, alreadyRevoked: false, verification: updated.verification, revokedAt: updated.revokedAt };
  });
}

/** Public verification: fails when revoked. */
export async function verifyCertificatePublic(verification: string) {
  const cert = await prisma.certificate.findUnique({
    where: { verification },
    select: {
      id: true,
      issuedAt: true,
      courseTitleAtIssuance: true,
      url: true,
      revokedAt: true,
      enrollment: {
        select: {
          user: { select: { name: true } },
          course: { select: { title: true, code: true } },
        },
      },
    },
  });
  if (!cert) return { valid: false as const, reason: "NOT_FOUND" };
  if (cert.revokedAt) return { valid: false as const, reason: "REVOKED" };
  return {
    valid: true as const,
    issuedAt: cert.issuedAt,
    courseTitle: cert.courseTitleAtIssuance,
    learnerName: cert.enrollment.user.name,
    courseCode: cert.enrollment.course.code,
    url: cert.url,
  };
}
