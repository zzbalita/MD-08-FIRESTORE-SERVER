const http = require("http");
const jwt = require("jsonwebtoken");
const { isAllowedOrigin } = require("./config/corsOrigins");
const { Server } = require("socket.io");
const app = require("./app");

const ChatSupportService = require('./services/chatSupportService');
const { prisma } = require('./config/prisma');
const { isRegisteredUserId } = require('./utils/serialize');
const { startOfflineChecker } = require('./middlewares/userActivity');

// 1. Tắt cache cho toàn bộ response (fix lỗi 304 thường gặp ở trình duyệt)
app.use((req, res, next) => {
  res.set("Cache-Control", "no-cache, no-store, must-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

const server = http.createServer(app);

// 2. Cấu hình Socket.io với danh sách CORS đầy đủ nhất từ cả 2 bản
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      callback(null, isAllowedOrigin(origin));
    },
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "ngrok-skip-browser-warning",
    ],
  },
  transports: ['websocket', 'polling'],
  allowEIO3: true
});

// 🟢 Quản lý người dùng đang kết nối: userId -> Set(socketIds)
const connectedUsers = new Map();

app.set("io", io);
app.set("connectedUsers", connectedUsers);

// Every socket must present a valid JWT (handshake auth.token or Authorization header).
// Identity used by the handlers below comes from the token, never from event payloads.
io.use((socket, next) => {
  const raw =
    socket.handshake.auth?.token ||
    String(socket.handshake.headers?.authorization || "").replace(/^Bearer\s+/i, "");
  if (!raw) return next(new Error("unauthorized"));
  try {
    const decoded = jwt.verify(raw, process.env.JWT_SECRET);
    if (decoded.scope === "guest") return next(new Error("unauthorized"));
    socket.data.authId = String(decoded.userId);
    socket.data.isStaff = decoded.role === "admin" || decoded.role === "staff";
    next();
  } catch {
    next(new Error("unauthorized"));
  }
});

const sessionSuffix = (sessionId) => String(sessionId || "").split("_").pop();

function ownsRoom(socket, room) {
  const id = socket.data.authId;
  return socket.data.isStaff || room.userRef === id || room.userId === id;
}

