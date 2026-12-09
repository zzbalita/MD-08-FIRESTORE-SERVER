const ChatSupportService = require('../services/chatSupportService');
const { prisma } = require('../config/prisma');

async function canAccessRoom(req, roomId) {
  const role = req.user?.role;
  if (role === 'admin' || role === 'staff') return true;
  const room = await ChatSupportService.findRoomByRoomId(String(roomId));
  if (!room) return false;
  const id = String(req.user?.id);
  return room.userRef === id || room.userId === id;
}

/**
 * Chat Support Controller - Handles HTTP requests for chat support
 */
class ChatSupportController {
  /**
   * Start a chat support session (bot or admin)
   * POST /api/chat-support/start
   */
  static async startChatSupport(req, res) {
    try {
      const userId = req.user.id;
      const { chat_type = 'bot', admin_id = null } = req.body;

      if (!['bot', 'admin'].includes(chat_type)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid chat type. Must be "bot" or "admin"',
        });
      }

      const result = await ChatSupportService.startChatSupport(userId, chat_type, admin_id);

      const io = req.app.get('io');
      if (io && chat_type === 'admin') {
        io.to('admin_room').emit('newChatSession', {
          room_id: result.data.room.room_id,
          user_id: userId,
          user_name: req.user.full_name || req.user.phone_number,
          chat_type: chat_type,
          timestamp: new Date(),
        });
      }

