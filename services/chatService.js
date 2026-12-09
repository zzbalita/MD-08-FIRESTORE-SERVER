/**
 * Legacy Chat Service — thin-wraps ChatSupportService (Prisma).
 * Preserves older API shapes used by /api/chat-new.
 */
const ChatSupportService = require('./chatSupportService');

function roomIdFromSession(sessionId, chatType = 'bot') {
  // Older clients used session ids; map to room_id convention when possible
  if (!sessionId) return null;
  if (sessionId.includes('_bot') || sessionId.includes('_admin') || chatType) {
    return sessionId;
  }
  return sessionId;
}

function mapMessagesToLegacy(messages) {
  return (messages || []).map((m) => ({
    message_id: m.id || m._id,
    text: m.message,
    is_user: m.sender_type === 'user' || m.is_from_user,
    timestamp: m.timestamp || m.created_at,
    response_type: m.bot_metadata?.response_type,
    sender_type: m.sender_type,
  }));
}

class ChatService {
  static async createBotChatSession(userId, sessionId) {
    try {
      const result = await ChatSupportService.startChatSupport(userId, 'bot');
      return {
        success: true,
        data: {
          sessionId: result.data.room.room_id,
          messages: mapMessagesToLegacy(result.data.messages),
          created_at: new Date(),
          isExisting: !result.data.is_new_chat,
        },
      };
    } catch (error) {
      throw new Error(`Failed to create bot chat session: ${error.message}`);
    }
  }

  static async createAdminChatSession(userId, sessionId) {
    try {
      const result = await ChatSupportService.startChatSupport(userId, 'admin');
      return {
        success: true,
        data: {
          sessionId: result.data.room.room_id,
          messages: mapMessagesToLegacy(result.data.messages),
          created_at: new Date(),
          isExisting: !result.data.is_new_chat,
        },
      };
    } catch (error) {
      console.error('Error in createAdminChatSession:', error);
      throw new Error(`Failed to create admin chat session: ${error.message}`);
    }
  }

  static async sendBotMessage(sessionId, userId, messageText) {
    try {
      const roomId = roomIdFromSession(sessionId, 'bot') || sessionId;
      const result = await ChatSupportService.sendMessage(roomId, userId, messageText, 'user');
      return {
        success: true,
        data: {
          userMessage: {
            message_id: result.data.user_message.id,
            text: result.data.user_message.message,
            is_user: true,
            timestamp: result.data.user_message.timestamp,
          },
          botMessage: result.data.bot_response
            ? {
                message_id: result.data.bot_response.id,
                text: result.data.bot_response.message,
                is_user: false,
                timestamp: result.data.bot_response.timestamp,
                response_type: result.data.bot_response.bot_metadata?.response_type,
              }
            : null,
        },
      };
    } catch (error) {
      throw new Error(`Failed to send bot message: ${error.message}`);
    }
  }

  static async sendAdminMessage(sessionId, userId, messageText) {
    try {
      const roomId = roomIdFromSession(sessionId, 'admin') || sessionId;
      const result = await ChatSupportService.sendMessage(roomId, userId, messageText, 'user');
      return {
        success: true,
        data: {
          message: {
            message_id: result.data.user_message.id,
            text: result.data.user_message.message,
            is_user: true,
            timestamp: result.data.user_message.timestamp,
          },
        },
      };
    } catch (error) {
      throw new Error(`Failed to send admin message: ${error.message}`);
    }
  }

  static async sendAdminResponse(sessionId, adminId, messageText) {
    try {
      const roomId = roomIdFromSession(sessionId, 'admin') || sessionId;
      const result = await ChatSupportService.sendAdminResponse(roomId, adminId, messageText);
      return {
        success: true,
        data: {
          message: {
            message_id: result.data.message.id,
            text: result.data.message.message,
            is_user: false,
            timestamp: result.data.message.timestamp,
            admin_id: adminId,
          },
        },
      };
    } catch (error) {
      throw new Error(`Failed to send admin response: ${error.message}`);
    }
  }

