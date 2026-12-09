const { prisma } = require('../config/prisma');
const { isUuid, isRegisteredUserId } = require('../utils/serialize');
const geminiService = require('./geminiService');

const BOT_ID = 'bot';
const BOT_NAME = 'Trợ lý ảo FireStore';
const OFFLINE_TIMEOUT = 2 * 60 * 1000;

function generateRoomId(userId, targetId, roomType) {
  const target = roomType === 'bot' ? 'bot' : String(targetId);
  return `${String(userId)}_${target}`;
}

function generateSocketRoom(roomId, roomType) {
  return `${roomType}_room_${roomId}`;
}

function mapParticipantType(userType) {
  const t = String(userType || 'user').toLowerCase();
  if (t === 'admin') return 'admin';
  if (t === 'guest') return 'guest';
  return 'user';
}

function mapPresenceType(userType) {
  const t = String(userType || 'user').toLowerCase();
  if (t === 'admin') return 'admin';
  if (t === 'bot') return 'bot';
  return 'user';
}

/** Guest ids stay in userRef only; UUID registered users also get userId FK */
function roomUserFields(userId) {
  const userRef = String(userId);
  return {
    userRef,
    userId: isUuid(userRef) ? userRef : null,
  };
}

function roomAdminFields(adminId) {
  if (!adminId || !isUuid(String(adminId))) return { adminId: null };
  return { adminId: String(adminId) };
}

function messageSenderFields(senderId, senderType) {
  const senderRef = String(senderId);
  if (senderType === 'admin' && isUuid(senderRef)) {
    return { senderRef, senderAdminId: senderRef, senderUserId: null };
  }
  if (senderType === 'user' && isUuid(senderRef)) {
    return { senderRef, senderUserId: senderRef, senderAdminId: null };
  }
  return { senderRef, senderUserId: null, senderAdminId: null };
}

function statusUserFields(userId, userType = 'user') {
  const userRef = String(userId);
  const presenceType = mapPresenceType(userType);
  if (presenceType === 'admin' && isUuid(userRef)) {
    return { userRef, adminId: userRef, userId: null, userType: presenceType };
  }
  if (isUuid(userRef) && presenceType === 'user') {
    return { userRef, userId: userRef, adminId: null, userType: presenceType };
  }
  return { userRef, userId: null, adminId: null, userType: presenceType };
}

function serializeRoom(room) {
  if (!room) return null;
  return {
    id: room.id,
    _id: room.id,
    room_id: room.roomId,
    room_type: room.roomType,
    user_id: room.userId || room.userRef,
    user_ref: room.userRef,
    target_id: room.targetId,
    admin_id: room.adminId,
    status: room.status,
    socket_room: room.socketRoom,
    last_activity: room.lastActivity,
    message_count: room.messageCount,
    last_message: room.lastMessageText
      ? {
          text: room.lastMessageText,
          sender_id: room.lastMessageSenderId,
          sender_type: room.lastMessageSenderType,
          timestamp: room.lastMessageAt,
        }
      : null,
    metadata: room.metadata || {},
    created_at: room.createdAt,
    updated_at: room.updatedAt,
    participants: (room.participants || []).map((p) => ({
      user_id: p.userRef,
      user_type: p.userType === 'guest' ? 'Guest' : p.userType === 'admin' ? 'Admin' : 'User',
      socket_id: p.socketId,
      joined_at: p.joinedAt,
    })),
  };
}

function serializeMessage(msg, senderName = null) {
  if (!msg) return null;
  const id = msg.id;
  const senderId =
    msg.senderUserId ||
    msg.senderAdminId ||
    msg.senderRef ||
    (msg.senderUser && msg.senderUser.id) ||
    (msg.senderAdmin && msg.senderAdmin.id);

  let name = senderName;
  if (!name) {
    if (msg.senderType === 'bot') name = BOT_NAME;
    else if (msg.senderUser) name = msg.senderUser.fullName;
    else if (msg.senderAdmin) name = msg.senderAdmin.name || msg.senderAdmin.username;
    else name = 'Unknown';
  }

  return {
    id,
    _id: id,
    room_id: msg.roomId,
    message: msg.message,
    sender_id: senderId,
    sender_name: name,
    sender_type: msg.senderType,
    message_type: msg.messageType,
    is_read: msg.isRead,
    is_delivered: msg.isDelivered,
    is_from_user: msg.senderType === 'user',
    timestamp: msg.createdAt,
    created_at: msg.createdAt,
    bot_metadata: msg.senderType === 'bot' ? msg.botMetadata : undefined,
  };
}

