import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET_KEY || 'default_gym_attendance_secret_key_2026';

/**
 * Generate a cryptographically signed QR token (branch-aware)
 * @param {number|string} gymId
 * @param {string} [mode='dynamic'] - 'dynamic' (60s rotation) or 'static' (permanent poster)
 * @param {string} [customSecret] - Optional gym/branch rotating salt
 * @param {number|string|null} [branchId=null] - Branch ID for branch-scoped QR check-in
 */
export const generateAttendanceQrToken = (gymId, mode = 'dynamic', customSecret = '', branchId = null) => {
  const normalizedGymId = String(gymId).trim();
  const timestamp = Date.now();
  const nonce = crypto.randomBytes(4).toString('hex');
  const secret = `${JWT_SECRET}:${customSecret}`;

  // Payload: gymId:branchId:timestamp:nonce:mode (or legacy 4-part when branchId absent)
  const payload = branchId !== null && branchId !== undefined && branchId !== ''
    ? `${normalizedGymId}:${String(branchId).trim()}:${timestamp}:${nonce}:${mode}`
    : `${normalizedGymId}:${timestamp}:${nonce}:${mode}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32);

  return `${payload}:${signature}`;
};

/**
 * Extract gymId / branchId from token prior to HMAC check so caller can load branch secret key.
 */
export const peekAttendanceQrTokenMeta = (token) => {
  if (!token || typeof token !== 'string') return {};
  const parts = token.split(':');
  if (parts.length === 6) {
    return {
      gymId: !isNaN(Number(parts[0])) ? Number(parts[0]) : null,
      branchId: !isNaN(Number(parts[1])) ? Number(parts[1]) : null
    };
  }
  if (parts.length === 5) {
    return {
      gymId: !isNaN(Number(parts[0])) ? Number(parts[0]) : null,
      branchId: null
    };
  }
  try {
    const parsed = JSON.parse(token);
    return {
      gymId: parsed.gymId || parsed.id ? Number(parsed.gymId || parsed.id) : null,
      branchId: parsed.branchId ? Number(parsed.branchId) : null
    };
  } catch (_) {
    return {};
  }
};

/**
 * Verify attendance QR token (supports 6-part branch-scoped tokens, 5-part legacy tokens, and JSON)
 * @param {string} token
 * @param {string} [customSecret]
 * @param {number} [ttlSeconds=90]
 */
export const verifyAttendanceQrToken = (token, customSecret = '', ttlSeconds = 90) => {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Empty or invalid QR token format' };
  }

  const parts = token.split(':');
  if (parts.length !== 5 && parts.length !== 6) {
    try {
      const parsed = JSON.parse(token);
      if (parsed.gymId || parsed.id) {
        return {
          valid: true,
          isLegacy: true,
          gymId: Number(parsed.gymId || parsed.id),
          branchId: parsed.branchId ? Number(parsed.branchId) : null
        };
      }
    } catch (e) {
      // not json
    }
    return { valid: false, error: 'Malformed QR token' };
  }

  let gymId;
  let branchId = null;
  let timestampStr;
  let nonce;
  let mode;
  let signature;
  let payload;

  if (parts.length === 6) {
    [gymId, branchId, timestampStr, nonce, mode, signature] = parts;
    payload = `${gymId}:${branchId}:${timestampStr}:${nonce}:${mode}`;
  } else {
    [gymId, timestampStr, nonce, mode, signature] = parts;
    payload = `${gymId}:${timestampStr}:${nonce}:${mode}`;
  }

  const secret = `${JWT_SECRET}:${customSecret}`;
  const expectedSignature = crypto.createHmac('sha256', secret).update(payload).digest('hex').slice(0, 32);

  if (signature !== expectedSignature) {
    return { valid: false, error: 'Tampered or invalid QR signature' };
  }

  if (mode === 'dynamic') {
    const tokenTime = parseInt(timestampStr, 10);
    const now = Date.now();
    if (isNaN(tokenTime) || now - tokenTime > ttlSeconds * 1000 || tokenTime - now > 10000) {
      return { valid: false, error: 'QR Code has expired. Please scan the current live QR code.' };
    }
  }

  return {
    valid: true,
    gymId: Number(gymId),
    branchId: branchId ? Number(branchId) : null,
    mode,
    timestamp: parseInt(timestampStr, 10)
  };
};