  static async getChatHistory(sessionId, userId, chatType = 'bot') {
    try {
      const roomId = roomIdFromSession(sessionId, chatType) || sessionId;
      // Admin history may pass null userId — load messages directly
      if (!userId) {
        const messages = await ChatSupportService.getChatHistoryMessages(roomId, 50);
        return {
          success: true,
          data: {
            sessionId: roomId,
            messages: mapMessagesToLegacy(messages),
            status: 'active',
            last_activity: messages[messages.length - 1]?.timestamp || null,
          },
        };
      }
      const result = await ChatSupportService.getChatHistory(roomId, userId, 50);
      return {
        success: true,
        data: {
          sessionId: roomId,
          messages: mapMessagesToLegacy(result.data.messages),
          status: 'active',
          last_activity: result.data.messages?.[result.data.messages.length - 1]?.timestamp || null,
        },
      };
    } catch (error) {
      throw new Error(`Failed to get chat history: ${error.message}`);
    }
  }

  static async getUserChatSessions(userId, page = 1, limit = 10) {
    try {
      const result = await ChatSupportService.getUserChatRooms(userId);
      const rooms = result.data.rooms || [];
      const botChats = rooms.filter((r) => r.room_type === 'bot');
      const adminChats = rooms.filter((r) => r.room_type === 'admin');

      return {
        success: true,
        data: {
          botChats: botChats.slice(0, limit),
          adminChats: adminChats.slice(0, limit),
          pagination: {
            current_page: parseInt(page),
            total_pages: Math.ceil(Math.max(botChats.length, adminChats.length) / limit) || 1,
            total_bot_chats: botChats.length,
            total_admin_chats: adminChats.length,
          },
        },
      };
    } catch (error) {
      throw new Error(`Failed to get user chat sessions: ${error.message}`);
    }
  }

  static async getAdminChatSessions(adminId = null, page = 1, limit = 20, status = 'active') {
    try {
      // Map legacy statuses
      let filterStatus = status;
      if (status === 'waiting') filterStatus = 'active';
      if (status === 'resolved') filterStatus = 'closed';

      const result = await ChatSupportService.getAdminChatRooms(
        adminId,
        filterStatus,
        parseInt(page),
        parseInt(limit)
      );

      return {
        success: true,
        data: {
          sessions: (result.data.rooms || []).map((r) => ({
            session_id: r.room_id,
            room_id: r.room_id,
            user_id: r.user,
            assigned_admin: r.admin,
            status: r.status,
            last_activity: r.last_activity,
            last_message: r.last_message,
          })),
          pagination: result.data.pagination,
        },
      };
    } catch (error) {
      throw new Error(`Failed to get admin chat sessions: ${error.message}`);
    }
  }

  static async assignAdminToChat(sessionId, adminId) {
    try {
      const room = await ChatSupportService.findRoomByRoomId(sessionId);
      if (!room) throw new Error('Admin chat session not found');

      const { prisma } = require('../config/prisma');
      const { isUuid } = require('../utils/serialize');
      if (isUuid(String(adminId))) {
        await prisma.chatRoom.update({
          where: { id: room.id },
          data: { adminId: String(adminId), status: 'active' },
        });
      }

      return {
        success: true,
        data: { message: 'Admin assigned successfully' },
      };
    } catch (error) {
      throw new Error(`Failed to assign admin: ${error.message}`);
    }
  }

  static async resolveAdminChat(sessionId, adminId, note = '') {
    try {
      const room = await ChatSupportService.findRoomByRoomId(sessionId);
      if (!room) throw new Error('Admin chat session not found');
      const { prisma } = require('../config/prisma');
      await prisma.chatRoom.update({
        where: { id: room.id },
        data: {
          status: 'closed',
          metadata: { ...(room.metadata || {}), resolve_note: note, resolved_by: adminId },
        },
      });
      await prisma.chatRoomParticipant.deleteMany({ where: { chatRoomId: room.id } });
      return {
        success: true,
        data: { message: 'Chat resolved successfully' },
      };
    } catch (error) {
      throw new Error(`Failed to resolve admin chat: ${error.message}`);
    }
  }