async function findOrCreateRoom(userId, targetId, roomType = 'bot') {
  const roomId = generateRoomId(userId, targetId, roomType);
  const socketRoom = generateSocketRoom(roomId, roomType);
  const { userRef, userId: userFk } = roomUserFields(userId);

  let room = await prisma.chatRoom.findUnique({
    where: { roomId },
    include: { participants: true },
  });

  if (!room) {
    let adminIdValue = null;
    if (roomType === 'admin' && isUuid(String(targetId))) {
      adminIdValue = String(targetId);
    }

    room = await prisma.chatRoom.create({
      data: {
        roomId,
        roomType,
        userRef,
        userId: userFk,
        targetId: roomType === 'bot' ? 'bot' : String(targetId),
        adminId: adminIdValue,
        socketRoom,
        status: 'active',
        lastActivity: new Date(),
      },
      include: { participants: true },
    });
  } else if (room.status === 'closed' || room.status === 'inactive') {
    room = await prisma.chatRoom.update({
      where: { id: room.id },
      data: { status: 'active', lastActivity: new Date() },
      include: { participants: true },
    });
  }

  return room;
}

async function updateRoomActivity(room, message = null) {
  const data = {
    lastActivity: new Date(),
    messageCount: { increment: 1 },
  };

  if (message) {
    data.lastMessageText = String(message.text || '').substring(0, 100);
    data.lastMessageSenderId = message.sender_id != null ? String(message.sender_id) : null;
    data.lastMessageSenderType = message.sender_type || null;
    data.lastMessageAt = new Date();
  }

  return prisma.chatRoom.update({
    where: { id: room.id },
    data,
    include: { participants: true },
  });
}

async function createMessage(data) {
  const room = await prisma.chatRoom.findUnique({ where: { roomId: data.room_id } });
  const sender = messageSenderFields(data.sender_id, data.sender_type);

  const msg = await prisma.chatMessage.create({
    data: {
      roomId: data.room_id,
      chatRoomId: room?.id || null,
      message: data.message,
      senderType: data.sender_type,
      messageType: data.message_type || 'text',
      botMetadata: data.bot_metadata || {},
      metadata: data.metadata || {},
      ...sender,
    },
    include: {
      senderUser: true,
      senderAdmin: true,
    },
  });

  return msg;
}

async function getChatHistoryMessages(roomId, limit = 50, before = null) {
  const where = { roomId };
  if (before) {
    where.createdAt = { lt: new Date(before) };
  }

  const messages = await prisma.chatMessage.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      senderUser: true,
      senderAdmin: true,
    },
  });

  return messages.reverse().map((m) => serializeMessage(m));
}

async function getUnreadCount(roomId, userId) {
  return prisma.chatMessage.count({
    where: {
      roomId,
      isRead: false,
      senderRef: { not: String(userId) },
    },
  });
}

async function markAllAsRead(roomId, userId) {
  return prisma.chatMessage.updateMany({
    where: {
      roomId,
      isRead: false,
      senderRef: { not: String(userId) },
    },
    data: { isRead: true },
  });
}

async function getLatestMessage(roomId) {
  return prisma.chatMessage.findFirst({
    where: { roomId },
    orderBy: { createdAt: 'desc' },
    include: { senderUser: true, senderAdmin: true },
  });
}

async function getRoomStats(roomId) {
  const [total, userMessages, adminMessages, botMessages, unreadUser] = await Promise.all([
    prisma.chatMessage.count({ where: { roomId } }),
    prisma.chatMessage.count({ where: { roomId, senderType: 'user' } }),
    prisma.chatMessage.count({ where: { roomId, senderType: 'admin' } }),
    prisma.chatMessage.count({ where: { roomId, senderType: 'bot' } }),
    prisma.chatMessage.count({ where: { roomId, senderType: 'user', isRead: false } }),
  ]);

  const bounds = await prisma.chatMessage.aggregate({
    where: { roomId },
    _min: { createdAt: true },
    _max: { createdAt: true },
  });

  return {
    total_messages: total,
    user_messages: userMessages,
    admin_messages: adminMessages,
    bot_messages: botMessages,
    unread_user_messages: unreadUser,
    first_message: bounds._min.createdAt,
    last_message: bounds._max.createdAt,
  };
}

async function findOrCreateStatus(userId, userType = 'user') {
  const fields = statusUserFields(userId, userType);
  const existing = await prisma.userStatus.findUnique({ where: { userRef: fields.userRef } });
  if (existing) return existing;

  try {
    return await prisma.userStatus.create({
      data: {
        ...fields,
        isOnline: true,
        lastActivity: new Date(),
        lastSeen: new Date(),
        socketIds: [],
        activeRooms: [],
      },
    });
  } catch (err) {
    // Race: another request created it
    return prisma.userStatus.findUnique({ where: { userRef: fields.userRef } });
  }
}