// 3. Xử lý các sự kiện Socket.io
io.on("connection", (socket) => {
  console.log("🟢 Socket connected:", socket.id);

  // ========================================
  // USER REGISTRATION & STATUS
  // ========================================

  // Đăng ký User khi vừa kết nối
  socket.on("register", async () => {
    const userId = socket.data.authId;

    try {
      if (!connectedUsers.has(userId)) {
        connectedUsers.set(userId, new Set());
      }
      connectedUsers.get(userId).add(socket.id);
      socket.data.userId = userId;
      socket.data.isGuest = !isRegisteredUserId(userId);
      socket.join(userId);

      // Only update user status in database for registered users (UUID)
      if (isRegisteredUserId(userId)) {
        const userStatus = await ChatSupportService.findOrCreateStatus(userId, 'user');
        await ChatSupportService.addSocketId(userStatus, socket.id);
      }

      console.log(`👤 Registered user ${userId} with socket ${socket.id}${socket.data.isGuest ? ' (guest)' : ''}`);

      socket.broadcast.emit('userOnline', {
        userId: userId,
        timestamp: new Date()
      });
    } catch (error) {
      console.error('Error registering user:', error.message);
    }
  });

  // Admin registration
  socket.on("adminConnect", async () => {
    if (!socket.data.isStaff) return;
    try {
      const adminId = socket.data.authId;
      console.log(`👨‍💼 Admin ${adminId} connected`);

      socket.data.userId = adminId;
      socket.data.userType = 'admin';
      socket.join('admin_room');

      const adminStatus = await ChatSupportService.findOrCreateStatus(adminId, 'admin');
      await ChatSupportService.addSocketId(adminStatus, socket.id);

      io.emit('adminOnline', {
        adminId: adminId,
        timestamp: new Date()
      });
    } catch (error) {
      console.error('Error connecting admin:', error.message);
    }
  });

  socket.on("joinUser", (userId) => {
    if (String(userId) !== socket.data.authId && !socket.data.isStaff) return;
    socket.join(`user_${userId}`);
    console.log(`👤 User ${userId} joined room user_${userId}`);
  });

  // ========================================
  // CHAT SUPPORT SOCKET EVENTS
  // ========================================

  socket.on("joinChatSupportRoom", async (data = {}) => {
    try {
      const { roomId } = data;
      const userId = socket.data.authId;
      const userType = socket.data.isStaff ? 'Admin' : 'User';
      const isGuestUser = !isRegisteredUserId(userId);
      const actualUserType = isGuestUser ? 'Guest' : userType;

      const room = await ChatSupportService.findRoomByRoomId(String(roomId || ""));
      if (!room || !ownsRoom(socket, room)) {
        socket.emit('error', { message: 'Chat room not found' });
        return;
      }

      socket.join(room.socketRoom);

      await ChatSupportService.addParticipant(room, userId, actualUserType, socket.id);

      if (!isGuestUser) {
        const userStatus = await ChatSupportService.findOrCreateStatus(userId, userType.toLowerCase());
        await ChatSupportService.joinRoomStatus(userStatus, room.socketRoom);
      }

      console.log(`💬 ${actualUserType} ${userId} joined chat room: ${room.socketRoom}`);

      socket.to(room.socketRoom).emit('userJoinedRoom', {
        userId: userId,
        userType: actualUserType,
        roomId: roomId,
        timestamp: new Date()
      });

      socket.emit('joinedRoom', {
        roomId: roomId,
        socketRoom: room.socketRoom,
        success: true
      });
    } catch (error) {
      console.error('Error joining chat support room:', error.message);
      socket.emit('error', { message: 'Could not join chat room' });
    }
  });

  socket.on("leaveChatSupportRoom", async (data = {}) => {
    try {
      const { roomId } = data;
      const userId = socket.data.authId;
      const isGuestUser = !isRegisteredUserId(userId);

      const room = await ChatSupportService.findRoomByRoomId(String(roomId || ""));
      if (!room) return;

      socket.leave(room.socketRoom);

      await ChatSupportService.removeParticipant(room, userId, socket.id);

      if (!isGuestUser) {
        const userStatus = await prisma.userStatus.findUnique({
          where: { userRef: String(userId) },
        });
        if (userStatus) {
          await ChatSupportService.leaveRoomStatus(userStatus, room.socketRoom);
        }
      }

      console.log(`💬 User ${userId} left chat room: ${room.socketRoom}`);

      socket.to(room.socketRoom).emit('userLeftRoom', {
        userId: userId,
        roomId: roomId,
        reason: 'left',
        timestamp: new Date()
      });
    } catch (error) {
      console.error('Error leaving chat support room:', error.message);
    }
  });

  socket.on("typing", async (data = {}) => {
    const { roomId, isTyping = true } = data;
    const userId = socket.data.authId;

    try {
      const room = await ChatSupportService.findRoomByRoomId(String(roomId || ""));
      if (room && socket.rooms.has(room.socketRoom)) {
        socket.to(room.socketRoom).emit("userTyping", {
          roomId: roomId,
          userId: userId,
          isTyping: isTyping
        });
      }
    } catch (error) {
      console.error('Error handling typing:', error.message);
    }
  });

  socket.on("stopTyping", async (data = {}) => {
    const { roomId } = data;
    const userId = socket.data.authId;

    try {
      const room = await ChatSupportService.findRoomByRoomId(String(roomId || ""));
      if (room && socket.rooms.has(room.socketRoom)) {
        socket.to(room.socketRoom).emit("userTyping", {
          roomId: roomId,
          userId: userId,
          isTyping: false
        });
      }
    } catch (error) {
      console.error('Error handling stop typing:', error.message);
    }
  });

  // ========================================
  // LEGACY CHAT EVENTS (For backward compatibility)
  // ========================================

  socket.on("joinChatSession", (data = {}) => {
    const { sessionId, chatType = 'bot' } = data;
    if (!socket.data.isStaff && !String(sessionId || "").includes(socket.data.authId)) return;
    const prefix = chatType === 'admin' ? 'admin_' : 'bot_';
    const roomName = `${prefix}${sessionSuffix(sessionId)}`;

    socket.join(roomName);
    console.log(`💬 Socket ${socket.id} joined ${chatType} session room: ${roomName}`);
  });

  socket.on("leaveChatSession", (data = {}) => {
    const { sessionId, chatType = 'bot' } = data;
    const prefix = chatType === 'admin' ? 'admin_' : 'bot_';
    const roomName = `${prefix}${sessionSuffix(sessionId)}`;

    socket.leave(roomName);
    console.log(`💬 Socket ${socket.id} left room: ${roomName}`);
  });

  socket.on("joinAdminChat", (data = {}) => {
    if (!socket.data.isStaff) return;
    const roomName = `admin_${sessionSuffix(data.sessionId)}`;
    socket.join(roomName);
    console.log(`👨‍💼 Admin joined room: ${roomName}`);
  });

  socket.on("newUserMessage", (data = {}) => {
    if (String(data.userId) !== socket.data.authId) return;
    const roomName = `admin_${sessionSuffix(data.sessionId)}`;
    socket.to(roomName).emit("newUserMessage", data);
    socket.to(`user_${data.userId}`).emit("messageSent", {
      sessionId: data.sessionId,
      messageId: data.messageId || Date.now().toString()
    });
  });

  socket.on("adminResponse", (data = {}) => {
    if (!socket.data.isStaff) return;
    const roomName = `admin_${sessionSuffix(data.sessionId)}`;
    const payload = {
      sessionId: data.sessionId,
      message: {
        message_id: data.messageId,
        text: data.text,
        is_user: false,
        timestamp: data.timestamp,
        admin_id: socket.data.authId
      }
    };
    socket.to(`user_${data.userId}`).emit("newAdminMessage", payload);
    socket.to(roomName).emit("newAdminMessage", payload);
  });

  socket.on("newBotMessage", (data = {}) => {
    if (!socket.data.isStaff) return;
    const botRoomName = `bot_${sessionSuffix(data.sessionId)}`;
    const payload = {
      sessionId: data.sessionId,
      message: {
        message_id: data.messageId,
        text: data.text,
        is_user: false,
        timestamp: data.timestamp,
        response_type: data.responseType,
        sub_answers: data.subAnswers || [],
        follow_up_questions: data.followUpQuestions || []
      }
    };
    socket.to(botRoomName).emit("newMessage", payload);
    socket.to(`user_${data.userId}`).emit("newMessage", payload);
  });

  // ========================================
  // DISCONNECT HANDLING
  // ========================================

  socket.on("disconnect", async () => {
    const userId = socket.data?.userId;
    const userType = socket.data?.userType || 'user';
    const isGuestUser = socket.data?.isGuest || !isRegisteredUserId(userId);

    console.log("🔴 Socket disconnected:", socket.id);

    if (userId) {
      if (connectedUsers.has(userId)) {
        const sockets = connectedUsers.get(userId);
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          connectedUsers.delete(userId);
        }
      }

      try {
        if (!isGuestUser) {
          const userStatus = await prisma.userStatus.findUnique({
            where: { userRef: String(userId) },
          });
          if (userStatus) {
            const updated = await ChatSupportService.removeSocketId(userStatus, socket.id);

            if ((updated.socketIds || []).length === 0) {
              console.log(`⏳ User ${userId} has no active sockets, will be marked offline in 2 minutes if inactive`);
            }
          }
        }

        socket.broadcast.emit('userDisconnected', {
          userId: userId,
          userType: userType,
          timestamp: new Date()
        });
      } catch (error) {
        console.error('Error handling disconnect:', error.message);
      }
    }
  });
});

