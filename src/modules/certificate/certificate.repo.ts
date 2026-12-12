// certificate.repo.ts
import prisma from "@/lib/prisma";

export const CertificateRepo = {
    findByEnrollment(enrollmentId: string) {
        // An enrollment may have certificates for multiple learning attempts.
        // Preserve the legacy enrollment-level contract by returning the latest.
        return prisma.certificate.findFirst({
            where: { enrollmentId },
            orderBy: { issuedAt: "desc" },
        });
    },

    findByVerification(verification: string) {
        return prisma.certificate.findUnique({
            where: { verification },
        });
    },

    create(data: {
        enrollmentId: string;
        url: string;
        verification: string;
        courseTitleAtIssuance: string;
    }) {
        return prisma.certificate.create({
            data,
        });
    },

    getCertificates(userId: string) {
        return prisma.certificate.findMany({
            where: {
                enrollment: { userId },
            },
            include: {
                enrollment: {
                    include: {
                        course: true,
                    },
                },
            },
        });
    },

    findEnrollmentWithCourse(enrollmentId: string) {
        return prisma.enrollment.findUnique({
            where: { id: enrollmentId },
            include: {
                course: {
                    select: { title: true },
                },
                progressRecords: true,
            },
        });
    },
};