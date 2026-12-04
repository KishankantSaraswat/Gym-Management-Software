import { sequelize } from '../database/db.js';
import paymentRepository from '../repositories/paymentRepository.js';
import * as planRepository from '../repositories/planRepository.js';
import { createRazorpayInstance } from "../config/razorpay.config.js";
import dynamicPaymentService from './dynamicPayment.service.js';
import * as paymentRepo from '../repositories/paymentGatewayRepository.js';
import { sendNotification } from './notification.service.js';
import crypto from "crypto";
import { User } from "../models/index.js";
import { sendEmail } from "../utils/sendEmail.js";

let razorpayInstance = null;
const getRazorpay = () => {
  if (!razorpayInstance) {
    razorpayInstance = createRazorpayInstance();
  }
  return razorpayInstance;
};

/**
 * Helper to compute total days and factor from a plan.
 * Follows existing convention:
 * 1) plan.validity if > 0
 * 2) planType: '1 day' -> 1, '7 days' -> 7, '15 days' -> 15, '1 month'/'monthly' -> 30
 * 3) fallback -> 1 day
 */
export const calculatePlanDurationDays = (plan) => {
  if (plan.validity && plan.validity > 0) {
    return Number(plan.validity);
  }
  const normalizedType = plan.planType ? plan.planType.trim().toLowerCase() : "";
  if (normalizedType === "1 day") return 1;
  if (normalizedType === "7 days") return 7;
  if (normalizedType === "15 days") return 15;
  if (normalizedType === "1 month" || normalizedType === "monthly") return 30;
  return 1;
};