async function addSocketId(status, socketId) {
  if (!socketId) return status;
  const socketIds = status.socketIds || [];
  if (socketIds.includes(socketId)) return status;
  return prisma.userStatus.update({
    where: { id: status.id },
    data: {
      socketIds: [...socketIds, socketId],
      isOnline: true,
      lastActivity: new Date(),
    },
  });
}

async function removeSocketId(status, socketId) {
  const socketIds = (status.socketIds || []).filter((id) => id !== socketId);
  const data = { socketIds };
  if (socketIds.length === 0) {
    data.isOnline = false;
    data.lastSeen = new Date();
  }
  return prisma.userStatus.update({ where: { id: status.id }, data });
}

async function joinRoomStatus(status, socketRoom) {
  const activeRooms = status.activeRooms || [];
  if (activeRooms.includes(socketRoom)) return status;
  return prisma.userStatus.update({
    where: { id: status.id },
    data: { activeRooms: [...activeRooms, socketRoom] },
  });
}

async function leaveRoomStatus(status, socketRoom) {
  return prisma.userStatus.update({
    where: { id: status.id },
    data: {
      activeRooms: (status.activeRooms || []).filter((id) => id !== socketRoom),
    },
  });
}

async function setOfflineStatus(status) {
  return prisma.userStatus.update({
    where: { id: status.id },
    data: {
      isOnline: false,
      lastSeen: new Date(),
      socketIds: [],
    },
  });
}

async function isUserOnline(userId) {
  const status = await prisma.userStatus.findUnique({ where: { userRef: String(userId) } });
  if (!status) return false;
  const lastActivity = status.lastActivity ? status.lastActivity.getTime() : 0;
  return status.isOnline && Date.now() - lastActivity <= OFFLINE_TIMEOUT;
}

async function getOnlineUsers(userType = null) {
  const where = { isOnline: true };
  if (userType) where.userType = mapPresenceType(userType);

  return prisma.userStatus.findMany({
    where,
    include: { user: true, admin: true },
  });
}

async function getUsersToMarkOffline() {
  const offlineThreshold = new Date(Date.now() - OFFLINE_TIMEOUT);
  return prisma.userStatus.findMany({
    where: {
      isOnline: true,
      lastActivity: { lt: offlineThreshold },
    },
    include: { user: true, admin: true },
  });
}

