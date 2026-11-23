import express from 'express';
import {
  createCompany,
  getAllCompanies,
  getCompanyById,
  updateCompany,
  deleteCompany,
  companyLogin,
  forgotCompanyPassword,
  verifyCompanyResetOTP,
  resetCompanyPassword,
  updateCompanyPassword,
  requestCompanyLoginOTP,
  companyLoginWithOTP
} from '../controllers/companyController.js';
import { isAuthenticated } from '../middlewares/authMiddleware.js';

const router = express.Router();

// Company Partner Password & OTP Login Routes
router.post('/login', companyLogin);
router.post('/login/otp/request', requestCompanyLoginOTP);
router.post('/login/otp/verify', companyLoginWithOTP);
router.post('/login-with-otp', companyLoginWithOTP);

// Company / Client Partner Password Management (Uses Platform .env Email Account)
router.post('/password/forgot', forgotCompanyPassword);
router.post('/password/verify-otp', verifyCompanyResetOTP);
router.put('/password/reset', resetCompanyPassword);
router.put('/password/update', isAuthenticated, updateCompanyPassword);

// Company CRUD Routes
router.post('/', createCompany);
router.get('/', getAllCompanies);
router.get('/:id', getCompanyById);
router.put('/:id', updateCompany);
router.delete('/:id', deleteCompany);

export default router;