class PaymentService {
  /**
   * 1. PURCHASE INITIATION
   * Validates membership rules:
   * - No active membership: allowed (new purchase)
   * - Active membership + same planId: allowed (renewal)
   * - Active membership + different planId: rejected
   */
  async purchasePlan(userId, planId, paymentMode) {
    const plan = await planRepository.findPlanById(planId, null, ['gym']);
    if (!plan || !plan.isActive) throw new Error("Plan not found or inactive");

    const gym = plan.gym || await planRepository.findGymById(plan.gymId);
    if (!gym) throw new Error("Gym not found");
    if (!gym.isVerified) throw new Error("Associated gym is not verified");

    // Clean up expired plans status for user first
    await planRepository.updateUserPlanExpiryStatus(userId);

    // Check for existing active membership in this gym
    const activeMembership = await planRepository.findActiveUserPlan(userId, plan.gymId);
    let isRenewal = false;
    let existingUserPlanId = null;

    if (activeMembership) {
      if (Number(activeMembership.planId) !== Number(plan.id)) {
        throw new Error("You already have an active membership with a different plan. You can only renew your current plan.");
      }
      isRenewal = true;
      existingUserPlanId = activeMembership.id;
    }

    const discountedPrice = Math.round(plan.price * (1 - plan.discountPercent / 100));
    const receiptId = `plan_${planId}_${Date.now()}`.slice(0, 40);

    return await sequelize.transaction(async (t) => {
      // Free plan flow (discountedPrice === 0)
      if (discountedPrice === 0) {
        // Concurrency lock: re-fetch active membership inside transaction with lock
        const lockedActive = await planRepository.findActiveUserPlan(userId, plan.gymId, t, t.LOCK.UPDATE);

        if (lockedActive) {
          if (Number(lockedActive.planId) !== Number(plan.id)) {
            throw new Error("You already have an active membership with a different plan. You can only renew your current plan.");
          }
          // Renew existing active membership
          const additionalDays = calculatePlanDurationDays(plan);
          const currentExpiry = new Date(lockedActive.maxExpiryDate);
          const baseDate = currentExpiry > new Date() ? currentExpiry : new Date();
          const newExpiryDate = new Date(baseDate.getTime() + additionalDays * 24 * 60 * 60 * 1000);

          lockedActive.maxExpiryDate = newExpiryDate;
          lockedActive.totalDays = (lockedActive.totalDays || 0) + additionalDays;
          lockedActive.isExpired = false;
          await planRepository.updateUserPlan(lockedActive, t);

          return {
            isFree: true,
            isRenewal: true,
            userPlan: lockedActive,
            userPlanId: lockedActive.id,
            walletTransactionId: null,
            discountedPrice: 0,
            isCash: false,
            message: "Free plan renewed successfully"
          };
        }

        // New membership creation
        const totalDays = calculatePlanDurationDays(plan);
        const purchaseDate = new Date();
        const maxExpiryDate = new Date(purchaseDate.getTime() + totalDays * 24 * 60 * 60 * 1000);

        const userPlan = await planRepository.createUserPlan({
          userId,
          gymId: gym.id,
          planId: plan.id,
          amountDeducted: 0,
          totalDays,
          purchaseDate,
          maxExpiryDate,
          perDayCost: 0,
          planDuration: plan.duration || 1
        }, t);

        return {
          isFree: true,
          isRenewal: false,
          userPlan,
          userPlanId: userPlan.id,
          walletTransactionId: null,
          discountedPrice: 0,
          isCash: false,
          message: "Free plan activated successfully"
        };
      }

      let order;
      let status = 'Pending';
      let gatewayResult = null;
      let paymentAccount = null;

      if (paymentMode === 'cash') {
        status = 'Pending Approval';
      } else {
        // Resolve Payment Account dynamically for this Gym / Company
        paymentAccount = await dynamicPaymentService.resolvePaymentAccountForGym(plan.gymId);

        const user = await User.findByPk(userId);
        gatewayResult = await dynamicPaymentService.initiatePayment(paymentAccount, {
          orderNo: receiptId,
          amount: discountedPrice,
          currency: "INR",
          customerId: userId.toString(),
          customerName: user?.name || "Member",
          customerPhone: user?.phone || "9999999999",
          customerEmail: user?.email || "member@gymshood.com",
          productName: `Gym Plan - ${plan.name}`,
          gymId: plan.gymId,
          returnUrl: `${process.env.FRONTEND_URL || 'https://gymshood.com'}/payment/status`
        });

        const gatewayOrderId = gatewayResult.gatewayOrderId || `ORD_${receiptId}`;

        // Construct response compatible with both native mobile checkout and web SDKs
        order = {
          id: gatewayOrderId,
          entity: "order",
          amount: discountedPrice * 100,
          amount_paid: 0,
          amount_due: discountedPrice * 100,
          currency: "INR",
          receipt: receiptId,
          status: "created",
          attempts: 0,
          notes: {
            userId: userId.toString(),
            planId: planId.toString(),
            gymId: plan.gymId.toString(),
            isRenewal: isRenewal ? "true" : "false",
            existingUserPlanId: existingUserPlanId ? existingUserPlanId.toString() : "",
            paymentAccountId: paymentAccount.id.toString(),
            provider: gatewayResult.provider
          },
          created_at: Math.floor(Date.now() / 1000)
        };
      }

      const walletTransaction = await paymentRepository.createWalletTransaction({
        userId: userId,
        amount: discountedPrice,
        type: 'Debit',
        status: status,
        razorpayOrderId: order ? order.id : `CASH_${receiptId}`,
        reason: isRenewal ? `Renewal of ${plan.name} plan` : `Purchase of ${plan.name} plan`,
        metadata: {
          planId: plan.id,
          gymId: plan.gymId,
          isRenewal: isRenewal,
          existingUserPlanId: existingUserPlanId,
          paymentAccountId: paymentAccount ? paymentAccount.id : null,
          provider: gatewayResult ? gatewayResult.provider : null,
          environment: gatewayResult ? gatewayResult.environment : null,
          apiFor: gatewayResult ? gatewayResult.apiFor : null,
          paymentSessionId: gatewayResult ? gatewayResult.paymentSessionId : null,
          paymentLink: gatewayResult ? gatewayResult.paymentLink : null,
          qrCode: gatewayResult ? gatewayResult.qrCode : null
        }
      }, t);

      return {
        order,
        walletTransactionId: walletTransaction.id,
        isCash: paymentMode === 'cash',
        isRenewal: isRenewal,
        discountedPrice,
        provider: gatewayResult ? gatewayResult.provider : 'offline',
        environment: gatewayResult ? gatewayResult.environment : null,
        apiFor: gatewayResult ? gatewayResult.apiFor : null,
        accountName: paymentAccount ? paymentAccount.name : null,
        key: paymentAccount?.apiKey || paymentAccount?.appId || process.env.RAZORPAY_KEY_ID,
        payment_session_id: gatewayResult ? gatewayResult.paymentSessionId : null,
        paymentSessionId: gatewayResult ? gatewayResult.paymentSessionId : null,
        paymentLink: gatewayResult ? gatewayResult.paymentLink : null,
        qrCode: gatewayResult ? gatewayResult.qrCode : null,
        message: paymentMode === 'cash' 
          ? (isRenewal ? "Cash renewal request sent for approval" : "Cash payment request sent for approval")
          : undefined
      };
    });
  }

  /**
   * 2. ONLINE PAYMENT VERIFICATION
   * Revalidates membership state and idempotency.
   * If already processed, returns idempotent success.
   * If renewal, extends existing membership without creating another active record.
   */
  async verifyPlanPayment(userId, paymentData) {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      gateway_order_id,
      gateway_payment_id,
      gateway_signature,
      transaction_id,
      transaction_no,
      walletTransactionId
    } = paymentData;