      res.json(result);
    } catch (error) {
      console.error('Error starting chat support:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  /**
   * Send a message in chat support
   * POST /api/chat-support/rooms/:roomId/messages
   */
  static async sendMessage(req, res) {
    try {
      const userId = req.user.id;
      const { roomId } = req.params;
      const { message } = req.body;

      if (!message || !message.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Message content is required',
        });
      }

      if (message.length > 2000) {
        return res.status(400).json({
          success: false,
          message: 'Message too long (max 2000 characters)',
        });
      }

      const result = await ChatSupportService.sendMessage(roomId, userId, message.trim(), 'user');

      const io = req.app.get('io');
      if (io) {
        const room = await ChatSupportService.findRoomByRoomId(roomId);

        if (room) {
          io.to(room.socketRoom).emit('newMessage', {
            room_id: roomId,
            message: result.data.user_message,
          });

          if (result.data.bot_response) {
            setTimeout(() => {
              io.to(room.socketRoom).emit('newMessage', {
                room_id: roomId,
                message: result.data.bot_response,
              });
            }, 1000 + Math.random() * 1500);
          }

          if (room.roomType === 'admin') {
            io.to('admin_room').emit('newUserMessage', {
              room_id: roomId,
              user_id: userId,
              message: result.data.user_message,
              timestamp: new Date(),
            });

            io.to(room.socketRoom).emit('newUserMessage', {
              room_id: roomId,
              user_id: userId,
              message: result.data.user_message,
              timestamp: new Date(),
            });

            console.log(`📤 Emitted newUserMessage to admin_room and ${room.socketRoom}`);
          }
        }
      }

      res.json(result);
    } catch (error) {
      console.error('Error sending message:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  /**
   * Admin sends response to user
   * POST /api/chat-support/admin/rooms/:roomId/respond
   */
  static async sendAdminResponse(req, res) {
    try {
      const adminId = req.user.userId || req.user.id || req.user._id;
      const { roomId } = req.params;
      const { message } = req.body;

      console.log(
        `📤 Admin sendAdminResponse called: adminId=${adminId}, roomId=${roomId}, message length=${message?.length || 0}`
      );
      console.log(`📤 req.user:`, JSON.stringify(req.user, null, 2));

      if (!adminId) {
        return res.status(401).json({
          success: false,
          message: 'Admin ID not found in request',
        });
      }

      if (!message || !message.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Message content is required',
        });
      }

      if (message.length > 2000) {
        return res.status(400).json({
          success: false,
          message: 'Message too long (max 2000 characters)',
        });
      }

      const result = await ChatSupportService.sendAdminResponse(roomId, adminId, message.trim());

      const io = req.app.get('io');
      if (io) {
        const room = await ChatSupportService.findRoomByRoomId(roomId);

        if (room) {
          console.log(`📤 Emitting socket events for room ${roomId}, socket_room: ${room.socketRoom}`);

          io.to(room.socketRoom).emit('newMessage', {
            room_id: roomId,
            message: result.data.message,
          });

          io.to(room.socketRoom).emit('newAdminMessage', {
            room_id: roomId,
            message: result.data.message,
          });

          const userIdStr = room.userId || room.userRef;
          io.to(`user_${userIdStr}`).emit('newAdminMessage', {
            room_id: roomId,
            message: result.data.message,
          });

          io.to('admin_room').emit('newAdminMessage', {
            room_id: roomId,
            admin_id: adminId,
            message: result.data.message,
          });

          console.log(`✅ Admin response emitted to ${room.socketRoom}, user_${userIdStr}, and admin_room`);
        } else {
          console.warn(`⚠️ Room ${roomId} not found for socket emission`);
        }
      } else {
        console.warn('⚠️ Socket.io not available');
      }

      res.json(result);
    } catch (error) {
      console.error('❌ Error sending admin response:', error);
      console.error('Error stack:', error.stack);
      res.status(500).json({
        success: false,
        message: error.message || 'Failed to send admin response',
      });
    }
  }

  static async getChatHistory(req, res) {
    try {
      const userId = req.user.id;
      const { roomId } = req.params;
      const { limit = 50, before = null } = req.query;

      const result = await ChatSupportService.getChatHistory(roomId, userId, parseInt(limit), before);

      res.json(result);
    } catch (error) {
      console.error('Error getting chat history:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async getUserChatRooms(req, res) {
    try {
      const userId = req.user.id;
      const result = await ChatSupportService.getUserChatRooms(userId);
      res.json(result);
    } catch (error) {
      console.error('Error getting user chat rooms:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async getAdminChatRooms(req, res) {
    try {
      const adminId = req.user.userId || req.user.id;
      const { status = 'active', page = 1, limit = 20, all = false } = req.query;
      const filterAdminId = all === 'true' ? null : adminId;

      const result = await ChatSupportService.getAdminChatRooms(
        filterAdminId,
        status,
        parseInt(page),
        parseInt(limit)
      );

      res.json(result);
    } catch (error) {
      console.error('Error getting admin chat rooms:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async closeChatRoom(req, res) {
    try {
      const userId = req.user.id;
      const { roomId } = req.params;

      const result = await ChatSupportService.closeChatRoom(roomId, userId);

      const io = req.app.get('io');
      if (io) {
        const room = await ChatSupportService.findRoomByRoomId(roomId);

        if (room) {
          io.to(room.socketRoom).emit('roomClosed', {
            room_id: roomId,
            closed_by: userId,
            timestamp: new Date(),
          });
        }
      }

      res.json(result);
    } catch (error) {
      console.error('Error closing chat room:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async getOnlineAdmins(req, res) {
    try {
      const result = await ChatSupportService.getOnlineAdmins();
      res.json(result);
    } catch (error) {
      console.error('Error getting online admins:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async getUserStatus(req, res) {
    try {
      const { userId } = req.params;

      const isOnline = await ChatSupportService.isUserOnline(userId);
      const status = await prisma.userStatus.findUnique({
        where: { userRef: String(userId) },
      });

      res.json({
        success: true,
        data: {
          user_id: userId,
          is_online: isOnline,
          last_seen: status?.lastSeen || null,
          last_activity: status?.lastActivity || null,
        },
      });
    } catch (error) {
      console.error('Error getting user status:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async markMessagesAsRead(req, res) {
    try {
      const userId = req.user.id;
      const { roomId } = req.params;

      if (!(await canAccessRoom(req, roomId))) {
        return res.status(404).json({ success: false, message: 'Chat room not found' });
      }
      await ChatSupportService.markAllAsRead(roomId, userId);

      res.json({
        success: true,
        message: 'Messages marked as read',
      });
    } catch (error) {
      console.error('Error marking messages as read:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }

  static async getRoomStats(req, res) {
    try {
      const { roomId } = req.params;
      if (!(await canAccessRoom(req, roomId))) {
        return res.status(404).json({ success: false, message: 'Chat room not found' });
      }
      const stats = await ChatSupportService.getRoomStats(roomId);

      res.json({
        success: true,
        data: stats,
      });
    } catch (error) {
      console.error('Error getting room stats:', error);
      res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }
}

module.exports = ChatSupportController;
