// src/modules/student/student.routes.ts
import { Router } from 'express';
import { authGuard } from '../../middleware/authGuard';
import { roleGuard } from '../../middleware/roleGuard';
import { validate } from '../../utils/zodHelpers';
import { studentController } from './student.controller';
import {
  createImportBatchSchema,
  importBatchParamsSchema,
  listStudentsQuerySchema,
  registerStudentSchema,
  updateStudentStatusSchema,
} from './student.schema';

const router = Router();

router.use(authGuard);

// Learner self-standing endpoint (Rule 12: checks StudentProfile, not Role.student)
router.get('/me', studentController.getMe);

// Staff-only student management (Rule 13)
router.use(roleGuard('admin', 'superadmin'));

router.get('/', validate(listStudentsQuerySchema), studentController.list);
router.post('/', validate(registerStudentSchema), studentController.register);
router.post('/imports', validate(createImportBatchSchema), studentController.createImport);
router.get('/imports/:batchId', validate(importBatchParamsSchema), studentController.getImportBatch);
router.get('/:id', studentController.getById);
router.patch('/:id/status', validate(updateStudentStatusSchema), studentController.updateStatus);

export const studentRoutes = router;