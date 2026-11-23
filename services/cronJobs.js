import cron from "node-cron";
import { Op } from "sequelize";
import { UserPlan } from "../models/index.js";
import memberPlanLifecycleService from "./memberPlanLifecycleService.js";

// Cron job runs every hour to expire overdue plans and activate due scheduled plan changes
cron.schedule('0 * * * *', async () => {
  console.log('[CRON] Running hourly membership expiry & scheduled plan activation...');

  try {
    const now = new Date();
    await UserPlan.update(
      { isExpired: true },
      { where: { isExpired: false, maxExpiryDate: { [Op.lt]: now } } }
    );

    const activated = await memberPlanLifecycleService.activateDueScheduledPlans();
    if (activated.length > 0) {
      console.log(`[CRON] Activated ${activated.length} scheduled plan change(s)`);
    }
  } catch (error) {
    console.error('[CRON] Error during membership lifecycle check:', error);
  }
});
