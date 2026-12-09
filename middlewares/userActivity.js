const { prisma } = require('../config/prisma');
const { isUuid } = require('../utils/serialize');

// Timeout for considering user offline (2 minutes in milliseconds)
const OFFLINE_TIMEOUT = 2 * 60 * 1000;

/**
 * Middleware to track user activity for online/offline status
 * Updates the user's last_activity timestamp on each authenticated API request
 */
const userActivityMiddleware = async (req, res, next) => {
  try {
    // Only track activity for authenticated users
    if (req.user && req.user.id) {
      const userId = req.user.id;
      const role = req.user.role;
      // role 0 / "admin" → admin; otherwise treat as user for presence
      const userType =
        role === 0 || role === 'admin' ? 'admin' : 'user';

      // Get device info from headers
      const deviceInfo = req.headers['user-agent'] || null;
      const ipAddress = req.ip || req.connection?.remoteAddress || null;

      const data = {
        isOnline: true,
        lastActivity: new Date(),
        userType,
        deviceInfo,
        ipAddress,
      };

      // Only attach FKs when the id belongs to that table (staff has no FK)
      if (isUuid(userId)) {
        if (role === 0 || role === 'admin') {
          data.adminId = userId;
        } else if (role === 1 || typeof role === 'number') {
          data.userId = userId;
        }
      }

      await prisma.userStatus.upsert({
        where: { userRef: String(userId) },
        create: {
          userRef: String(userId),
          ...data,
        },
        update: data,
      });

      // Attach status info to request for potential use in controllers
      req.userOnline = true;
    }
  } catch (error) {
    // Don't block the request if status update fails
    console.error('Error updating user activity:', error.message);
  }

  next();
};

/**
 * Middleware to check if a specific user is online
 * Use this when you need to know if a target user is available
 */
const checkUserOnline = async (req, res, next) => {
  try {
    const targetUserId = req.params.targetUserId || req.body.targetUserId;

    if (targetUserId) {
      const where = isUuid(targetUserId)
        ? {
            OR: [
              { userRef: String(targetUserId) },
              { userId: targetUserId },
            ],
          }
        : { userRef: String(targetUserId) };

      const status = await prisma.userStatus.findFirst({ where });
      if (!status) {
        req.targetUserOnline = false;
      } else {
        const now = Date.now();
        const lastActivity = status.lastActivity
          ? status.lastActivity.getTime()
          : 0;
        req.targetUserOnline =
          status.isOnline && now - lastActivity <= OFFLINE_TIMEOUT;
      }
    }
  } catch (error) {
    console.error('Error checking user online status:', error.message);
    req.targetUserOnline = false;
  }

  next();
};

/**
 * Function to periodically check and mark offline users
 * This should be called by the server at regular intervals
 */
const checkOfflineUsers = async (io = null) => {
  try {
    const offlineThreshold = new Date(Date.now() - OFFLINE_TIMEOUT);

    const usersToMarkOffline = await prisma.userStatus.findMany({
      where: {
        isOnline: true,
        lastActivity: { lt: offlineThreshold },
      },
      include: { user: true },
    });

    if (usersToMarkOffline.length > 0) {
      console.log(`📴 Marking ${usersToMarkOffline.length} users as offline`);

      await prisma.userStatus.updateMany({
        where: {
          isOnline: true,
          lastActivity: { lt: offlineThreshold },
        },
        data: {
          isOnline: false,
          lastSeen: new Date(),
          socketIds: [],
        },
      });

      if (io) {
        for (const userStatus of usersToMarkOffline) {
          const emitUserId =
            userStatus.userId || userStatus.userRef;
          const userName = userStatus.user?.fullName || 'User';

          io.emit('userOffline', {
            userId: emitUserId,
            userName,
            timestamp: new Date(),
          });

          if (userStatus.activeRooms && userStatus.activeRooms.length > 0) {
            for (const roomId of userStatus.activeRooms) {
              io.to(roomId).emit('userLeftRoom', {
                userId: emitUserId,
                reason: 'offline',
                timestamp: new Date(),
              });
            }
          }
        }
      }
    }

    return usersToMarkOffline;
  } catch (error) {
    console.error('Error checking offline users:', error.message);
    return [];
  }
};

/**
 * Start the offline checker interval
 * @param {Object} io - Socket.io instance
 * @param {number} intervalMs - Check interval in milliseconds (default: 30 seconds)
 */
const startOfflineChecker = (io, intervalMs = 30000) => {
  console.log(`⏱️ Starting offline checker with ${intervalMs / 1000}s interval`);

  const intervalId = setInterval(async () => {
    await checkOfflineUsers(io);
  }, intervalMs);

  return intervalId;
};

module.exports = {
  userActivityMiddleware,
  checkUserOnline,
  checkOfflineUsers,
  startOfflineChecker
};
