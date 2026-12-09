/**
 * Legacy chat controller — thin-wraps ChatSupportService (Prisma).
 * Keeps /api/chat route handlers without mongoose.
 */
const ChatSupportService = require('../services/chatSupportService');
const ChatService = require('../services/chatService');
const ChatAPI = require('../api/ChatAPI');
const { prisma } = require('../config/prisma');
const { isUuid } = require('../utils/serialize');

async function getChatHistory(req, res) {
  try {
    const userId = req.user.id;
    const { sessionId } = req.params;
    const result = await ChatService.getChatHistory(sessionId, userId, 'bot');
    res.json(result);
  } catch (error) {
    console.error('Error getChatHistory:', error);
    res.status(500).json(ChatAPI.formatErrorResponse?.(error) || { success: false, message: error.message });
  }
}

async function sendMessage(req, res) {
  try {
    const userId = req.user.id;
    const { sessionId } = req.params;
    const { message } = req.body;
    const validated = ChatAPI.validateMessage ? ChatAPI.validateMessage(message) : message;

    // Ensure bot room exists then send
    await ChatSupportService.startChatSupport(userId, 'bot');
    const room = await ChatSupportService.findOrCreateRoom(userId, 'bot', 'bot');
    const result = await ChatSupportService.sendMessage(room.roomId, userId, validated, 'user');

    const io = req.app.get('io');
    if (io) {
      io.to(room.socketRoom).emit('newMessage', {
        sessionId: room.roomId,
        message: result.data.user_message,
      });
      if (result.data.bot_response) {
        setTimeout(() => {
          io.to(room.socketRoom).emit('newMessage', {
            sessionId: room.roomId,
            message: result.data.bot_response,
          });
        }, 800 + Math.random() * 1200);
      }
    }

    res.json({
      success: true,
      data: {
        userMessage: result.data.user_message,
        botMessage: result.data.bot_response,
      },
    });
  } catch (error) {
    console.error('Error sendMessage:', error);
    res.status(500).json({ success: false, message: error.message });
  }
}

async function getChatSessions(req, res) {
  try {
    const userId = req.user.id;
    const result = await ChatService.getUserChatSessions(userId);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function createChatSession(req, res) {
  try {
    const userId = req.user.id;
    const sessionId = ChatAPI.generateSessionId
      ? ChatAPI.generateSessionId('bot', userId)
      : `${userId}_bot`;
    const result = await ChatService.createBotChatSession(userId, sessionId);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function closeChatSession(req, res) {
  try {
    const userId = req.user.id;
    const { sessionId } = req.params;
    const result = await ChatService.closeChatSession(sessionId, userId, 'bot');
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function handleSuggestionClick(req, res) {
  try {
    const userId = req.user.id;
    const { suggestion, sessionId } = req.body;
    const text = typeof suggestion === 'string' ? suggestion : suggestion?.text || '';
    if (!text) {
      return res.status(400).json({ success: false, message: 'Suggestion text required' });
    }

    const room = await ChatSupportService.findOrCreateRoom(userId, 'bot', 'bot');
    const result = await ChatSupportService.sendMessage(room.roomId, userId, text, 'user');

    res.json({
      success: true,
      data: {
        userMessage: result.data.user_message,
        botMessage: result.data.bot_response,
        sessionId: room.roomId,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function getAllAdminChats(req, res) {
  try {
    const { page = 1, limit = 20, status = 'active' } = req.query;
    const result = await ChatService.getAdminChatSessions(null, page, limit, status);
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function getAdminChatHistory(req, res) {
  try {
    const { sessionId } = req.params;
    const result = await ChatService.getChatHistory(sessionId, null, 'admin');
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function sendAdminResponse(req, res) {
  try {
    const adminId = req.user.userId || req.user.id;
    const { sessionId } = req.params;
    const { message } = req.body;
    const validated = ChatAPI.validateMessage ? ChatAPI.validateMessage(message) : message;
    const result = await ChatService.sendAdminResponse(sessionId, adminId, validated);

    const io = req.app.get('io');
    if (io) {
      const room = await ChatSupportService.findRoomByRoomId(sessionId);
      if (room) {
        io.to(room.socketRoom).emit('newAdminMessage', {
          sessionId,
          message: result.data.message,
        });
        const userIdStr = room.userId || room.userRef;
        io.to(`user_${userIdStr}`).emit('newAdminMessage', {
          sessionId,
          message: result.data.message,
        });
      }
    }

    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function createAdminChatSession(req, res) {
  try {
    const adminId = req.user.userId || req.user.id;
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: 'userId is required' });
    }
    const result = await ChatSupportService.startChatSupport(userId, 'admin', adminId);
    res.json({
      success: true,
      data: {
        sessionId: result.data.room.room_id,
        messages: result.data.messages,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function createUserAdminChatSession(req, res) {
  try {
    const userId = req.user.id;
    const result = await ChatSupportService.startChatSupport(userId, 'admin');

    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('newChatSession', {
        room_id: result.data.room.room_id,
        user_id: userId,
        user_name: req.user.full_name || req.user.phone_number,
        chat_type: 'admin',
        timestamp: new Date(),
      });
    }

    res.json({
      success: true,
      data: {
        sessionId: result.data.room.room_id,
        messages: result.data.messages,
        isExisting: !result.data.is_new_chat,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function sendAdminChatMessage(req, res) {
  try {
    const userId = req.user.id;
    const { sessionId } = req.params;
    const { message } = req.body;
    const validated = ChatAPI.validateMessage ? ChatAPI.validateMessage(message) : message;
    const result = await ChatService.sendAdminMessage(sessionId, userId, validated);

    const io = req.app.get('io');
    if (io) {
      const room = await ChatSupportService.findRoomByRoomId(sessionId);
      if (room) {
        io.to(room.socketRoom).emit('newUserMessage', {
          sessionId,
          userId,
          message: result.data.message,
        });
        io.to('admin_room').emit('newUserMessage', {
          sessionId,
          userId,
          message: result.data.message,
        });
      }
    }

    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

async function getUserAdminChatHistory(req, res) {
  try {
    const userId = req.user.id;
    const rooms = await prisma.chatRoom.findMany({
      where: {
        roomType: 'admin',
        OR: [{ userRef: String(userId) }, ...(isUuid(String(userId)) ? [{ userId: String(userId) }] : [])],
      },
      orderBy: { lastActivity: 'desc' },
    });

    const sessions = await Promise.all(
      rooms.map(async (room) => {
        const messages = await ChatSupportService.getChatHistoryMessages(room.roomId, 50);
        return {
          sessionId: room.roomId,
          status: room.status,
          last_activity: room.lastActivity,
          messages,
        };
      })
    );

    res.json({ success: true, data: { sessions } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}

module.exports = {
  getChatHistory,
  sendMessage,
  getChatSessions,
  createChatSession,
  closeChatSession,
  handleSuggestionClick,
  getAllAdminChats,
  getAdminChatHistory,
  sendAdminResponse,
  createAdminChatSession,
  createUserAdminChatSession,
  sendAdminChatMessage,
  getUserAdminChatHistory,
};
