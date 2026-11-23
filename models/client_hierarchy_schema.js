import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { ClientCompanyMaster } from './client_company_schema.js';

// 1. ClientCompanyMaster_User_group (client_company_user_group)
export const ClientCompanyUserGroup = sequelize.define('ClientCompanyUserGroup', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
    references: {
      model: 'client_company_master',
      key: 'id',
    },
  },
  group_name: {
    type: DataTypes.STRING(100),
    allowNull: false,
  },
  status: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
  },
  allow_ip: {
    type: DataTypes.STRING(255),
    defaultValue: '',
  },
  cr_usr: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  md_usr: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
}, {
  tableName: 'client_company_user_group',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

// 2. ClientCompanyMaster_User (client_company_user)
export const ClientCompanyUser = sequelize.define('ClientCompanyUser', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
    references: {
      model: 'client_company_master',
      key: 'id',
    },
  },
  groupId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'group_id',
    references: {
      model: 'client_company_user_group',
      key: 'id',
    },
  },
  managerId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'manager_id',
    references: {
      model: 'client_company_user',
      key: 'id',
    },
  },
  name: {
    type: DataTypes.STRING(255),
    allowNull: false,
  },
  username: {
    type: DataTypes.STRING(100),
    allowNull: true,
  },
  loginId: {
    type: DataTypes.STRING(100),
    allowNull: true,
    field: 'login_id',
  },
  email: {
    type: DataTypes.STRING(255),
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true,
    },
  },
  password: {
    type: DataTypes.STRING(255),
    allowNull: false,
  },
  phone: {
    type: DataTypes.STRING(50),
    allowNull: true,
  },
  isCompanyOwner: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'is_company_owner',
  },
  status: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    field: 'is_active',
  },
  crUsr: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'cr_usr',
  },
  mdUsr: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'md_usr',
  },
  loginOtp: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'login_otp',
  },
  loginOtpExpire: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'login_otp_expire',
  },
  resetPasswordOtp: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'reset_password_otp',
  },
  resetPasswordOtpExpire: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'reset_password_otp_expire',
  },
  resetSessionId: {
    type: DataTypes.STRING(255),
    allowNull: true,
    field: 'reset_session_id',
  },
  resetSessionExpire: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'reset_session_expire',
  },
  themeColor: {
    type: DataTypes.STRING(30),
    defaultValue: 'base',
    field: 'theme_color',
  },
  themeMode: {
    type: DataTypes.STRING(20),
    defaultValue: 'dark',
    field: 'theme_mode',
  },
}, {
  tableName: 'client_company_user',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  hooks: {
    beforeCreate: async (user) => {
      if (user.password && !user.password.startsWith('$2b$')) {
        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(user.password, salt);
      }
    },
    beforeUpdate: async (user) => {
      if (user.changed('password') && !user.password.startsWith('$2b$')) {
        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(user.password, salt);
      }
    },
  },
});

ClientCompanyUser.prototype.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

ClientCompanyUser.prototype.generateToken = function () {
  const secret = (process.env.JWT_SECRET_KEY || '').trim().replace(/^["']|["']$/g, '');
  return jwt.sign(
    {
      id: this.id,
      email: this.email,
      companyId: this.companyId,
      groupId: this.groupId,
      isCompanyOwner: this.isCompanyOwner,
      userType: 'ClientCompanyUser',
    },
    secret,
    {
      expiresIn: process.env.JWT_EXPIRE || '7d',
    }
  );
};

// 3. ClientCompanyMaster_user_group_permission (client_company_user_group_permission)
export const ClientCompanyUserGroupPermission = sequelize.define('ClientCompanyUserGroupPermission', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
    references: {
      model: 'client_company_master',
      key: 'id',
    },
  },
  groupId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'group_id',
    references: {
      model: 'client_company_user_group',
      key: 'id',
    },
  },
  pageId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'page_id',
  },
  viewRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'view_right',
  },
  addRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'add_right',
  },
  editRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'edit_right',
  },
  excelRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'excel_right',
  },
  deleteRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'delete_right',
  },
}, {
  tableName: 'client_company_user_group_permission',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

// 4. ClientCompanyMaster_user_permisison (client_company_user_permission)
export const ClientCompanyUserPermission = sequelize.define('ClientCompanyUserPermission', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
    references: {
      model: 'client_company_master',
      key: 'id',
    },
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'user_id',
    references: {
      model: 'client_company_user',
      key: 'id',
    },
  },
  pageId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'page_id',
  },
  viewRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'view_right',
  },
  addRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'add_right',
  },
  editRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'edit_right',
  },
  excelRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'excel_right',
  },
  deleteRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'delete_right',
  },
}, {
  tableName: 'client_company_user_permission',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

// 5. Client Company User <-> Branch Access (with optional per-branch group/role override)
export const ClientCompanyUserBranchAccess = sequelize.define('ClientCompanyUserBranchAccess', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'user_id',
  },
  branchId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'branch_id',
  },
  branchGroupId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'branch_group_id',
  },
  isDefault: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'is_default',
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active',
  },
  assignedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'assigned_by',
  },
}, {
  tableName: 'client_company_user_branch_access',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

// 6. Client Company User Branch-Specific Menu Permission Override (5-flag granular rights)
export const ClientCompanyUserBranchPermission = sequelize.define('ClientCompanyUserBranchPermission', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
  },
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'user_id',
  },
  branchId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'branch_id',
  },
  pageId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'page_id',
  },
  viewRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'view_right',
  },
  addRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'add_right',
  },
  editRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'edit_right',
  },
  deleteRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'delete_right',
  },
  excelRight: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    field: 'excel_right',
  },
  createdBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'created_by',
  },
  updatedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'updated_by',
  },
}, {
  tableName: 'client_company_user_branch_permission',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

// 7. Member Branch Transfer Audit History
export const MemberBranchTransfer = sequelize.define('MemberBranchTransfer', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  companyId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'company_id',
  },
  memberId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'member_id',
  },
  fromBranchId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'from_branch_id',
  },
  toBranchId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'to_branch_id',
  },
  fromPlanId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'from_plan_id',
  },
  toPlanId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'to_plan_id',
  },
  reason: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  transferredBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'transferred_by',
  },
  transferredByName: {
    type: DataTypes.STRING(150),
    allowNull: true,
    field: 'transferred_by_name',
  },
  transferredAt: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: DataTypes.NOW,
    field: 'transferred_at',
  },
}, {
  tableName: 'member_branch_transfers',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

