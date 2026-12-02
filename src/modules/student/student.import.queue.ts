// src/modules/student/student.import.queue.ts

import { createQueue } from "@/lib/queues/create-queue";
import { QUEUE_NAMES } from "@/lib/queues/registry";

export const STUDENT_IMPORT_QUEUE = QUEUE_NAMES.STUDENT_IMPORT;

export interface StudentImportJobData {
  batchId: string;
}
export const studentImportQueue = createQueue<StudentImportJobData>(QUEUE_NAMES.STUDENT_IMPORT);

export async function enqueueStudentImport(batchId: string) {
  await studentImportQueue.add(
    'process-csv',
    { batchId },
    { jobId: `student-import-${batchId}` },
  );
}