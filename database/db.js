import { Sequelize } from 'sequelize';
import dotenv from 'dotenv';
dotenv.config({ path: './config/config.env' });

const dbName = process.env.PG_DATABASE || process.env.DB_NAME || 'gymhood';
const dbUser = process.env.PG_USER || process.env.DB_USER || 'postgres';
const dbPassword = process.env.PG_PASSWORD || process.env.DB_PASSWORD || 'postgres';
const dbHost = process.env.PG_HOST || process.env.DB_HOST || 'localhost';
const dbPort = parseInt(process.env.PG_PORT || process.env.DB_PORT || '5432', 10);

import { recordSequelizeQuery, getCurrentRequestId } from '../middlewares/apiLogger.js';

export const sequelize = new Sequelize(dbName, dbUser, dbPassword, {
  host: dbHost,
  port: dbPort,
  dialect: 'postgres',
  benchmark: true,
  logging: (sql, timing) => {
    // Record query in the active request's log trace
    const currentReqId = getCurrentRequestId();
    if (currentReqId) {
      recordSequelizeQuery(currentReqId, {
        sql,
        duration: typeof timing === 'number' ? timing : 0
      });
    }

    if (process.env.NODE_ENV === 'development' && (process.env.ENABLE_LOG === 'true' || process.env.API_LOGGER_ENABLED === 'true')) {
      const timingStr = typeof timing === 'number' ? ` \x1b[33m[${timing}ms]\x1b[0m` : '';
      console.log(`\x1b[90m[SQL]${timingStr}\x1b[0m \x1b[36m${sql}\x1b[0m`);
    }
  },
  pool: {
    max: 20,
    min: 0,
    acquire: 30000,
    idle: 10000
  },
  define: {
    timestamps: true,
    underscored: false
  }
});

