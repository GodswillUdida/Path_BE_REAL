// src/modules/student/student.import.worker.ts
import { ImportStatus, Prisma, StudentRegistrationSource } from '@prisma/client';
import { createWorker } from '../../lib/queues/create-worker';
import { prisma } from '../../lib/prisma';
import { csvStudentRowSchema } from './student.schema';
import { studentService } from './student.service';
import { STUDENT_IMPORT_QUEUE, StudentImportJobData } from './student.import.queue';

const MAX_STORED_ERRORS = 500;

interface ImportErrorEntry {
  row: number;
  email: string | null;
  code: string;
  message: string;
}

function parseCsvLines(raw: string): Array<Record<string, string>> {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.trim());
    return headers.reduce<Record<string, string>>((acc, key, idx) => {
      acc[key] = cols[idx] ?? '';
      return acc;
    }, {});
  });
}

export const studentImportWorker = createWorker<StudentImportJobData>(
  STUDENT_IMPORT_QUEUE,
  async (job) => {
    const { batchId } = job.data;

    // Claim idempotently so duplicate deliveries cannot double-run
    const claimed = await prisma.studentImportBatch.updateMany({
      where: { id: batchId, status: ImportStatus.QUEUED },
      data: { status: ImportStatus.PROCESSING, startedAt: new Date() },
    });
    if (claimed.count === 0) return;

    const batch = await prisma.studentImportBatch.findUnique({ where: { id: batchId } });
    if (!batch) return;

    try {
      const res = await fetch(batch.fileUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch CSV (${res.status})`);
      }
      const csvText = await res.text();
      const rows = parseCsvLines(csvText);
      const options = (batch.options ?? {}) as { cohortId?: string | null };

      let successRows = 0;
      let failedRows = 0;
      const errors: ImportErrorEntry[] = [];

      for (let i = 0; i < rows.length; i++) {
        const rowNumber = i + 2; // 1-indexed + header
        const parsed = csvStudentRowSchema.safeParse(rows[i]);
        if (!parsed.success) {
          failedRows++;
          if (errors.length < MAX_STORED_ERRORS) {
            errors.push({
              row: rowNumber,
              email: rows[i].email ?? null,
              code: 'VALIDATION_ERROR',
              message: parsed.error.issues.map((x) => x.message).join('; '),
            });
          }
          continue;
        }

        try {
          await studentService.registerStudent(batch.uploadedById, {
            email: parsed.data.email,
            name: parsed.data.name,
            phone: parsed.data.phone || undefined,
            studentCode: parsed.data.studentCode || undefined,
            cohortId: options.cohortId ?? undefined,
            source: StudentRegistrationSource.CSV_IMPORT,
            importBatchId: batch.id,
          });
          successRows++;
        } catch (err) {
          failedRows++;
          if (errors.length < MAX_STORED_ERRORS) {
            errors.push({
              row: rowNumber,
              email: parsed.data.email,
              code: 'REGISTER_FAILED',
              message: err instanceof Error ? err.message : 'Unknown error',
            });
          }
        }
      }

      const finalStatus =
        failedRows === 0
          ? ImportStatus.COMPLETED
          : successRows > 0
            ? ImportStatus.COMPLETED_WITH_ERRORS
            : ImportStatus.FAILED;

      await prisma.studentImportBatch.update({
        where: { id: batch.id },
        data: {
          status: finalStatus,
          totalRows: rows.length,
          successRows,
          failedRows,
          errors: errors.map((error): Prisma.InputJsonObject => ({
            row: error.row,
            email: error.email,
            code: error.code,
            message: error.message,
          })),
          completedAt: new Date(),
        },
      });
    } catch (err) {
      await prisma.studentImportBatch.update({
        where: { id: batch.id },
        data: {
          status: ImportStatus.FAILED,
          errors: [
            {
              row: 0,
              email: null,
              code: 'BATCH_FAILED',
              message: err instanceof Error ? err.message : 'Batch failed',
            },
          ],
          completedAt: new Date(),
        },
      });
      throw err;
    }
  },
);