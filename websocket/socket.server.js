import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { User, ClientCompanyUser } from '../models/index.js';

let ioInstance = null;

/**
 * Initialize Socket.IO Server attached to HTTP Server
 * @param {import('http').Server} httpServer
 */
export const initSocketServer = (httpServer) => {
  if (ioInstance) return ioInstance;

  ioInstance = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
    },
    transports: ['websocket', 'polling']
  });

  // JWT Authentication Middleware for WebSockets
  ioInstance.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.split(' ')[1];
      if (!token) {
        return next(new Error('Authentication error: Token required'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY);
      const userId = decoded.sub || decoded.id;
      let socketUser = null;

      if (decoded.userType === 'ClientCompanyUser') {
        const clientUser = await ClientCompanyUser.findByPk(userId);
        if (clientUser && clientUser.status) {
          socketUser = {
            id: clientUser.id,
            name: clientUser.name,
            role: clientUser.isCompanyOwner ? 'GymOwner' : 'ClientStaff',
            companyId: clientUser.companyId || decoded.companyId || decoded.company_id
          };
        }
      } else {
        const user = await User.findByPk(userId);
        if (user) {
          socketUser = {
            id: user.id,
            name: user.name,
            role: user.role,
            companyId: decoded.companyId || decoded.company_id || user.companyId || 2
          };
        }
      }

      if (!socketUser) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.user = socketUser;

      next();
    } catch (err) {
      return next(new Error('Authentication error: Invalid or expired token'));
    }
  });

  ioInstance.on('connection', (socket) => {
    const memberId = socket.user.id;
    const companyId = socket.user.companyId;

    // Join member-specific private room
    const memberRoom = `member_${memberId}`;
    socket.join(memberRoom);

    // Join company tenant room
    const companyRoom = `company_${companyId}`;
    socket.join(companyRoom);

    console.log(`🔌 [Socket.IO] User ${memberId} (${socket.user.name}) connected to rooms: ${memberRoom}, ${companyRoom}`);

    socket.on('disconnect', () => {
      console.log(`🔌 [Socket.IO] User ${memberId} disconnected.`);
    });
  });

  return ioInstance;
};

/**
 * Get active Socket.IO server instance
 */
export const getIO = () => {
  return ioInstance;
};

/**
 * Emit real-time notification to a specific member
 * @param {number|string} memberId
 * @param {Object} notification
 * @param {number} unreadCount
 */
export const emitMemberNotification = (memberId, notification, unreadCount = null) => {
  if (!ioInstance) return;

  const room = `member_${memberId}`;
  ioInstance.to(room).emit('notification:new', notification);

  if (unreadCount !== null) {
    ioInstance.to(room).emit('notification:count', { unread_count: unreadCount });
  }
};

/**
 * Emit unread count synchronization across devices
 */
export const emitUnreadCountSync = (memberId, unreadCount) => {
  if (!ioInstance) return;
  ioInstance.to(`member_${memberId}`).emit('notification:count', { unread_count: unreadCount });
};

/**
 * Emit notification read event to all open devices/tabs
 */
export const emitNotificationRead = (memberId, notificationId, unreadCount) => {
  if (!ioInstance) return;
  const room = `member_${memberId}`;
  ioInstance.to(room).emit('notification:read', { id: notificationId });
  ioInstance.to(room).emit('notification:count', { unread_count: unreadCount });
};

/**
 * Emit read-all event to all open devices/tabs
 */
export const emitNotificationReadAll = (memberId) => {
  if (!ioInstance) return;
  const room = `member_${memberId}`;
  ioInstance.to(room).emit('notification:read_all', { success: true });
  ioInstance.to(room).emit('notification:count', { unread_count: 0 });
};

/**
 * Emit real-time member check-in event to all connected partner dashboard clients of a company/gym
 */
export const emitMemberCheckIn = (companyId, payload) => {
  if (!ioInstance || !companyId) return;
  ioInstance.to(`company_${companyId}`).emit('attendance:checkin', payload);
};