  static async closeChatSession(sessionId, userId, chatType = 'bot') {
    try {
      await ChatSupportService.closeChatRoom(sessionId, userId);
      return {
        success: true,
        data: { message: 'Chat session closed successfully' },
      };
    } catch (error) {
      throw new Error(`Failed to close chat session: ${error.message}`);
    }
  }

  static async generateBotResponse(message) {
    const responses = {
      greeting: { text: 'Chào bạn! Tôi có thể giúp gì cho bạn?', type: 'greeting' },
      product: {
        text: 'Bạn đang tìm sản phẩm gì? Tôi có thể giúp bạn tìm kiếm.',
        type: 'product_info',
      },
      shipping: {
        text: 'Thông tin về phí ship và thời gian giao hàng sẽ được cập nhật sớm nhất.',
        type: 'shipping',
      },
      default: {
        text: 'Cảm ơn bạn đã liên hệ. Tôi sẽ chuyển tin nhắn của bạn đến nhân viên hỗ trợ.',
        type: 'info',
      },
    };

    const lowerMessage = message.toLowerCase();
    if (lowerMessage.includes('chào') || lowerMessage.includes('hello')) return responses.greeting;
    if (lowerMessage.includes('sản phẩm') || lowerMessage.includes('áo')) return responses.product;
    if (lowerMessage.includes('ship') || lowerMessage.includes('giao hàng')) return responses.shipping;
    return responses.default;
  }

  static async getChatStatistics(userId = null, adminId = null) {
    try {
      const { prisma } = require('../config/prisma');

      if (userId) {
        const botChats = await prisma.chatRoom.count({
          where: { userRef: String(userId), roomType: 'bot' },
        });
        const adminChats = await prisma.chatRoom.count({
          where: { userRef: String(userId), roomType: 'admin' },
        });
        const activeChats = await prisma.chatRoom.count({
          where: { userRef: String(userId), roomType: 'admin', status: 'active' },
        });
        const resolvedChats = await prisma.chatRoom.count({
          where: { userRef: String(userId), roomType: 'admin', status: 'closed' },
        });

        return {
          success: true,
          data: {
            total_bot_chats: botChats,
            total_admin_chats: adminChats,
            active_chats: activeChats,
            resolved_chats: resolvedChats,
          },
        };
      }

      if (adminId) {
        const assigned = await prisma.chatRoom.findMany({
          where: { adminId: String(adminId), roomType: 'admin' },
        });
        return {
          success: true,
          data: {
            total_assigned_chats: assigned.length,
            active_chats: assigned.filter((c) => c.status === 'active').length,
            resolved_chats: assigned.filter((c) => c.status === 'closed').length,
            avg_response_time: 0,
          },
        };
      }

      const [totalBotChats, totalAdminChats, waitingChats, activeChats] = await Promise.all([
        prisma.chatRoom.count({ where: { roomType: 'bot' } }),
        prisma.chatRoom.count({ where: { roomType: 'admin' } }),
        prisma.chatRoom.count({ where: { roomType: 'admin', status: 'active', adminId: null } }),
        prisma.chatRoom.count({ where: { roomType: 'admin', status: 'active' } }),
      ]);

      return {
        success: true,
        data: {
          total_bot_chats: totalBotChats,
          total_admin_chats: totalAdminChats,
          waiting_chats: waitingChats,
          active_chats: activeChats,
        },
      };
    } catch (error) {
      throw new Error(`Failed to get chat statistics: ${error.message}`);
    }
  }
}

module.exports = ChatService;
