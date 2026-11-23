import express from 'express';
import {
  clientCompanyUserLogin,
  getClientMyProfile,
  getAllClientUserGroups,
  getClientUserGroupById,
  createClientUserGroup,
  updateClientUserGroup,
  deleteClientUserGroup,
  getClientGroupRightsMatrix,
  saveClientGroupRights,
  createClientUser,
  getClientCompanyUsers,
  getClientCompanyUserById,
  updateClientUser,
  deleteClientUser,
  getClientUserRightsMatrix,
  saveClientUserRights,
  removeClientUserRight
} from '../controllers/clientHierarchyController.js';
import {
  listBranches,
  getBranchById,
  createBranch,
  updateBranch,
  toggleBranchStatus,
  setMainBranch,
  deleteBranch,
  switchActiveBranch,
  getUserBranches,
  saveUserBranches,
  getUserBranchRightsMatrix,
  saveUserBranchRights,
  resetUserBranchRights,
  copyUserBranchRights
} from '../controllers/branchController.js';
import { isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight } from '../middlewares/authMiddleware.js';
import { enforcePlanQuota } from '../middlewares/planAccessMiddleware.js';

const router = express.Router();

// 1. Client Company Authentication & Profile
router.post('/login', clientCompanyUserLogin);
router.get('/me', isAuthenticated, isClientUser, getClientMyProfile);

// 2. Client Company User Group Management (/groups)
router.get('/groups', isAuthenticated, isClientUser, isSubscriptionActive, getAllClientUserGroups);
router.post('/groups', isAuthenticated, isClientUser, isSubscriptionActive, createClientUserGroup);
router.get('/groups/:id', isAuthenticated, isClientUser, isSubscriptionActive, getClientUserGroupById);
router.put('/groups/:id', isAuthenticated, isClientUser, isSubscriptionActive, updateClientUserGroup);
router.delete('/groups/:id', isAuthenticated, isClientUser, isSubscriptionActive, deleteClientUserGroup);

// 3. Client Company Group Permissions Matrix (/groups/:groupId/rights)
router.get('/groups/:groupId/rights', isAuthenticated, isClientUser, isSubscriptionActive, getClientGroupRightsMatrix);
router.post('/groups/:groupId/rights', isAuthenticated, isClientUser, isSubscriptionActive, saveClientGroupRights);

// 4. Client Company User Management (/users)
router.get('/users', isAuthenticated, isClientUser, isSubscriptionActive, getClientCompanyUsers);
router.post('/users', isAuthenticated, isClientUser, isSubscriptionActive, enforcePlanQuota('staffUsers'), createClientUser);
router.get('/users/:id', isAuthenticated, isClientUser, isSubscriptionActive, getClientCompanyUserById);
router.put('/users/:id', isAuthenticated, isClientUser, isSubscriptionActive, updateClientUser);
router.delete('/users/:id', isAuthenticated, isClientUser, isSubscriptionActive, deleteClientUser);

// 5. Client Company User Permissions Override Matrix (/users/:userId/rights)
router.get('/users/:userId/rights', isAuthenticated, isClientUser, isSubscriptionActive, getClientUserRightsMatrix);
router.post('/users/:userId/rights', isAuthenticated, isClientUser, isSubscriptionActive, saveClientUserRights);
router.delete('/users/:userId/rights/:pageId', isAuthenticated, isClientUser, isSubscriptionActive, removeClientUserRight);

// 6. Company Branch Master (/branches)
router.get('/branches', isAuthenticated, isClientUser, listBranches);
router.post('/branches/switch', isAuthenticated, isClientUser, switchActiveBranch);
router.get('/branches/:branchId', isAuthenticated, isClientUser, getBranchById);
router.post('/branches', isAuthenticated, isClientUser, isSubscriptionActive, enforcePlanQuota('branches'), requireClientBranchRight('CLIENT_BRANCH_MASTER', 'add'), createBranch);
router.put('/branches/:branchId', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_MASTER', 'edit'), updateBranch);
router.put('/branches/:branchId/status', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_MASTER', 'edit'), toggleBranchStatus);
router.patch('/branches/:branchId/status', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_MASTER', 'edit'), toggleBranchStatus);
router.put('/branches/:branchId/set-main', isAuthenticated, isClientUser, isSubscriptionActive, setMainBranch);
router.patch('/branches/:branchId/set-main', isAuthenticated, isClientUser, isSubscriptionActive, setMainBranch);
router.delete('/branches/:branchId', isAuthenticated, isClientUser, isSubscriptionActive, deleteBranch);

// 7. User Branch Assignments & Per-Branch 5-Flag Permission Matrix
router.get('/users/:userId/branches', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'view'), getUserBranches);
router.put('/users/:userId/branches', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'edit'), saveUserBranches);
router.get('/users/:userId/branches/:branchId/rights', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'view'), getUserBranchRightsMatrix);
router.post('/users/:userId/branches/:branchId/rights', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'edit'), saveUserBranchRights);
router.delete('/users/:userId/branches/:branchId/rights', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'edit'), resetUserBranchRights);
router.post('/users/:userId/branches/:branchId/rights/copy-from', isAuthenticated, isClientUser, isSubscriptionActive, requireClientBranchRight('CLIENT_BRANCH_PERMISSIONS', 'edit'), copyUserBranchRights);

export default router;

