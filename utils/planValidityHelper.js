/**
 * Shared membership plan validity & pricing helpers.
 * Standardizes plan.validity (days) vs plan.duration (daily hours limit).
 */

export const round2 = (value) => {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

/**
 * Compute validity in days for a Plan record.
 * Precedence:
 * 1) plan.validity when > 0
 * 2) plan.planType mapping ('1 day'/'daily' -> 1, '7 days'/'weekly' -> 7, '15 days' -> 15,
 *    '1 month'/'monthly' -> 30, 'quarterly'/'3 months' -> 90,
 *    'half-yearly'/'6 months' -> 180, 'yearly'/'annual'/'1 year' -> 365)
 * 3) fallback -> 30 days
 */
export const calculatePlanValidityDays = (plan) => {
  if (!plan) return 30;
  if (plan.validity !== undefined && plan.validity !== null && Number(plan.validity) > 0) {
    return Math.max(1, Math.round(Number(plan.validity)));
  }

  const normalizedType = String(plan.planType || '')
    .trim()
    .toLowerCase();

  if (normalizedType === '1 day' || normalizedType === 'daily') return 1;
  if (normalizedType === '7 days' || normalizedType === 'weekly') return 7;
  if (normalizedType === '15 days' || normalizedType === 'fortnightly') return 15;
  if (normalizedType === '1 month' || normalizedType === 'monthly') return 30;
  if (normalizedType === 'quarterly' || normalizedType === '3 months') return 90;
  if (normalizedType === 'half-yearly' || normalizedType === 'half yearly' || normalizedType === '6 months') return 180;
  if (normalizedType === 'yearly' || normalizedType === 'annual' || normalizedType === '1 year') return 365;

  return 30;
};

/**
 * Compute plan net price after built-in plan discountPercent.
 */
export const calculatePlanNetPrice = (plan) => {
  if (!plan) return 0;
  const price = Math.max(0, Number(plan.price || 0));
  const discountPercent = Math.min(100, Math.max(0, Number(plan.discountPercent || 0)));
  return round2(price * (1 - discountPercent / 100));
};

/**
 * Compute remaining calendar days from maxExpiryDate relative to now,
 * capped by totalDays when totalDays > 0.
 */
export const computeRemainingDays = (maxExpiryDate, totalDays = null, now = new Date()) => {
  if (!maxExpiryDate) return 0;
  const expiry = new Date(maxExpiryDate);
  if (Number.isNaN(expiry.getTime())) return 0;
  const diffMs = expiry.getTime() - now.getTime();
  if (diffMs <= 0) return 0;
  const rawDays = Math.ceil(diffMs / 86400000);
  if (totalDays !== null && totalDays !== undefined && Number(totalDays) > 0) {
    return Math.min(Number(totalDays), rawDays);
  }
  return rawDays;
};