// ========================================
// OFFLINE CHECKER INTERVAL
// ========================================

const offlineCheckerInterval = startOfflineChecker(io, 30000);

const handleOfflineUsersWithRoomClosure = async () => {
  try {
    const usersToMarkOffline = await ChatSupportService.getUsersToMarkOffline();

    for (const userStatus of usersToMarkOffline) {
      const userId = userStatus.userId || userStatus.adminId || userStatus.userRef;

      await ChatSupportService.handleUserOffline(userId, io);

      console.log(`📴 User ${userId} marked offline, chat rooms closed`);
    }

    await ChatSupportService.checkAndSetOfflineUsers();
  } catch (error) {
    console.error('Error in offline handler:', error.message);
  }
};

setInterval(handleOfflineUsersWithRoomClosure, 30000);

setInterval(async () => {
  try {
    const result = await ChatSupportService.closeInactiveRooms(30);
    if (result.modifiedCount > 0) {
      console.log(`🧹 Closed ${result.modifiedCount} inactive chat rooms`);
    }
  } catch (error) {
    console.error('Error closing inactive rooms:', error.message);
  }
}, 5 * 60 * 1000);

// ========================================
// SERVER STARTUP
// ========================================

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || "0.0.0.0";
const SERVER_URL = process.env.SERVER_URL || `http://localhost:${PORT}`;

server.listen(PORT, HOST, () => {
  console.log(`🚀 Server đang chạy tại http://localhost:${PORT}`);
  console.log(`🌐 LAN: ${SERVER_URL}`);
  console.log(`🔌 Socket.io đã sẵn sàng.`);
  console.log(`⏱️ Offline checker active (2 minute timeout)`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, closing server...');
  clearInterval(offlineCheckerInterval);
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});