export const connectDB = async () => {
  try {
    await sequelize.authenticate();
    console.log('PostgreSQL Connection has been established successfully.');
    // Enable PostGIS extension if needed
    try {
      await sequelize.query('CREATE EXTENSION IF NOT EXISTS postgis;');
    } catch (extErr) {
      console.warn('PostGIS extension check/creation warning:', extErr.message);
    }
    // Sync Rights-based tables, AdminUser table, and ClientCompanyMaster
    try {
      const { UserGroup, UserGroupRight, UserMasterRight, UserBranchRight } = await import('../models/rights_schema.js');
      const { AdminUser } = await import('../models/admin_user_schema.js');
      const { ClientCompanyMaster } = await import('../models/client_company_schema.js');
      const {
        ClientCompanyUserGroup,
        ClientCompanyUser,
        ClientCompanyUserGroupPermission,
        ClientCompanyUserPermission
      } = await import('../models/client_hierarchy_schema.js');

      await UserGroup.sync({ alter: true });
      await UserGroupRight.sync({ alter: true });
      await UserMasterRight.sync({ alter: true });
      await UserBranchRight.sync({ alter: true });
      await AdminUser.sync({ alter: true });
      await ClientCompanyMaster.sync({ alter: true });

      // Sync Client Company Hierarchy Tables
      await ClientCompanyUserGroup.sync({ alter: true });
      await ClientCompanyUser.sync({ alter: true });
      await ClientCompanyUserGroupPermission.sync({ alter: true });
      await ClientCompanyUserPermission.sync({ alter: true });

      // Sync Global Menu Master
      const { GlobalMenuMaster } = await import('../models/global_menu_schema.js');
      await GlobalMenuMaster.sync({ alter: true });

      // Ensure multi-branch schema & constraints exist before syncing AttendanceSettings
      try {
        const fs = await import('fs');
        const path = await import('path');
        const multiBranchMigrationPath = path.resolve('database/migrations/20261121_multi_branch_and_branch_permissions.sql');
        if (fs.existsSync(multiBranchMigrationPath)) {
          const mbSql = fs.readFileSync(multiBranchMigrationPath, 'utf8');
          await sequelize.query(mbSql);
        }
      } catch (mbSyncErr) {
        console.warn('Multi-branch migration warning:', mbSyncErr.message);
      }

      // Sync Attendance Settings and History tables
      try {
        await sequelize.query(
          'ALTER TABLE attendance_settings ADD COLUMN IF NOT EXISTS show_member_profile_on_checkin BOOLEAN NOT NULL DEFAULT false;'
        );
      } catch (colErr) {
        console.warn('AttendanceSettings column migration warning:', colErr.message);
      }
      const { AttendanceSettings, AttendanceSettingsHistory } = await import('../models/schema.js');
      await AttendanceSettings.sync({ alter: true });
      await AttendanceSettingsHistory.sync({ alter: true });

      // Sync Standard Workout Module Tables & Triggers
      try {
        const {
          ExerciseMaster,
          WorkoutMaster,
          WorkoutSchedule,
          WorkoutExercise,
          MemberWorkoutAssignment,
          MemberWorkoutCustomization,
          MemberWorkoutProgress,
          ExerciseReplacementRequest
        } = await import('../models/workout_schema.js');

        await ExerciseMaster.sync({ alter: true });
        await WorkoutMaster.sync({ alter: true });
        await WorkoutSchedule.sync({ alter: true });
        await WorkoutExercise.sync({ alter: true });
        await MemberWorkoutAssignment.sync({ alter: true });
        await MemberWorkoutCustomization.sync({ alter: true });
        await MemberWorkoutProgress.sync({ alter: true });
        await ExerciseReplacementRequest.sync({ alter: true });

        // Auto-run trigger migration script if exists
        const fs = await import('fs');
        const path = await import('path');
        const workoutMigrationPath = path.resolve('database/migrations/20261031_create_standard_workout_system.sql');
        if (fs.existsSync(workoutMigrationPath)) {
          const workoutSql = fs.readFileSync(workoutMigrationPath, 'utf8');
          await sequelize.query(workoutSql);
        }
      } catch (workoutSyncErr) {
        console.warn('Workout module table sync warning:', workoutSyncErr.message);
      }

      // Sync Financial & Accounting Module Tables
      try {
        const {
          FinancialAccountGroup,
          FinancialAccount,
          FinancialJournalEntry,
          FinancialJournalLine,
          FinancialExpenseCategory,
          FinancialExpense,
          FinancialDailyClosing,
          FinancialReportSchedule,
          FinancialGeneratedReport,
          FinancialSavedReport,
          FinancialReportExecution,
          FinancialTaxMaster,
          MembershipPlanChange
        } = await import('../models/financial_management_schema.js');

        await FinancialAccountGroup.sync({ alter: true });
        await FinancialAccount.sync({ alter: true });
        await FinancialJournalEntry.sync({ alter: true });
        await FinancialJournalLine.sync({ alter: true });
        await FinancialExpenseCategory.sync({ alter: true });
        await FinancialExpense.sync({ alter: true });
        await FinancialDailyClosing.sync({ alter: true });
        await FinancialReportSchedule.sync({ alter: true });
        await FinancialGeneratedReport.sync({ alter: true });
        await FinancialSavedReport.sync({ alter: true });
        await FinancialReportExecution.sync({ alter: true });

        const fs = await import('fs');
        const path = await import('path');
        const taxAndPlanMigrationPath = path.resolve('database/migrations/20261120_create_tax_master_and_plan_changes.sql');
        if (fs.existsSync(taxAndPlanMigrationPath)) {
          const migrationSql = fs.readFileSync(taxAndPlanMigrationPath, 'utf8');
          await sequelize.query(migrationSql);
        } else {
          await FinancialTaxMaster.sync({ alter: true });
          await MembershipPlanChange.sync({ alter: true });
        }
      } catch (finSyncErr) {
        console.warn('Financial module table sync warning:', finSyncErr.message);
      }

      // Auto-deploy Attendance Report Postgres Function
      try {
        const fs = await import('fs');
        const path = await import('path');
        const sqlPath = path.resolve('database/get_attendance_report_data.sql');
        if (fs.existsSync(sqlPath)) {
          const sql = fs.readFileSync(sqlPath, 'utf8');
          await sequelize.query(sql);
        }

        const appSqlPath = path.resolve('database/get_user_app_attendance_data.sql');
        if (fs.existsSync(appSqlPath)) {
          const appSql = fs.readFileSync(appSqlPath, 'utf8');
          await sequelize.query(appSql);
        }

        const memberDashSqlPath = path.resolve('database/get_member_dashboard_data.sql');
        if (fs.existsSync(memberDashSqlPath)) {
          const dashSql = fs.readFileSync(memberDashSqlPath, 'utf8');
          await sequelize.query(dashSql);
        }
      } catch (funcErr) {
        console.warn('Attendance report function sync warning:', funcErr.message);
      }
    } catch (syncErr) {
      console.warn('Hierarchy & Rights table sync warning:', syncErr.message);
    }

    if (process.env.DB_AUTO_SYNC === 'true') {
      await sequelize.sync({ alter: true });
      console.log('All PostgreSQL tables synced successfully via auto-sync.');
    } else {
      console.log('PostgreSQL schema managed via versioned database migrations.');
    }
  } catch (error) {
    console.error('Unable to connect to the PostgreSQL database:', error);
    process.exit(1);
  }
};
