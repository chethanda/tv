import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { authenticate, authorizeRoles } from '../../middleware/auth';
import { excelUpload } from '../../middleware/upload';
import * as importsController from './imports.controller';

const router = Router();

router.use(authenticate, authorizeRoles(UserRole.SUPER_ADMIN, UserRole.ADMIN));

router.get('/template', importsController.downloadTemplate);
router.get('/', importsController.listBatches);
router.get('/:batchId', importsController.getBatch);
router.get('/:batchId/error-report', importsController.downloadErrorReport);
router.post('/preview', excelUpload.single('file'), importsController.preview);
router.post('/:batchId/confirm', importsController.confirm);

export default router;