async function checkAndSetOfflineUsers() {
  const offlineThreshold = new Date(Date.now() - OFFLINE_TIMEOUT);
  return prisma.userStatus.updateMany({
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
}

async function addParticipant(room, userId, userType, socketId) {
  const userRef = String(userId);
  const existing = await prisma.chatRoomParticipant.findFirst({
    where: {
      chatRoomId: room.id,
      userRef,
      socketId: socketId || undefined,
    },
  });

  if (!existing) {
    await prisma.chatRoomParticipant.create({
      data: {
        chatRoomId: room.id,
        userRef,
        userType: mapParticipantType(userType),
        socketId: socketId || null,
      },
    });
  }

  return prisma.chatRoom.findUnique({
    where: { id: room.id },
    include: { participants: true },
  });
}

async function removeParticipant(room, userId, socketId = null) {
  const userRef = String(userId);
  if (socketId) {
    await prisma.chatRoomParticipant.deleteMany({
      where: { chatRoomId: room.id, userRef, socketId },
    });
  } else {
    await prisma.chatRoomParticipant.deleteMany({
      where: { chatRoomId: room.id, userRef },
    });
  }
  return prisma.chatRoom.findUnique({
    where: { id: room.id },
    include: { participants: true },
  });
}

async function closeInactiveRooms(inactivityMinutes = 30) {
  const threshold = new Date(Date.now() - inactivityMinutes * 60 * 1000);
  const result = await prisma.chatRoom.updateMany({
    where: {
      status: 'active',
      lastActivity: { lt: threshold },
    },
    data: { status: 'inactive' },
  });

  // Clear participants for rooms that became inactive
  const inactiveRooms = await prisma.chatRoom.findMany({
    where: {
      status: 'inactive',
      lastActivity: { lt: threshold },
    },
    select: { id: true },
  });
  if (inactiveRooms.length > 0) {
    await prisma.chatRoomParticipant.deleteMany({
      where: { chatRoomId: { in: inactiveRooms.map((r) => r.id) } },
    });
  }

  return { modifiedCount: result.count, count: result.count };
}

function userOwnsRoom(room, userId) {
  const id = String(userId);
  return room.userRef === id || room.userId === id || room.adminId === id;
}

/**
 * Chat Support Service - Handles all chat support business logic (Prisma)
 */
class ChatSupportService {
  static async startChatSupport(userId, chatType = 'bot', adminId = null) {
    try {
      console.log(`🆕 Starting chat support: userId=${userId}, chatType=${chatType}, adminId=${adminId}`);

      const targetId = chatType === 'bot' ? BOT_ID : adminId || 'admin_pool';
      console.log(`🆕 Creating room with targetId=${targetId}`);

      const room = await findOrCreateRoom(userId, targetId, chatType);
      console.log(`🆕 Room created/found: room_id=${room.roomId}, room_type=${room.roomType}, status=${room.status}`);

      try {
        const userStatus = await findOrCreateStatus(userId, 'user');
        await joinRoomStatus(userStatus, room.socketRoom);
      } catch (statusError) {
        console.log(`⚠️ Could not update user status (non-critical): ${statusError.message}`);
      }

      let chatHistory = await getChatHistoryMessages(room.roomId, 50);

      if (chatHistory.length === 0) {
        const welcomeMessage = await this.sendWelcomeMessage(room, chatType);
        chatHistory.push(welcomeMessage);
      }

      const unreadCount = await getUnreadCount(room.roomId, userId);

      return {
        success: true,
        data: {
          room: {
            room_id: room.roomId,
            socket_room: room.socketRoom,
            room_type: room.roomType,
            status: room.status,
          },
          messages: chatHistory,
          unread_count: unreadCount,
          is_new_chat: chatHistory.length <= 1,
        },
      };
    } catch (error) {
      throw new Error(`Failed to start chat support: ${error.message}`);
    }
  }

  static async sendWelcomeMessage(room, chatType) {
    let welcomeText;
    let senderType;
    let senderId;

    if (chatType === 'bot') {
      welcomeText =
        '👋 Chào bạn! Tôi là Trợ lý ảo của FireStore. Tôi có thể giúp bạn:\n\n' +
        '• Tìm kiếm sản phẩm\n' +
        '• Thông tin về đơn hàng\n' +
        '• Hỗ trợ thanh toán\n' +
        '• Chính sách đổi trả\n\n' +
        'Bạn cần hỗ trợ gì ạ? 😊';
      senderType = 'bot';
      senderId = room.userRef;
    } else {
      welcomeText =
        '👋 Chào mừng bạn đến với FireStore Support!\n\n' +
        'Tôi là nhân viên hỗ trợ, rất vui được giúp đỡ bạn. ' +
        'Vui lòng mô tả vấn đề của bạn, tôi sẽ phản hồi trong thời gian sớm nhất! 😊';
      senderType = 'admin';
      const admin = await prisma.admin.findFirst({
        orderBy: { createdAt: 'asc' },
      });
      senderId = admin ? admin.id : room.userRef;
    }

    const message = await createMessage({
      room_id: room.roomId,
      message: welcomeText,
      sender_id: senderId,
      sender_type: senderType,
      message_type: 'text',
      bot_metadata: chatType === 'bot' ? { response_type: 'greeting' } : {},
    });

    await updateRoomActivity(room, {
      text: welcomeText,
      sender_id: String(senderId),
      sender_type: senderType,
    });

    return serializeMessage(message);
  }

  static async sendMessage(roomId, userId, messageText, senderType = 'user') {
    try {
      const room = await prisma.chatRoom.findUnique({
        where: { roomId },
        include: { participants: true },
      });
      if (!room) throw new Error('Chat room not found');
      if (senderType === 'user' && !userOwnsRoom(room, userId)) {
        const err = new Error('Access denied to this chat room');
        err.status = 403;
        throw err;
      }

      const message = await createMessage({
        room_id: roomId,
        message: messageText,
        sender_id: userId,
        sender_type: senderType,
        message_type: 'text',
      });

      await updateRoomActivity(room, {
        text: messageText,
        sender_id: String(userId),
        sender_type: senderType,
      });

      let botResponse = null;
      if (room.roomType === 'bot' && senderType === 'user') {
        botResponse = await this.generateBotResponse(roomId, messageText, userId);
      }

      return {
        success: true,
        data: {
          user_message: serializeMessage(message),
          bot_response: botResponse,
        },
      };
    } catch (error) {
      throw new Error(`Failed to send message: ${error.message}`);
    }
  }

  static async generateBotResponse(roomId, userMessage, userId) {
    let responseText;
    let responseType = 'default';
    let confidenceScore = 0.8;

    let chatHistory = [];
    try {
      chatHistory = await getChatHistoryMessages(roomId, 10);
      chatHistory = chatHistory.map((msg) => ({
        message: msg.message,
        sender_type: msg.sender_type,
      }));
    } catch (error) {
      console.log('⚠️ Could not load chat history for context:', error.message);
    }

    try {
      const geminiResponse = await geminiService.generateResponse(userMessage, chatHistory, userId);

      if (geminiResponse && geminiResponse.text) {
        responseText = geminiResponse.text;
        responseType = geminiResponse.responseType || 'default';
        confidenceScore = geminiResponse.confidenceScore || 0.8;
        console.log(
          `✅ Gemini AI response generated (type: ${responseType}, confidence: ${confidenceScore.toFixed(2)})`
        );
      } else {
        console.log('⚠️ Gemini AI not available, using keyword-based fallback');
        throw new Error('Gemini not available');
      }
    } catch (error) {
      console.log('⚠️ Using keyword-based fallback response');
      const lowerMessage = userMessage.toLowerCase();

      if (lowerMessage.includes('chào') || lowerMessage.includes('hello') || lowerMessage.includes('hi')) {
        responseText = 'Chào bạn! Rất vui được hỗ trợ bạn. Bạn cần giúp gì ạ?';
        responseType = 'greeting';
      } else if (
        lowerMessage.includes('sản phẩm') ||
        lowerMessage.includes('áo') ||
        lowerMessage.includes('quần')
      ) {
        responseText =
          'Bạn đang tìm sản phẩm gì? Tôi có thể giúp bạn tìm kiếm theo:\n\n' +
          '• Tên sản phẩm\n' +
          '• Danh mục (áo, quần, phụ kiện...)\n' +
          '• Khoảng giá\n\n' +
          'Hãy cho tôi biết thêm chi tiết nhé!';
        responseType = 'product_info';
      } else if (lowerMessage.includes('đơn hàng') || lowerMessage.includes('order')) {
        responseText =
          'Để kiểm tra đơn hàng, bạn có thể:\n\n' +
          '1. Vào mục "Đơn hàng" trong tài khoản của bạn\n' +
          '2. Cung cấp mã đơn hàng để tôi tra cứu giúp bạn\n\n' +
          'Bạn cần hỗ trợ theo cách nào?';
        responseType = 'info';
      } else if (
        lowerMessage.includes('ship') ||
        lowerMessage.includes('giao hàng') ||
        lowerMessage.includes('vận chuyển')
      ) {
        responseText =
          '🚚 Thông tin vận chuyển:\n\n' +
          '• Nội thành HCM/HN: 1-2 ngày\n' +
          '• Các tỉnh thành khác: 3-5 ngày\n' +
          '• Miễn phí ship cho đơn từ 500k\n\n' +
          'Bạn cần thêm thông tin gì không?';
        responseType = 'shipping';
      } else if (
        lowerMessage.includes('thanh toán') ||
        lowerMessage.includes('payment') ||
        lowerMessage.includes('trả')
      ) {
        responseText =
          '💳 Các hình thức thanh toán:\n\n' +
          '• COD (thanh toán khi nhận hàng)\n' +
          '• Chuyển khoản ngân hàng\n' +
          '• VNPay/MoMo/ZaloPay\n' +
          '• Thẻ Visa/MasterCard\n\n' +
          'Bạn muốn thanh toán bằng hình thức nào?';
        responseType = 'info';
      } else if (
        lowerMessage.includes('đổi') ||
        lowerMessage.includes('trả') ||
        lowerMessage.includes('hoàn')
      ) {
        responseText =
          '🔄 Chính sách đổi trả:\n\n' +
          '• Đổi size trong 7 ngày\n' +
          '• Hoàn tiền nếu lỗi sản xuất\n' +
          '• Sản phẩm còn nguyên tem mác\n\n' +
          'Bạn cần đổi/trả sản phẩm nào?';
        responseType = 'support';
      } else if (
        lowerMessage.includes('admin') ||
        lowerMessage.includes('nhân viên') ||
        lowerMessage.includes('hỗ trợ thực')
      ) {
        responseText =
          'Tôi sẽ chuyển bạn đến nhân viên hỗ trợ. ' +
          'Vui lòng chọn "Chat với Admin" để được hỗ trợ trực tiếp từ nhân viên của chúng tôi.';
        responseType = 'support';
      } else if (lowerMessage.includes('cảm ơn') || lowerMessage.includes('thank')) {
        responseText =
          'Không có gì ạ! Rất vui vì đã giúp được bạn. ' +
          'Nếu cần hỗ trợ thêm, đừng ngại liên hệ nhé! 😊';
        responseType = 'greeting';
      } else {
        responseText =
          'Cảm ơn bạn đã liên hệ! Tôi chưa hiểu rõ câu hỏi của bạn.\n\n' +
          'Bạn có thể hỏi về:\n' +
          '• Sản phẩm và giá cả\n' +
          '• Đơn hàng và vận chuyển\n' +
          '• Thanh toán và đổi trả\n\n' +
          'Hoặc nhập "admin" để chat với nhân viên hỗ trợ.';
        responseType = 'help';
      }
    }

    const botMessage = await createMessage({
      room_id: roomId,
      message: responseText,
      sender_id: userId,
      sender_type: 'bot',
      message_type: 'text',
      bot_metadata: {
        response_type: responseType,
        confidence_score: confidenceScore,
        ai_generated: geminiService.isAvailable(),
      },
    });

    const room = await prisma.chatRoom.findUnique({ where: { roomId } });
    if (room) {
      await updateRoomActivity(room, {
        text: responseText,
        sender_id: 'bot',
        sender_type: 'bot',
      });
    }

    return serializeMessage(botMessage);
  }

  static async sendAdminResponse(roomId, adminId, messageText) {
    try {
      console.log(`📤 Admin ${adminId} sending message to room ${roomId}`);

      let room = await prisma.chatRoom.findUnique({
        where: { roomId },
        include: { participants: true },
      });
      if (!room) throw new Error(`Chat room not found: ${roomId}`);

      console.log(`📤 Room found: status=${room.status}, room_type=${room.roomType}`);

      if (room.status === 'inactive' || room.status === 'closed') {
        console.log(`📤 Reactivating room ${roomId} from status ${room.status} to active`);
        room = await prisma.chatRoom.update({
          where: { id: room.id },
          data: { status: 'active', lastActivity: new Date() },
          include: { participants: true },
        });
      }

      const message = await createMessage({
        room_id: roomId,
        message: messageText,
        sender_id: adminId,
        sender_type: 'admin',
        message_type: 'text',
      });

      console.log(`📤 Message created: ${message.id}`);

      room = await updateRoomActivity(room, {
        text: messageText,
        sender_id: String(adminId),
        sender_type: 'admin',
      });

      if (!room.adminId && isUuid(String(adminId))) {
        console.log(`📤 Assigning admin ${adminId} to room ${roomId}`);
        room = await prisma.chatRoom.update({
          where: { id: room.id },
          data: { adminId: String(adminId) },
          include: { participants: true },
        });
      }

      return {
        success: true,
        data: {
          message: serializeMessage(message),
        },
      };
    } catch (error) {
      console.error(`❌ Error in sendAdminResponse: ${error.message}`, error);
      throw new Error(`Failed to send admin response: ${error.message}`);
    }
  }

  static async getChatHistory(roomId, userId, limit = 50, before = null) {
    try {
      const room = await prisma.chatRoom.findUnique({ where: { roomId } });
      if (!room) throw new Error('Chat room not found');

      if (!userOwnsRoom(room, userId)) {
        throw new Error('Access denied to this chat room');
      }

      const messages = await getChatHistoryMessages(roomId, limit, before);
      await markAllAsRead(roomId, userId);

      return {
        success: true,
        data: {
          room_id: roomId,
          messages: messages.map((m) => ({
            id: m.id,
            message: m.message,
            sender_id: m.sender_id,
            sender_name: m.sender_name || (m.sender_type === 'bot' ? BOT_NAME : 'Unknown'),
            sender_type: m.sender_type,
            message_type: m.message_type,
            is_from_user: m.sender_type === 'user',
            timestamp: m.timestamp || m.created_at,
            is_read: m.is_read,
          })),
          has_more: messages.length === limit,
        },
      };
    } catch (error) {
      throw new Error(`Failed to get chat history: ${error.message}`);
    }
  }

  static async getUserChatRooms(userId) {
    try {
      const rooms = await prisma.chatRoom.findMany({
        where: {
          OR: [{ userRef: String(userId) }, ...(isUuid(String(userId)) ? [{ userId: String(userId) }] : [])],
          status: 'active',
        },
        orderBy: { lastActivity: 'desc' },
      });

      const roomsWithDetails = await Promise.all(
        rooms.map(async (room) => {
          const latestMessage = await getLatestMessage(room.roomId);
          const unreadCount = await getUnreadCount(room.roomId, userId);

          return {
            room_id: room.roomId,
            room_type: room.roomType,
            socket_room: room.socketRoom,
            status: room.status,
            last_activity: room.lastActivity,
            last_message: latestMessage
              ? {
                  text: latestMessage.message,
                  sender_type: latestMessage.senderType,
                  timestamp: latestMessage.createdAt,
                }
              : null,
            unread_count: unreadCount,
          };
        })
      );

      return {
        success: true,
        data: { rooms: roomsWithDetails },
      };
    } catch (error) {
      throw new Error(`Failed to get user chat rooms: ${error.message}`);
    }
  }

  static async getAdminChatRooms(adminId = null, status = 'active', page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;
      const where = { roomType: 'admin' };

      if (status === 'all') {
        // no status filter
      } else if (status === 'active') {
        where.status = { in: ['active', 'inactive'] };
      } else {
        where.status = status;
      }

      if (adminId) {
        where.adminId = String(adminId);
      }

      console.log('📋 Admin chat rooms query:', JSON.stringify(where));

      const allRooms = await prisma.chatRoom.findMany({
        select: { roomId: true, roomType: true, status: true, userRef: true },
      });
      console.log(`📋 DEBUG: Total rooms in DB: ${allRooms.length}`);
      allRooms.forEach((r) => {
        console.log(`   - ${r.roomId} | type: ${r.roomType} | status: ${r.status} | user: ${r.userRef}`);
      });

      const [rooms, total] = await Promise.all([
        prisma.chatRoom.findMany({
          where,
          include: { admin: true, user: true },
          orderBy: { lastActivity: 'desc' },
          skip,
          take: limit,
        }),
        prisma.chatRoom.count({ where }),
      ]);

      console.log(`📋 Found ${rooms.length} admin chat rooms matching query`);

      const roomsWithDetails = await Promise.all(
        rooms.map(async (room) => {
          const latestMessage = await getLatestMessage(room.roomId);
          const stats = await getRoomStats(room.roomId);

          let userInfo = null;
          if (room.user) {
            userInfo = {
              id: room.user.id,
              name: room.user.fullName,
              phone_number: room.user.phoneNumber,
              avatar: room.user.avatarUrl,
            };
          } else if (room.userRef) {
            if (isRegisteredUserId(room.userRef)) {
              const user = await prisma.user.findUnique({
                where: { id: room.userRef },
                select: { id: true, fullName: true, phoneNumber: true, avatarUrl: true },
              });
              if (user) {
                userInfo = {
                  id: user.id,
                  name: user.fullName,
                  phone_number: user.phoneNumber,
                  avatar: user.avatarUrl,
                };
              }
            }
            if (!userInfo) {
              userInfo = {
                id: room.userRef,
                name: 'Khách hàng',
                phone_number: null,
                avatar: null,
              };
            }
          }

          return {
            room_id: room.roomId,
            socket_room: room.socketRoom,
            user: userInfo,
            admin: room.admin
              ? {
                  id: room.admin.id,
                  username: room.admin.username,
                  name: room.admin.name,
                }
              : null,
            status: room.status,
            last_activity: room.lastActivity,
            last_message: latestMessage
              ? {
                  text: latestMessage.message,
                  sender_type: latestMessage.senderType,
                  timestamp: latestMessage.createdAt,
                }
              : null,
            stats,
          };
        })
      );

      return {
        success: true,
        data: {
          rooms: roomsWithDetails,
          pagination: {
            current_page: page,
            total_pages: Math.ceil(total / limit),
            total_rooms: total,
            has_next: page * limit < total,
            has_prev: page > 1,
          },
        },
      };
    } catch (error) {
      console.error('Error in getAdminChatRooms:', error);
      throw new Error(`Failed to get admin chat rooms: ${error.message}`);
    }
  }

  static async closeChatRoom(roomId, userId) {
    try {
      const room = await prisma.chatRoom.findUnique({ where: { roomId } });
      if (!room) throw new Error('Chat room not found');

      if (room.userRef !== String(userId) && room.userId !== String(userId)) {
        throw new Error('Access denied');
      }

      await prisma.chatRoom.update({
        where: { id: room.id },
        data: { status: 'closed' },
      });
      await prisma.chatRoomParticipant.deleteMany({ where: { chatRoomId: room.id } });

      const userStatus = await prisma.userStatus.findUnique({
        where: { userRef: String(userId) },
      });
      if (userStatus) {
        await leaveRoomStatus(userStatus, room.socketRoom);
      }

      return {
        success: true,
        data: { message: 'Chat room closed successfully' },
      };
    } catch (error) {
      throw new Error(`Failed to close chat room: ${error.message}`);
    }
  }

  static async handleUserOffline(userId, io) {
    try {
      const userStatus = await prisma.userStatus.findUnique({
        where: { userRef: String(userId) },
      });
      if (!userStatus) return;

      const activeRooms = userStatus.activeRooms || [];

      for (const socketRoom of activeRooms) {
        if (io) {
          io.to(socketRoom).emit('userLeftRoom', {
            userId,
            reason: 'offline',
            timestamp: new Date(),
          });
        }

        const room = await prisma.chatRoom.findFirst({ where: { socketRoom } });
        if (room) {
          await prisma.chatRoom.update({
            where: { id: room.id },
            data: { status: 'inactive' },
          });
          await removeParticipant(room, userId);
        }
      }

      await prisma.userStatus.update({
        where: { id: userStatus.id },
        data: {
          activeRooms: [],
          isOnline: false,
          lastSeen: new Date(),
          socketIds: [],
        },
      });

      return { success: true, closedRooms: activeRooms };
    } catch (error) {
      console.error('Error handling user offline:', error.message);
      return { success: false, error: error.message };
    }
  }

  static async joinSocketRoom(roomId, userId, socketId, userType = 'User') {
    try {
      let room = await prisma.chatRoom.findUnique({
        where: { roomId },
        include: { participants: true },
      });
      if (!room) throw new Error('Chat room not found');

      room = await addParticipant(room, userId, userType, socketId);

      const userStatus = await findOrCreateStatus(userId, mapParticipantType(userType));
      await joinRoomStatus(userStatus, room.socketRoom);
      await addSocketId(userStatus, socketId);

      return {
        success: true,
        data: {
          socket_room: room.socketRoom,
          participants: serializeRoom(room).participants,
        },
      };
    } catch (error) {
      throw new Error(`Failed to join socket room: ${error.message}`);
    }
  }

  static async leaveSocketRoom(roomId, userId, socketId) {
    try {
      const room = await prisma.chatRoom.findUnique({
        where: { roomId },
        include: { participants: true },
      });
      if (!room) return { success: true };

      await removeParticipant(room, userId, socketId);

      const userStatus = await prisma.userStatus.findUnique({
        where: { userRef: String(userId) },
      });
      if (userStatus) {
        await leaveRoomStatus(userStatus, room.socketRoom);
        await removeSocketId(userStatus, socketId);
      }

      return {
        success: true,
        data: { socket_room: room.socketRoom },
      };
    } catch (error) {
      throw new Error(`Failed to leave socket room: ${error.message}`);
    }
  }

  static async getOnlineAdmins() {
    try {
      const onlineAdminStatuses = await getOnlineUsers('admin');

      return {
        success: true,
        data: {
          online_admins: onlineAdminStatuses.map((status) => ({
            id: status.adminId || status.userRef,
            name: status.admin?.name || status.admin?.username || status.user?.fullName || 'Admin',
            avatar: status.user?.avatarUrl,
          })),
          count: onlineAdminStatuses.length,
        },
      };
    } catch (error) {
      throw new Error(`Failed to get online admins: ${error.message}`);
    }
  }

  // Expose helpers for controllers / server / routes
  static findRoomByRoomId(roomId) {
    return prisma.chatRoom.findUnique({
      where: { roomId },
      include: { participants: true, user: true, admin: true },
    });
  }

  static serializeRoom = serializeRoom;
  static serializeMessage = serializeMessage;
  static getChatHistoryMessages = getChatHistoryMessages;
  static getUnreadCount = getUnreadCount;
  static markAllAsRead = markAllAsRead;
  static getRoomStats = getRoomStats;
  static findOrCreateStatus = findOrCreateStatus;
  static addSocketId = addSocketId;
  static removeSocketId = removeSocketId;
  static joinRoomStatus = joinRoomStatus;
  static leaveRoomStatus = leaveRoomStatus;
  static setOfflineStatus = setOfflineStatus;
  static isUserOnline = isUserOnline;
  static getOnlineUsers = getOnlineUsers;
  static getUsersToMarkOffline = getUsersToMarkOffline;
  static checkAndSetOfflineUsers = checkAndSetOfflineUsers;
  static addParticipant = addParticipant;
  static removeParticipant = removeParticipant;
  static closeInactiveRooms = closeInactiveRooms;
  static findOrCreateRoom = findOrCreateRoom;
  static OFFLINE_TIMEOUT = OFFLINE_TIMEOUT;
  static isRegisteredUserId = isRegisteredUserId;
  static isUuid = isUuid;
}

module.exports = ChatSupportService;