    const orderId = razorpay_order_id || gateway_order_id;
    const paymentId = razorpay_payment_id || gateway_payment_id;
    const signature = razorpay_signature || gateway_signature;

    let walletTransaction;
    try {
      return await sequelize.transaction(async (t) => {
        // Idempotency check: find transaction with row lock
        const searchCriteria = {};
        if (walletTransactionId) searchCriteria.id = walletTransactionId;
        if (orderId) searchCriteria.razorpayOrderId = orderId;
        if (userId) searchCriteria.userId = userId;

        walletTransaction = await paymentRepository.findWalletTransaction(searchCriteria, t);

        if (!walletTransaction && walletTransactionId) {
          walletTransaction = await paymentRepository.findWalletTransaction({ id: walletTransactionId }, t);
        }

        if (!walletTransaction) {
          throw new Error("Transaction not found");
        }

        // If already completed, return idempotent success
        if (walletTransaction.status === 'Completed') {
          const userPlanId = walletTransaction.metadata?.userPlanId || walletTransaction.metadata?.existingUserPlanId;
          const existingPlan = userPlanId ? await planRepository.findUserPlanById(userPlanId, t) : null;
          return {
            userPlan: existingPlan,
            amount: walletTransaction.amount,
            message: "Payment already verified"
          };
        }

        if (walletTransaction.status !== 'Pending') {
          throw new Error("Transaction not in pending state or already processed");
        }

        const gymId = walletTransaction.metadata?.gymId;
        const planId = walletTransaction.metadata?.planId;

        if (!gymId || !planId) {
          throw new Error("Invalid transaction metadata: missing gymId or planId");
        }

        // Dynamically resolve payment account for signature verification or status check
        let isVerified = false;
        const paymentAccountId = walletTransaction.metadata?.paymentAccountId;
        let paymentAccount = null;

        if (paymentAccountId) {
          paymentAccount = await paymentRepo.findAccountWithProviderAndConfig(paymentAccountId);
        }
        if (!paymentAccount) {
          paymentAccount = await dynamicPaymentService.resolvePaymentAccountForGym(gymId);
        }

        if (paymentAccount) {
          const verifyResult = await dynamicPaymentService.verifyPayment(paymentAccount, {
            gatewayOrderId: orderId,
            gatewayPaymentId: paymentId,
            gatewaySignature: signature,
            transactionNo: walletTransaction.razorpayOrderId,
            rawInitResponse: {
              payment_session_id: walletTransaction.metadata?.paymentSessionId || null,
              link_url: walletTransaction.metadata?.paymentLink || null,
            },
            transactionId: walletTransaction.id,
            gymId,
          });
          isVerified = verifyResult.isSuccess;
        } else if (process.env.RAZORPAY_KEY_SECRET && signature && orderId && paymentId) {
          const generatedSignature = crypto
            .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
            .update(orderId + "|" + paymentId)
            .digest("hex");
          isVerified = generatedSignature === signature;
        }

        if (!isVerified) {
          throw new Error("Payment verification failed - Invalid signature or unconfirmed transaction");
        }

        const plan = await planRepository.findPlanById(planId, t);
        const gym = await planRepository.findGymById(gymId, t);

        if (!plan || !gym) {
          throw new Error("Plan or Gym not found");
        }

        // Clean up expired plans status for user first
        await planRepository.updateUserPlanExpiryStatus(userId);

        // Concurrency lock: re-fetch active membership with row lock (check both UserPlan and MemberMembership)
        const targetGymMasterId = gym.clientId || gym.id;
        const lockedActive = await planRepository.findActiveUserPlan(userId, plan.gymId || gym.id, t, t.LOCK.UPDATE);
        const { MemberMembership } = await import('../models/financial_management_schema.js');
        const { Op } = await import('sequelize');
        const activeMemberMembership = await MemberMembership.findOne({
          where: {
            memberId: userId,
            gymId: targetGymMasterId,
            status: 'ACTIVE',
            endDate: { [Op.gte]: new Date() }
          },
          order: [['id', 'DESC']],
          transaction: t,
          lock: t.LOCK.UPDATE
        });

        const durationDays = calculatePlanDurationDays(plan);
        let finalUserPlan;
        let isRenewal = Boolean(lockedActive || activeMemberMembership || walletTransaction.metadata?.isRenewal);

        if (lockedActive) {
          // If active membership exists, must be the exact same plan
          if (Number(lockedActive.planId) !== Number(plan.id)) {
            throw new Error("You already have an active membership with a different plan. You can only renew your current plan.");
          }

          // RENEWAL: Extend the existing active membership
          isRenewal = true;
          const currentExpiry = new Date(lockedActive.maxExpiryDate);
          const baseDate = currentExpiry > new Date() ? currentExpiry : new Date();
          const newExpiryDate = new Date(baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

          lockedActive.maxExpiryDate = newExpiryDate;
          lockedActive.totalDays = (lockedActive.totalDays || 0) + durationDays;
          lockedActive.isExpired = false;

          // Keep track of renewals in metadata
          const existingMetadata = lockedActive.metadata || {};
          const renewalHistory = existingMetadata.renewalHistory || [];
          renewalHistory.push({
            renewedAt: new Date(),
            walletTransactionId: walletTransaction.id,
            paymentId: razorpay_payment_id,
            amount: walletTransaction.amount,
            extendedDays: durationDays,
            newExpiryDate
          });
          lockedActive.metadata = {
            ...existingMetadata,
            lastRenewalDate: new Date(),
            renewalHistory
          };

          await planRepository.updateUserPlan(lockedActive, t);
          finalUserPlan = lockedActive;
        } else {
          // NEW MEMBERSHIP (or renewal when only MemberMembership existed): Create user_plans record
          const baseDate = activeMemberMembership?.endDate && new Date(activeMemberMembership.endDate) > new Date()
            ? new Date(activeMemberMembership.endDate)
            : new Date();
          const purchaseDate = new Date();
          const maxExpiryDate = new Date(baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

          finalUserPlan = await planRepository.createUserPlan({
            userId,
            gymId: plan.gymId,
            planId: plan.id,
            amountDeducted: walletTransaction.amount,
            totalDays: durationDays,
            purchaseDate,
            maxExpiryDate,
            perDayCost: plan.validity ? (walletTransaction.amount / plan.validity) : (walletTransaction.amount / durationDays),
            planDuration: plan.duration || 1,
            paymentId: razorpay_payment_id,
            paymentMetadata: {
              razorpayOrderId: razorpay_order_id,
              transactionId: walletTransaction.id
            }
          }, t);
        }

        // Keep MemberMembership in sync so renewals & portal views stay accurate
        if (activeMemberMembership) {
          const mmBase = new Date(activeMemberMembership.endDate) > new Date()
            ? new Date(activeMemberMembership.endDate)
            : new Date();
          const mmNewEnd = new Date(mmBase.getTime() + durationDays * 24 * 60 * 60 * 1000);
          await activeMemberMembership.update({
            endDate: mmNewEnd,
            amount: (Number(activeMemberMembership.amount || 0) + Number(walletTransaction.amount || 0)).toFixed(2),
            amountPaid: (Number(activeMemberMembership.amountPaid || 0) + Number(walletTransaction.amount || 0)).toFixed(2),
            legacyUserPlanId: finalUserPlan.id
          }, { transaction: t });
        }

        // Update wallet transaction to Completed
        await paymentRepository.updateWalletTransactionById(walletTransaction.id, {
          status: 'Completed',
          razorpayPaymentId: razorpay_payment_id,
          metadata: {
            ...walletTransaction.metadata,
            planId: plan.id,
            gymId: gym.id,
            userPlanId: finalUserPlan.id,
            isRenewal: isRenewal
          }
        }, t);

        const gymShare = walletTransaction.amount;
        const platformShare = 0;

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const [revenue] = await paymentRepository.findOrCreateGymRevenue({ planId: plan.id, gymId: plan.gymId, date: today }, { revenue: 0, commission: 0 }, t);
        await paymentRepository.incrementGymRevenue(revenue, gymShare, platformShare, t);

        await paymentRepository.createWalletTransaction({
          userId: gym.ownerId,
          amount: gymShare,
          type: 'Credit',
          status: 'Completed',
          reason: isRenewal ? `Revenue share for ${plan.name} plan renewal` : `Revenue share for ${plan.name} plan purchase`,
          metadata: {
            userPlanId: finalUserPlan.id,
            originalTransaction: walletTransaction.id,
            planId: plan.id,
            gymId: gym.id,
            isRenewal: isRenewal
          }
        }, t);

        await paymentRepository.incrementUserBalance(gym.ownerId, gymShare, t);

        // Post Financial Invoice, Payment Receipt, Allocation & Double-Entry Journals
        await this.recordAppPlanFinancials({
          userId,
          gym,
          plan,
          finalUserPlan,
          walletTransaction,
          paymentAccount,
          orderId,
          paymentId,
          isRenewal,
          durationDays
        }, t);

        // Immediate Real-Time Notifications for Payment Successful & Membership Renewed
        (async () => {
          try {
            // 1. Payment Successful
            await sendNotification({
              companyId: gym.clientId || gym.id || 2,
              memberId: userId,
              notificationType: 'PAYMENT_SUCCESSFUL',
              actionType: 'PAYMENT',
              actionReferenceId: walletTransaction.id,
              variables: {
                amount: walletTransaction.amount,
                txn_no: paymentId || walletTransaction.razorpayOrderId
              }
            });

            // 2. Membership Renewed / Activated
            if (isRenewal) {
              await sendNotification({
                companyId: gym.clientId || gym.id || 2,
                memberId: userId,
                notificationType: 'MEMBERSHIP_RENEWED',
                actionType: 'MEMBERSHIP',
                actionReferenceId: finalUserPlan.id,
                variables: {
                  plan_name: plan.name,
                  expiry_date: new Date(finalUserPlan.maxExpiryDate).toLocaleDateString()
                }
              });
            }
          } catch (notifErr) {
            console.error('Real-time payment notification error:', notifErr.message);
          }
        })();

        // Send confirmation email asynchronously out of transaction
        (async () => {
          try {
            const user = await User.findByPk(userId, { attributes: ["name", "email"] });
            const actionText = isRenewal ? "Renewal" : "Purchase";
            const emailContent = `
              <h2>Hi ${user.name || "User"},</h2>
              <p>Thank you for ${isRenewal ? 'renewing' : 'purchasing'} the <strong>${plan.name}</strong> plan from <strong>${gym.name}</strong>.</p>
              <p>Here are your updated plan details:</p>
              <ul>
                <li><strong>Plan Name:</strong> ${plan.name}</li>
                <li><strong>Amount Paid:</strong> ₹${walletTransaction.amount}</li>
                <li><strong>New Expiry Date:</strong> ${new Date(finalUserPlan.maxExpiryDate).toLocaleDateString()}</li>
                <li><strong>Total Days:</strong> ${finalUserPlan.totalDays}</li>
                <li><strong>Date:</strong> ${new Date().toLocaleDateString()}</li>
              </ul>
              <p>You can continue visiting your gym using this plan!</p>
              <p>Stay fit,<br/>Team GymsHood</p>
            `;
            await sendEmail({
              to: user.email,
              subject: `🎉 Plan ${actionText} Confirmation - GymsHood`,
              message: emailContent
            });
          } catch (emailError) {}
        })();

        return { userPlan: finalUserPlan, amount: walletTransaction.amount, isRenewal };
      });
    } catch (error) {
      if (razorpay_payment_id && walletTransaction && walletTransaction.status === 'Pending') {
        try {
          await getRazorpay().payments.refund(razorpay_payment_id, {
            amount: walletTransaction.amount * 100,
            speed: 'normal',
            notes: { reason: 'Automatic refund due to processing failure: ' + error.message }
          });
        } catch (refundError) {}
      }

      if (walletTransactionId) {
        await paymentRepository.updateWalletTransactionById(walletTransactionId, {
          status: 'Failed',
          error: error.message
        });
      }

      throw error;
    }
  }

  /**
   * Records BillingInvoice, PaymentReceipt, PaymentAllocation, and double-entry
   * financial journal entries for mobile App plan purchases and renewals.
   * Uses a nested transaction (SAVEPOINT) so accounting errors never roll back a verified payment.
   */
  async recordAppPlanFinancials(
    {
      userId,
      gym,
      plan,
      finalUserPlan,
      walletTransaction,
      paymentAccount,
      orderId,
      paymentId,
      isRenewal,
      durationDays,
      paymentMode = 'online_gateway',
      receivedBy = null
    },
    parentTransaction
  ) {
    const totalAmount = Number(walletTransaction?.amount || 0);
    if (totalAmount <= 0) return;

    try {
      await sequelize.transaction({ transaction: parentTransaction }, async (t) => {
        const {
          GymMaster,
          GymBranchMaster
        } = await import('../models/index.js');
        const {
          BillingInvoice,
          BillingInvoiceItem,
          PaymentReceipt,
          PaymentAllocation
        } = await import('../models/financial_management_schema.js');
        const financialLedgerService = (await import('./financialLedgerService.js')).default;

        const targetGymId = gym.clientId || gym.id;
        const gymMaster = await GymMaster.findByPk(targetGymId, { attributes: ['id'], transaction: t });
        if (!gymMaster) {
          console.warn(`[AppPlanFinancials] Skipping accounting entry: gym_master ${targetGymId} not found.`);
          return;
        }

        let validBranchId = null;
        const candidateBranchId = plan.branchId || gym.id;
        if (candidateBranchId) {
          const branch = await GymBranchMaster.findByPk(candidateBranchId, { attributes: ['id'], transaction: t });
          if (branch) validBranchId = branch.id;
        }

        const member = await User.findByPk(userId, { attributes: ['id', 'name'], transaction: t });
        const memberName = member?.name || `Member #${userId}`;
        const now = new Date();
        const suffix = `${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
        const invoiceNo = `INV-${targetGymId}-${suffix}`;
        const receiptNo = `RCT-${targetGymId}-${suffix}`;
        const isCash = paymentMode === 'cash';
        const providerName = isCash
          ? 'CASH'
          : String(
              paymentAccount?.provider?.code ||
              walletTransaction.metadata?.provider ||
              'ONLINE_GATEWAY'
            ).toUpperCase();
        const refNo = paymentId || orderId || walletTransaction.razorpayOrderId || receiptNo;

        const existingReceipt = await PaymentReceipt.findOne({
          where: { gymId: targetGymId, referenceNo: refNo },
          attributes: ['id'],
          transaction: t
        });
        if (existingReceipt) {
          console.log(`[AppPlanFinancials] Skipping duplicate receipt for reference ${refNo}`);
          return;
        }

        const invoice = await BillingInvoice.create({
          gymId: targetGymId,
          branchId: validBranchId,
          memberId: userId,
          invoiceNo,
          invoiceType: isRenewal ? 'RENEWAL' : 'NEW_MEMBERSHIP',
          subtotal: totalAmount.toFixed(2),
          discountAmount: '0.00',
          taxAmount: '0.00',
          totalAmount: totalAmount.toFixed(2),
          paidAmount: totalAmount.toFixed(2),
          dueAmount: '0.00',
          status: 'PAID',
          invoiceDate: now,
          dueDate: now,
          notes: `App ${isRenewal ? 'renewal' : 'purchase'} for ${plan.name} (${finalUserPlan?.id || ''})`
        }, { transaction: t });

        await BillingInvoiceItem.create({
          invoiceId: invoice.id,
          itemType: isRenewal ? 'RENEWAL' : 'NEW_MEMBERSHIP',
          itemReferenceId: plan.id,
          description: `${plan.name} (${durationDays} Days)`,
          quantity: 1,
          unitPrice: totalAmount.toFixed(2),
          discountAmount: '0.00',
          taxAmount: '0.00',
          totalAmount: totalAmount.toFixed(2)
        }, { transaction: t });

        await financialLedgerService.recordInvoiceIssuedJournal({
          gymId: targetGymId,
          branchId: validBranchId,
          invoiceNo: invoice.invoiceNo,
          totalAmount,
          taxAmount: 0,
          memberName,
          isFuturePeriod: false,
          revenueAccountCode: isRenewal ? '4020' : '4010',
          createdBy: receivedBy || userId
        }, t);

        const receipt = await PaymentReceipt.create({
          gymId: targetGymId,
          branchId: validBranchId,
          memberId: userId,
          invoiceId: invoice.id,
          receiptNo,
          paymentMode: isCash ? 'cash' : 'online_gateway',
          paymentMethod: providerName,
          providerName,
          amount: totalAmount.toFixed(2),
          status: 'CONFIRMED',
          receivedBy: receivedBy || userId,
          referenceNo: refNo,
          paidAt: now,
          notes: `App ${isRenewal ? 'renewal' : 'purchase'} via ${providerName}`
        }, { transaction: t });

        await PaymentAllocation.create({
          paymentId: receipt.id,
          invoiceId: invoice.id,
          allocatedAmount: totalAmount.toFixed(2)
        }, { transaction: t });

        await financialLedgerService.recordPaymentCollectionJournal({
          gymId: targetGymId,
          branchId: validBranchId,
          paymentMode: providerName,
          amount: totalAmount,
          invoiceNo: invoice.invoiceNo,
          receiptNo: receipt.receiptNo,
          memberName,
          createdBy: receivedBy || userId
        }, t);
      });
    } catch (finErr) {
      console.error('[AppPlanFinancials] Non-fatal accounting entry error:', finErr);
    }
  }

  async processRefund(userPlanId, reason) {
    return await sequelize.transaction(async (t) => {
      const userPlan = await planRepository.findUserPlanById(userPlanId, t);
      if (!userPlan) throw new Error("Plan not found");

      const originalTx = await paymentRepository.findWalletTransaction({
        'metadata.userPlanId': userPlanId,
        type: 'Debit'
      }, t);

      if (!originalTx) throw new Error("Original transaction not found");

      const gymTx = await paymentRepository.findWalletTransaction({
        'metadata.originalTransaction': originalTx.id,
        type: 'Credit'
      }, t);

      const daysUsed = Math.floor((new Date() - userPlan.purchaseDate) / (1000 * 60 * 60 * 24));
      const refundAmount = Math.max(0, userPlan.amountDeducted - (daysUsed * userPlan.perDayCost));

      if (gymTx) {
        await paymentRepository.decrementUserBalance(gymTx.userId, Math.min(gymTx.amount, refundAmount), t);
      }

      const refund = await getRazorpay().payments.refund(originalTx.razorpayPaymentId, {
        amount: refundAmount * 100,
        notes: { reason }
      });

      await paymentRepository.createWalletTransaction({
        userId: userPlan.userId,
        amount: refundAmount,
        type: 'Credit',
        status: 'Completed',
        reason: `Refund for ${userPlanId}: ${reason}`,
        razorpayRefundId: refund.id,
        metadata: {
          originalTransaction: originalTx.id,
          refundReason: reason
        }
      }, t);

      userPlan.status = 'Refunded';
      userPlan.refundAmount = refundAmount;
      await planRepository.updateUserPlan(userPlan, t);

      return refundAmount;
    });
  }

  /**
   * 3. CASH PAYMENT APPROVAL
   * Applies the exact same membership rules as online payment.
   * If member has active membership with different planId -> throws error and does NOT mark completed.
   * If member has active membership with same planId -> extends existing membership.
   * If member has no active membership -> creates new membership.
   */
  async approveCashPayment(walletTransactionId, gymOwnerId) {
    return await sequelize.transaction(async (t) => {
      const walletTransaction = await paymentRepository.findWalletTransaction({
        id: walletTransactionId,
        status: 'Pending Approval',
        type: 'Debit'
      }, t);

      if (!walletTransaction) throw new Error("Cash payment request not found or already processed");

      const plan = await planRepository.findPlanById(walletTransaction.metadata.planId, t);
      const gym = await planRepository.findGymById(walletTransaction.metadata.gymId, t);

      if (!plan || !gym) throw new Error("Plan or Gym not found");
      if (gym.ownerId !== gymOwnerId) throw new Error("You are not authorized to approve this payment");

      // Clean up expired plans status for user first
      await planRepository.updateUserPlanExpiryStatus(walletTransaction.userId);

      // Concurrency lock: re-fetch active membership for user in this gym
      const lockedActive = await planRepository.findActiveUserPlan(walletTransaction.userId, gym.id, t, t.LOCK.UPDATE);

      const durationDays = calculatePlanDurationDays(plan);
      let finalUserPlan;
      let isRenewal = false;

      if (lockedActive) {
        // If active membership exists, must be the exact same plan
        if (Number(lockedActive.planId) !== Number(plan.id)) {
          throw new Error("Member already has an active membership with a different plan. Cannot approve purchase for a different plan.");
        }

        // RENEWAL: Extend the existing active membership
        isRenewal = true;
        const currentExpiry = new Date(lockedActive.maxExpiryDate);
        const baseDate = currentExpiry > new Date() ? currentExpiry : new Date();
        const newExpiryDate = new Date(baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

        lockedActive.maxExpiryDate = newExpiryDate;
        lockedActive.totalDays = (lockedActive.totalDays || 0) + durationDays;
        lockedActive.isExpired = false;

        const existingMetadata = lockedActive.metadata || {};
        const renewalHistory = existingMetadata.renewalHistory || [];
        renewalHistory.push({
          renewedAt: new Date(),
          walletTransactionId: walletTransaction.id,
          paymentId: `CASH_${walletTransaction.id}`,
          amount: walletTransaction.amount,
          extendedDays: durationDays,
          newExpiryDate
        });
        lockedActive.metadata = {
          ...existingMetadata,
          lastRenewalDate: new Date(),
          renewalHistory
        };

        await planRepository.updateUserPlan(lockedActive, t);
        finalUserPlan = lockedActive;
      } else {
        // NEW MEMBERSHIP: Create a new user_plans record
        const purchaseDate = new Date();
        const maxExpiryDate = new Date(purchaseDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

        finalUserPlan = await planRepository.createUserPlan({
          userId: walletTransaction.userId,
          gymId: plan.gymId,
          planId: plan.id,
          amountDeducted: walletTransaction.amount,
          totalDays: durationDays,
          purchaseDate,
          maxExpiryDate,
          perDayCost: plan.validity ? (walletTransaction.amount / plan.validity) : (walletTransaction.amount / durationDays),
          planDuration: plan.duration || 1,
          paymentId: `CASH_${walletTransaction.id}`,
          paymentMetadata: {
            cashPaymentId: walletTransaction.id,
            transactionId: walletTransaction.id
          }
        }, t);
      }

      await paymentRepository.updateWalletTransactionById(walletTransaction.id, {
        status: 'Completed',
        metadata: {
          ...walletTransaction.metadata,
          userPlanId: finalUserPlan.id,
          isRenewal: isRenewal
        }
      }, t);

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const adminCommission = 0;
      const [revenue] = await paymentRepository.findOrCreateGymRevenue({ planId: plan.id, gymId: plan.gymId, date: today }, { revenue: 0, commission: 0 }, t);
      await paymentRepository.incrementGymRevenue(revenue, walletTransaction.amount - adminCommission, adminCommission, t);

      await paymentRepository.createWalletTransaction({
        userId: gym.ownerId,
        amount: walletTransaction.amount,
        type: 'Credit',
        status: 'Completed',
        reason: isRenewal ? `Cash Payment collected for ${plan.name} plan renewal` : `Cash Payment collected for ${plan.name} plan`,
        metadata: {
          userPlanId: finalUserPlan.id,
          originalTransaction: walletTransaction.id,
          planId: plan.id,
          gymId: gym.id,
          isCashPaymentLog: true,
          isRenewal: isRenewal
        }
      }, t);

      await this.recordAppPlanFinancials({
        userId: walletTransaction.userId,
        gym,
        plan,
        finalUserPlan,
        walletTransaction,
        paymentAccount: null,
        orderId: `CASH_${walletTransaction.id}`,
        paymentId: `CASH_${walletTransaction.id}`,
        isRenewal,
        durationDays,
        paymentMode: 'cash',
        receivedBy: gymOwnerId
      }, t);

      // Email notification out of transaction
      (async () => {
        try {
          const user = await User.findByPk(walletTransaction.userId, { attributes: ["name", "email"] });
          const actionText = isRenewal ? "Renewal" : "Purchase";
          const emailContent = `
            <h2>Hi ${user.name || "User"},</h2>
            <p>Your cash payment for the <strong>${plan.name}</strong> plan ${isRenewal ? 'renewal' : ''} from <strong>${gym.name}</strong> has been approved.</p>
            <p>Here are your updated plan details:</p>
            <ul>
              <li><strong>Plan Name:</strong> ${plan.name}</li>
              <li><strong>Amount Paid:</strong> ₹${walletTransaction.amount}</li>
              <li><strong>New Expiry Date:</strong> ${new Date(finalUserPlan.maxExpiryDate).toLocaleDateString()}</li>
              <li><strong>Total Days:</strong> ${finalUserPlan.totalDays}</li>
              <li><strong>Approval Date:</strong> ${new Date().toLocaleDateString()}</li>
            </ul>
            <p>You can continue visiting your gym using this plan!</p>
            <p>Stay fit,<br/>Team GymsHood</p>
          `;
          await sendEmail({
            to: user.email,
            subject: `✅ Cash Payment ${actionText} Approved - GymsHood`,
            message: emailContent
          });
        } catch (emailError) {}
      })();

      return finalUserPlan;
    });
  }

  async rejectCashPayment(walletTransactionId, reason, gymOwnerId) {
    return await sequelize.transaction(async (t) => {
      const walletTransaction = await paymentRepository.findWalletTransaction({
        id: walletTransactionId,
        status: 'Pending Approval',
        type: 'Debit'
      }, t);

      if (!walletTransaction) throw new Error("Cash payment request not found or already processed");

      const gym = await planRepository.findGymById(walletTransaction.metadata.gymId, t);
      if (!gym) throw new Error("Gym not found");
      if (gym.ownerId !== gymOwnerId) throw new Error("You are not authorized to reject this payment");

      await paymentRepository.updateWalletTransactionById(walletTransaction.id, {
        status: 'Rejected',
        error: reason || 'Cash payment rejected by gym owner'
      }, t);

      (async () => {
        try {
          const user = await User.findByPk(walletTransaction.userId, { attributes: ["name", "email"] });
          const plan = await planRepository.findPlanById(walletTransaction.metadata.planId, null, []);
          const emailContent = `
            <h2>Hi ${user.name || "User"},</h2>
            <p>Your cash payment request for the <strong>${plan.name}</strong> plan from <strong>${gym.name}</strong> has been rejected.</p>
            <p><strong>Reason:</strong> ${reason || 'No reason provided'}</p>
            <p>Please contact the gym management for more information.</p>
            <p>Thank you,<br/>Team GymsHood</p>
          `;
          await sendEmail({
            to: user.email,
            subject: "❌ Cash Payment Rejected - GymsHood",
            message: emailContent
          });
        } catch (emailError) {}
      })();

      return true;
    });
  }

  async getPendingCashRequests(gymOwnerId) {
    const gym = await planRepository.findGymByOwnerId(gymOwnerId);
    if (!gym) throw new Error("Gym not found for this owner");
    
    return await paymentRepository.findPendingCashRequests(gym.id);
  }

  async getWalletTransactions(userId) {
    if (!userId || isNaN(parseInt(userId))) {
      throw new Error("Invalid user ID");
    }
    const transactions = await paymentRepository.findUserTransactions(userId);
    return transactions || [];
  }
}

export default new PaymentService();
