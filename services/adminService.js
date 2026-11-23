import { adminRepository } from '../repositories/adminRepository.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import { sendEmail } from '../utils/sendEmail.js';
import { sendPushNotification } from '../utils/notificationUtils.js';
import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../database/db.js';
import { getRevenueSummary } from './platformRevenueService.js';

export const adminService = {
  toggleGymVerification: async (gymId, adminPlanId) => {
    const gym = await adminRepository.findGymByIdWithOwner(gymId);
    if (!gym) throw new ErrorHandler("Gym not found", 404);

    if (!gym.isVerified) {
      if (!adminPlanId) {
        throw new ErrorHandler("Please select a plan while verifying the gym", 400);
      }

      const plan = await adminRepository.findAdminPlanById(adminPlanId);
      if (!plan || !plan.isActive) {
        throw new ErrorHandler("Selected plan is invalid or inactive", 404);
      }

      gym.isVerified = true;
      gym.isDeleted = false;
      gym.assignedPlanId = adminPlanId;
      gym.subscriptionStatus = 'pending';

      try {
        const emailContent = `
          <h2>Congratulations ${gym.owner.name}!</h2>
          <p>Your gym, <strong>${gym.name}</strong>, has been verified by the admin.</p>
          <p>To start using our portal, you need to subscribe to the assigned plan:</p>
          <ul>
            <li><strong>Plan Name:</strong> ${plan.name}</li>
            <li><strong>Price:</strong> ₹${plan.price}</li>
            <li><strong>Duration:</strong> ${plan.duration} days</li>
          </ul>
          <p>Please log in to your partner portal and complete the payment to activate your account.</p>
          <p>Stay fit,<br/>Team GymsHood</p>
        `;

        await sendEmail({
          to: gym.owner.email,
          subject: "🎉 Gym Verified - Action Required",
          message: emailContent
        });
      } catch (error) {
        console.error("Error sending verification email:", error);
      }
    } else {
      gym.isVerified = false;
    }

    await adminRepository.saveGym(gym);
    return {
      isVerified: gym.isVerified,
      isDeleted: gym.isDeleted,
      subscriptionStatus: gym.subscriptionStatus
    };
  },

  toggleGymDeletion: async (gymId) => {
    const gym = await adminRepository.findGymById(gymId);
    if (!gym) throw new ErrorHandler("Gym not found", 404);
    
    gym.isDeleted = !gym.isDeleted;
    if (gym.isDeleted) gym.isVerified = false;
    
    await adminRepository.saveGym(gym);
    return { isDeleted: gym.isDeleted, isVerified: gym.isVerified };
  },

  getUnverifiedGyms: async () => {
    return adminRepository.findAllUnverifiedGyms();
  },

  getAllGymsForAdmin: async () => {
    const gyms = await adminRepository.findAllGymsForAdmin();
    
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfCurrentYear = new Date(now.getFullYear(), 0, 1);

    const statsBreakdown = await adminRepository.getGymPlanRevenueStats(startOfToday, startOfCurrentMonth, startOfCurrentYear);

    const statsMap = statsBreakdown.reduce((acc, curr) => {
      const data = curr.get({ plain: true });
      if (data.gymId) {
        acc[data.gymId.toString()] = {
          totalRevenue: Number(data.totalRevenue) || 0,
          totalCommission: Number(data.totalCommission) || 0,
          todayRevenue: Number(data.todayRevenue) || 0,
          todayCommission: Number(data.todayCommission) || 0,
          monthRevenue: Number(data.monthRevenue) || 0,
          monthCommission: Number(data.monthCommission) || 0,
          yearRevenue: Number(data.yearRevenue) || 0,
          yearCommission: Number(data.yearCommission) || 0
        };
      }
      return acc;
    }, {});

    return gyms.map(gym => {
      const stats = statsMap[gym.id.toString()] || {
        totalRevenue: 0, totalCommission: 0, todayRevenue: 0, todayCommission: 0,
        monthRevenue: 0, monthCommission: 0, yearRevenue: 0, yearCommission: 0
      };

      return {
        ...gym.toJSON(),
        revenueBreakdown: stats,
        walletBalance: gym.owner?.walletBalance || 0
      };
    });
  },

  getGymDetailsAdmin: async (gymId) => {
    const gym = await adminRepository.findGymDetailsAdmin(gymId);
    if (!gym) throw new ErrorHandler("Gym not found", 404);

    const plans = await adminRepository.findPlansByGymId(gymId);
    const totalRevenueAggregation = await adminRepository.getTotalRevenueByGymId(gymId);
    const totalRevenue = totalRevenueAggregation.length > 0 ? (Number(totalRevenueAggregation[0].get('total')) || 0) : 0;

    const activeUsersCount = await adminRepository.countUserPlans({ gymId, isExpired: false });
    const expiredUsersCount = await adminRepository.countUserPlans({ gymId: gym.id, isExpired: true });

    const planBreakdownData = await adminRepository.getPlanBreakdownByGymId(gym.id);
    const planBreakdown = planBreakdownData.map(pb => {
      const data = pb.get({ plain: true });
      return {
        _id: data.planId,
        count: Number(data.count),
        planName: data.plan?.name,
        planType: data.plan?.planType
      };
    });

    return {
      gym,
      plans,
      totalRevenue,
      userStats: {
        active: activeUsersCount,
        expired: expiredUsersCount,
        planBreakdown
      }
    };
  },

  createAnnouncement: async (data, creatorId) => {
    const { title, message, targetType, targetGyms = [], targetUsers = [] } = data;
    if (!title || !message) throw new ErrorHandler("Title and message required", 400);

    const announcement = await adminRepository.createAnnouncement({
      title, message, createdBy: creatorId, targetType, targetGyms, targetUsers
    });

    let notificationTargetIds = [];
    try {
      if (targetType === "ALL") {
        const users = await adminRepository.findUsersForAnnouncement({ accountVerified: true });
        notificationTargetIds = users.map(u => u.id);
      } else if (targetType === "ALL_USERS") {
        const users = await adminRepository.findUsersForAnnouncement({ role: "User", accountVerified: true });
        notificationTargetIds = users.map(u => u.id);
      } else if (targetType === "ALL_GYMS") {
        const users = await adminRepository.findUsersForAnnouncement({ role: "GymOwner", accountVerified: true });
        notificationTargetIds = users.map(u => u.id);
      } else if (targetType === "SPECIFIC_GYMS") {
        const gyms = await adminRepository.findGymsForAnnouncement({ id: { [Op.in]: targetGyms } });
        notificationTargetIds = gyms.map(g => g.ownerId);
      } else if (targetType === "SPECIFIC_USERS") {
        notificationTargetIds = targetUsers;
      }

      if (notificationTargetIds.length > 0) {
        sendPushNotification(notificationTargetIds, title, message, {
          type: "ADMIN_ANNOUNCEMENT",
          announcementId: announcement.id.toString()
        });
      }
    } catch (error) {
      console.error("Error in admin announcement notification logic:", error);
    }

    return announcement;
  },

  deleteAnnouncement: async (announcementId) => {
    const announcement = await adminRepository.findAnnouncementById(announcementId);
    if (!announcement) {
      throw new ErrorHandler("Announcement not found", 404);
    }
    await adminRepository.destroyAnnouncement(announcement);
  },

  getUserAnnouncements: async (userId) => {
    const user = await adminRepository.findUserById(userId);
    const allAnnouncements = await adminRepository.findAllAnnouncements();

    let filtered = [];
    if (user.role === 'Admin') {
      filtered = allAnnouncements;
    } else if (user.role === 'GymOwner') {
      const gyms = await adminRepository.findGymsByOwnerId(userId);
      const gymIds = gyms.map(g => g.id.toString());
      filtered = allAnnouncements.filter(a => 
        a.targetType === 'ALL' || 
        a.targetType === 'ALL_GYMS' || 
        (a.targetType === 'SPECIFIC_GYMS' && Array.isArray(a.targetGyms) && a.targetGyms.some(id => gymIds.includes(id.toString())))
      );
    } else {
      const uIdStr = userId.toString();
      filtered = allAnnouncements.filter(a => 
        a.targetType === 'ALL' || 
        a.targetType === 'ALL_USERS' || 
        (a.targetType === 'SPECIFIC_USERS' && Array.isArray(a.targetUsers) && a.targetUsers.some(id => id.toString() === uIdStr))
      );
    }
    return filtered;
  },

  getUsersByQuery: async (query) => {
    const { search, role, email, phone, near } = query;
    const where = {};

    if (search) where.name = { [Op.iLike]: `%${search}%` };
    if (role) where.role = role;
    if (email) where.email = email;
    if (phone) where.phone = phone;
    
    if (near) {
      const [lat, lng, radius] = near.split(',').map(Number);
      where[Op.and] = sequelize.literal(
        `ST_DWithin(location, ST_MakePoint(${lng}, ${lat})::geography, ${radius || 5000})`
      );
    }

    return adminRepository.findUsersByQuery(where);
  },

  getGymsByQuery: async (query) => {
    const { status, search, near } = query;
    const where = { isDeleted: false };

    if (status) where.status = status;
    if (search) where.name = { [Op.iLike]: `%${search}%` };

    if (near) {
      const [lat, lng, radius] = near.split(',').map(Number);
      where[Op.and] = sequelize.literal(
        `ST_DWithin(location, ST_MakePoint(${lng}, ${lat})::geography, ${radius || 5000})`
      );
    }

    return adminRepository.findGymsByQuery(where);
  },

  getPlansByQuery: async (query) => {
    const { minValidity, maxValidity, minPrice, maxPrice, minDiscount, maxDiscount, near } = query;
    const where = { isActive: true };

    if (minValidity || maxValidity) {
      where.validity = {};
      if (minValidity) where.validity[Op.gte] = Number(minValidity);
      if (maxValidity) where.validity[Op.lte] = Number(maxValidity);
    }

    if (minPrice || maxPrice) {
      where.price = {};
      if (minPrice) where.price[Op.gte] = Number(minPrice);
      if (maxPrice) where.price[Op.lte] = Number(maxPrice);
    }

    if (minDiscount || maxDiscount) {
      where.discountPercent = {};
      if (minDiscount) where.discountPercent[Op.gte] = Number(minDiscount);
      if (maxDiscount) where.discountPercent[Op.lte] = Number(maxDiscount);
    }

    if (near) {
      const [lat, lng, radius] = near.split(',').map(Number);
      const gyms = await adminRepository.findGymsByLocation(lat, lng, radius);
      where.gymId = { [Op.in]: gyms.map(g => g.id) };
    }

    return adminRepository.findPlansByQuery(where);
  },

  updatePlanFactor: async (factor, planIds) => {
    if (!factor || factor < 1) {
      throw new ErrorHandler("Invalid factor value", 400);
    }
    if (!Array.isArray(planIds) || planIds.length === 0) {
      throw new ErrorHandler("No plan IDs provided", 400);
    }

    const [modifiedCount] = await adminRepository.updatePlanFactor(factor, planIds);
    return modifiedCount;
  },

  getAdminDashboardStats: async () => {
    const startedAt = Date.now();
    const totalGyms = await adminRepository.countGyms({ isDeleted: false }).catch(() => 0);
    const totalUsers = await adminRepository.countUsers({ role: 'User' }).catch(() => 0);
    const pendingGyms = await adminRepository.countGyms({ isVerified: false, isDeleted: false }).catch(() => 0);

    const revenueAggregation = await adminRepository.getTotalRevenueAggregation().catch(() => []);
    const legacyGymRevenue = revenueAggregation.length > 0 ? (Number(revenueAggregation[0].get('total')) || 0) : 0;

    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 11);
    twelveMonthsAgo.setDate(1);
    twelveMonthsAgo.setHours(0, 0, 0, 0);

    const monthlyRevenue = await adminRepository.getMonthlyRevenue(twelveMonthsAgo).catch(() => []);
    
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const formattedRevenueData = monthlyRevenue.map(item => {
      const data = item.get({ plain: true });
      return {
        month: monthNames[Number(data.month) - 1],
        revenue: Number(data.revenue) || 0
      };
    });

    const gymTypeDataRaw = await adminRepository.getGymTypeRevenue().catch(() => []);
    const colors = ['#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#f43f5e'];
    const formattedGymTypeData = gymTypeDataRaw.map((item, index) => {
      const type = item.get('gymType') || 'Others';
      return {
        name: type.charAt(0).toUpperCase() + type.slice(1),
        value: Number(item.get('revenue')) || 0,
        color: colors[index % colors.length]
      };
    });

    const topGymsData = await adminRepository.getTopGymsByRevenue().catch(() => []);
    const topGyms = topGymsData.map(g => {
      const data = typeof g.get === 'function' ? g.get({ plain: true }) : g;
      return {
        name: data.gym?.name,
        revenue: Number(data.totalRevenue) || 0,
        trend: "up"
      };
    });

    const [
      revenueSummary,
      companyMetaRows,
      branchMetaRows,
      userCountsRows,
      activePlanCountRows,
      companyGrowthRows,
      subscriptionRevenueRows,
      planDistRows,
      unassignedPlanRows,
      companyHighlightsRows,
      recentPaymentsRows
    ] = await Promise.all([
      getRevenueSummary(),
      sequelize.query(
        `SELECT
           COUNT(*)::int AS total_companies,
           COUNT(CASE WHEN DATE_TRUNC('month', created_date AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') THEN 1 END)::int AS new_this_month,
           COUNT(CASE WHEN auto_renew = true THEN 1 END)::int AS auto_renew_count,
           COUNT(CASE WHEN subscription_expiry_date IS NOT NULL AND subscription_expiry_date >= CURRENT_TIMESTAMP AND subscription_expiry_date <= CURRENT_TIMESTAMP + INTERVAL '30 days' THEN 1 END)::int AS renewing_30_days
         FROM client_company_master`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           COUNT(CASE WHEN status = 'active' THEN 1 END)::int AS total_branches,
           COUNT(CASE WHEN status = 'active' AND DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') THEN 1 END)::int AS new_this_month
         FROM gym_branch_master`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           (SELECT COUNT(*)::int FROM client_company_user WHERE is_active = true) AS staff_users,
           (SELECT COUNT(*)::int FROM users WHERE role = 'User' AND "isDeleted" = false) AS member_users`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT COUNT(*)::int AS active_plans_count FROM admin_plans WHERE "isActive" = true`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           TO_CHAR(m.m_start, 'Mon YY') AS month,
           (SELECT COUNT(*)::int FROM client_company_master c WHERE (c.created_date AT TIME ZONE 'Asia/Kolkata') <= (m.m_start + INTERVAL '1 month - 1 second')) AS companies,
           (SELECT COUNT(*)::int FROM gym_branch_master b WHERE b.status = 'active' AND (b.created_at AT TIME ZONE 'Asia/Kolkata') <= (m.m_start + INTERVAL '1 month - 1 second')) AS branches
         FROM generate_series(
           DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '5 months',
           DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata'),
           INTERVAL '1 month'
         ) AS m(m_start)
         ORDER BY m.m_start ASC`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           TO_CHAR(m.m_start, 'Mon YY') AS month,
           COALESCE((
             SELECT SUM(CASE WHEN pre.direction = 'credit' THEN pre.amount ELSE -pre.amount END)::float
             FROM platform_revenue_entries pre
             WHERE pre.is_voided = false
               AND DATE_TRUNC('month', pre.received_at AT TIME ZONE 'Asia/Kolkata') = m.m_start
           ), 0)::float AS collections,
           COALESCE((
             SELECT SUM(pi.total_amount)::float
             FROM platform_invoices pi
             WHERE pi.status != 'void'
               AND DATE_TRUNC('month', pi.issued_at AT TIME ZONE 'Asia/Kolkata') = m.m_start
           ), 0)::float AS billed
         FROM generate_series(
           DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '5 months',
           DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata'),
           INTERVAL '1 month'
         ) AS m(m_start)
         ORDER BY m.m_start ASC`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           ap.id,
           ap.name,
           ap.price::float AS price,
           ap.duration::int AS duration,
           COUNT(c.id)::int AS companies
         FROM admin_plans ap
         LEFT JOIN client_company_master c ON c.current_plan_id = ap.id
         WHERE ap."isActive" = true
         GROUP BY ap.id, ap.name, ap.price, ap.duration
         ORDER BY companies DESC, ap.id ASC`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT COUNT(*)::int AS unassigned_companies
         FROM client_company_master
         WHERE current_plan_id IS NULL`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           c.id,
           c.name,
           c.status,
           c.subscription_status,
           c.subscription_expiry_date,
           COALESCE(ap.name, 'No Plan') AS plan_name,
           (SELECT COUNT(*)::int FROM gym_branch_master b WHERE b.company_id = c.id AND b.status = 'active') AS branches_count,
           (SELECT COUNT(DISTINCT gu.user_id)::int FROM gym_user gu WHERE gu.gym_id = c.id AND LOWER(COALESCE(gu.status::text, 'active')) = 'active') AS members_count,
           (SELECT COUNT(*)::int FROM client_company_user cu WHERE cu.company_id = c.id AND cu.is_active = true) AS staff_count,
           COALESCE((SELECT SUM(CASE WHEN pre.direction = 'credit' THEN pre.amount ELSE -pre.amount END)::float FROM platform_revenue_entries pre WHERE pre.company_id = c.id AND pre.is_voided = false), 0)::float AS total_paid
         FROM client_company_master c
         LEFT JOIN admin_plans ap ON ap.id = c.current_plan_id
         ORDER BY total_paid DESC, c.id ASC
         LIMIT 6`,
        { type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT
           pre.id,
           pre.entry_no,
           pre.amount::float AS amount,
           pre.entry_type,
           pre.payment_mode,
           pre.received_at,
           COALESCE(c.name, 'Platform') AS company_name
         FROM platform_revenue_entries pre
         LEFT JOIN client_company_master c ON c.id = pre.company_id
         WHERE pre.is_voided = false
         ORDER BY pre.received_at DESC
         LIMIT 5`,
        { type: QueryTypes.SELECT }
      )
    ]);

    const companyMeta = companyMetaRows[0] || {};
    const branchMeta = branchMetaRows[0] || {};
    const userCounts = userCountsRows[0] || {};
    const activePlansCount = Number(activePlanCountRows[0]?.active_plans_count || 0);

    const totalCompanies = Number(revenueSummary.counts?.totalCompanies ?? companyMeta.total_companies ?? 0);
    const totalStaffUsers = Number(userCounts.staff_users || 0);
    const totalMembers = Number(userCounts.member_users || 0);
    const combinedUsers = totalStaffUsers + totalMembers;

    const paidSubscriptions = Number(revenueSummary.counts?.activePaid || 0);
    const trialSubscriptions = Number(revenueSummary.counts?.trial || 0);
    const graceSubscriptions = Number(revenueSummary.counts?.inGrace || 0);
    const expiredSubscriptions = Number(revenueSummary.counts?.expired || 0);
    const activeSubscriptionsTotal = paidSubscriptions + trialSubscriptions;
    const autoRenewCount = Number(companyMeta.auto_renew_count || 0);

    const planDistribution = planDistRows.map((p, idx) => ({
      name: p.name,
      companies: Number(p.companies || 0),
      pct: totalCompanies > 0 ? Math.round((Number(p.companies || 0) / totalCompanies) * 100) : 0,
      price: `₹${Number(p.price || 0).toLocaleString('en-IN')}/${p.duration || 30}d`,
      color: colors[idx % colors.length]
    }));

    const unassignedCount = Number(unassignedPlanRows[0]?.unassigned_companies || 0);
    if (unassignedCount > 0) {
      planDistribution.push({
        name: 'No Plan Assigned',
        companies: unassignedCount,
        pct: totalCompanies > 0 ? Math.round((unassignedCount / totalCompanies) * 100) : 0,
        price: 'Pending',
        color: '#64748b'
      });
    }

    const dbLatencyMs = Math.max(1, Date.now() - startedAt);
    const totalPlatformEarnings = Number(revenueSummary.kpis?.totalLifetimeEarnings || 0);

    return {
      totalGyms,
      totalUsers,
      totalRevenue: totalPlatformEarnings > 0 ? totalPlatformEarnings : legacyGymRevenue,
      pendingGyms,
      revenueData: formattedRevenueData,
      gymTypeData: formattedGymTypeData,
      topGyms,
      platform: {
        companies: {
          total: totalCompanies,
          active: paidSubscriptions,
          trial: trialSubscriptions,
          grace: graceSubscriptions,
          expired: expiredSubscriptions,
          pendingPayment: Number(revenueSummary.counts?.pendingPayment || 0),
          suspended: Number(revenueSummary.counts?.suspended || 0),
          newThisMonth: Number(companyMeta.new_this_month || 0),
          unassignedCount
        },
        branches: {
          total: Number(branchMeta.total_branches || 0),
          newThisMonth: Number(branchMeta.new_this_month || 0)
        },
        users: {
          total: combinedUsers,
          staff: totalStaffUsers,
          members: totalMembers
        },
        subscriptions: {
          activeTotal: activeSubscriptionsTotal,
          paid: paidSubscriptions,
          trial: trialSubscriptions,
          grace: graceSubscriptions,
          expired: expiredSubscriptions,
          expiring7Days: Number(revenueSummary.counts?.expiring7Days || 0),
          expiring15Days: Number(revenueSummary.counts?.expiring15Days || 0),
          renewing30Days: Number(companyMeta.renewing_30_days || 0),
          autoRenewPct: totalCompanies > 0 ? Math.round((autoRenewCount / totalCompanies) * 100) : 0,
          retentionPct:
            activeSubscriptionsTotal + expiredSubscriptions > 0
              ? Math.round((activeSubscriptionsTotal / (activeSubscriptionsTotal + expiredSubscriptions)) * 100)
              : 0
        },
        revenue: {
          totalEarnings: totalPlatformEarnings,
          thisMonth: Number(revenueSummary.kpis?.thisMonthRevenue || 0),
          lastMonth: Number(revenueSummary.kpis?.lastMonthRevenue || 0),
          today: Number(revenueSummary.kpis?.todayRevenue || 0),
          momGrowthPct: Number(revenueSummary.kpis?.momGrowthPercent || 0),
          mrr: Number(revenueSummary.kpis?.mrr || 0),
          arr: Number(revenueSummary.kpis?.projectedArr || 0),
          pendingDues: Number(revenueSummary.kpis?.pendingDues || 0),
          unpaidInvoicesCount: Number(revenueSummary.kpis?.unpaidInvoicesCount || 0)
        },
        companyGrowthData: companyGrowthRows.map((r) => ({
          month: r.month,
          companies: Number(r.companies || 0),
          branches: Number(r.branches || 0)
        })),
        subscriptionRevenueData: subscriptionRevenueRows.map((r) => ({
          month: r.month,
          collections: Number(r.collections || 0),
          billed: Number(r.billed || 0)
        })),
        subscriptionPlanData: planDistribution,
        companyHighlights: companyHighlightsRows.map((c) => ({
          id: c.id,
          name: c.name,
          planName: c.plan_name,
          subscriptionStatus: c.subscription_status,
          expiryDate: c.subscription_expiry_date,
          branchesCount: Number(c.branches_count || 0),
          membersCount: Number(c.members_count || 0),
          staffCount: Number(c.staff_count || 0),
          totalPaid: Number(c.total_paid || 0)
        })),
        recentPayments: recentPaymentsRows.map((p) => ({
          id: p.id,
          entryNo: p.entry_no,
          companyName: p.company_name,
          amount: Number(p.amount || 0),
          entryType: p.entry_type,
          paymentMode: p.payment_mode,
          receivedAt: p.received_at
        })),
        health: {
          status: 'Healthy',
          dbConnected: true,
          dbLatencyMs,
          activePlansCount,
          unpaidInvoicesCount: Number(revenueSummary.kpis?.unpaidInvoicesCount || 0)
        }
      }
    };
  },

  updateGymCommission: async (gymId, commissionRate) => {
    if (commissionRate === undefined || commissionRate < 0 || commissionRate > 100) {
      throw new ErrorHandler("Please provide a valid commission rate between 0 and 100", 400);
    }

    const gym = await adminRepository.findGymById(gymId);
    if (!gym) throw new ErrorHandler("Gym not found", 404);

    gym.commissionRate = commissionRate;
    await adminRepository.saveGym(gym);
    
    return gym.commissionRate;
  },

  deleteGymPermanently: async (gymId, password, adminId) => {
    if (!password) {
      throw new ErrorHandler("Please provide your admin password to confirm deletion", 400);
    }

    const adminUser = await adminRepository.findAdminUserWithPassword(adminId);
    if (!adminUser) {
      throw new ErrorHandler("Admin user not found", 404);
    }

    const isPasswordMatched = await adminUser.comparePassword(password);
    if (!isPasswordMatched) {
      throw new ErrorHandler("Incorrect admin password. Deletion aborted.", 401);
    }

    const gym = await adminRepository.findGymById(gymId);
    if (!gym) {
      throw new ErrorHandler("Gym not found", 404);
    }

    const t = await sequelize.transaction();
    try {
      await adminRepository.deleteGymPermanently(gymId, gym, t);
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  }
};
