// src/modules/student/student.routes.ts
import { Router } from 'express';
import { authGuard } from '../../middleware/authGuard';
import { roleGuard } from '../../middleware/roleGuard';
import { studentController } from './student.controller';

const router = Router();

router.use(authGuard);

// Learner self-standing endpoint (Rule 12: checks StudentProfile, not Role.student)
router.get('/me', studentController.getMe);

// Staff-only student management (Rule 13)
router.use(roleGuard('admin', 'superadmin'));

router.get('/', studentController.list);
router.post('/', studentController.register);
router.post('/imports', studentController.createImport);
router.get('/imports/:batchId', studentController.getImportBatch);
router.get('/:id', studentController.getById);
router.patch('/:id/status', studentController.updateStatus);

export const studentRoutes = router;