const { WebSocketServer } = require("ws");
const Chat = require("./Models/Chat");
const Message = require("./Models/Message");

const connectedUsers = new Map();

const initializeWebSocket = (server) => {
  const wss = new WebSocketServer({ server });
  console.log("⚡ WebSocket server initialized");

  wss.on("connection", (ws) => {
    console.log("🔌 Client connected");
    let currentUserId = null;

    ws.on("message", async (data) => {
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        return sendError(ws, "Invalid JSON format");
      }

      const { type } = payload;

      switch (type) {
        case "authenticate":
          return handleAuthentication(ws, payload);

        case "chat":
          return handleIncomingMessage(ws, payload);

        case "update_message":
          return handleUpdateMessage(ws, payload);

        case "delete_message":
          return handleDeleteMessage(ws, payload);

        case "typing":
          return handleTypingEvent(payload, true);

        case "stop_typing":
          return handleTypingEvent(payload, false);

        default:
          return sendError(ws, "Unknown event type");
      }
    });

    ws.on("close", () => {
      console.log("🔌 Client disconnected");
      if (currentUserId) {
        connectedUsers.delete(currentUserId);
        console.log(`👋 User disconnected: ${currentUserId}`);
      }
    });

    // ===== Event Handlers =====
    function handleAuthentication(ws, { userId }) {
      if (!userId) return sendError(ws, "Authentication failed: Missing userId");
      currentUserId = userId;
      connectedUsers.set(userId, ws);
      sendSuccess(ws, "Authenticated");
      console.log(`🔐 Authenticated user: ${userId}`);
    }

    async function handleIncomingMessage(ws, { chatId, senderId, content, messageType, fileType }) {

      console.log( "chatId:", chatId, "senderId:", senderId, "content:", content, "messageType:", messageType, "fileType:", fileType);
      
      if (!chatId || !senderId || !content)
        return sendError(ws, "Invalid chat message fields");

      if (!currentUserId || senderId !== currentUserId)
        return sendError(ws, "Not authenticated for this action");

      const chat = await Chat.findById(chatId);
      if (!chat) return sendError(ws, "Chat not found");

      const message = await Message.create({
        chat: chatId,
        sender: senderId,
        content,
        messageType: messageType || "text",
        fileType: fileType || null,
      });

      // update last message reference
      chat.lastMessage = message._id;
      await chat.save();

      broadcastToParticipants(chat.participants, {
        type: "chat",
        chatId,
        message: {
          _id: message._id,
          sender: senderId,
          content,
          messageType: message.messageType,
          fileType: message.fileType,
          createdAt: message.createdAt,
        },
      });
    }

    // ===== Update an existing message =====
    async function handleUpdateMessage(ws, { messageId, content, messageType, fileType }) {
      if (!messageId || !content) return sendError(ws, "Invalid update payload");
      if (!currentUserId) return sendError(ws, "Not authenticated");

      const message = await Message.findById(messageId);
      if (!message) return sendError(ws, "Message not found");
      if (message.sender.toString() !== currentUserId) return sendError(ws, "Not allowed to edit this message");

      message.content = content;
      if (messageType) message.messageType = messageType;
      if (fileType !== undefined) message.fileType = fileType;
      await message.save();

      const chat = await Chat.findById(message.chat);
      if (!chat) return sendError(ws, "Chat not found");

      broadcastToParticipants(chat.participants, {
        type: "update_message",
        chatId: chat._id,
        message: {
          _id: message._id,
          content: message.content,
          messageType: message.messageType,
          fileType: message.fileType,
          updatedAt: message.updatedAt,
        },
      });
    }

    // ===== Delete a message =====
    async function handleDeleteMessage(ws, { messageId }) {
      if (!messageId) return sendError(ws, "Invalid delete payload");
      if (!currentUserId) return sendError(ws, "Not authenticated");

      const message = await Message.findById(messageId);
      if (!message) return sendError(ws, "Message not found");
      if (message.sender.toString() !== currentUserId) return sendError(ws, "Not allowed to delete this message");

      const chat = await Chat.findById(message.chat);
      if (!chat) return sendError(ws, "Chat not found");

      const deletedLastMessage = chat.lastMessage?.toString() === messageId;

      await Message.findByIdAndDelete(messageId);

      if (deletedLastMessage) {
        const latest = await Message.find({ chat: chat._id }).sort({ createdAt: -1 }).limit(1);
        chat.lastMessage = latest[0]?._id || null;
        await chat.save();
      }

      broadcastToParticipants(chat.participants, {
        type: "delete_message",
        chatId: chat._id,
        messageId,
      });
    }

    // ===== Typing Indicator Events =====
    function handleTypingEvent({ chatId, senderId }, isTyping) {
      if (!chatId || !senderId) return;

      Chat.findById(chatId)
        .then((chat) => {
          if (!chat) return;
          broadcastToParticipants(chat.participants, {
            type: isTyping ? "typing" : "stop_typing",
            chatId,
            senderId,
          });
        })
        .catch(() => {});
    }

    // ===== Helpers =====
    function sendError(ws, error) {
      ws.send(JSON.stringify({ status: "error", error }));
    }

    function sendSuccess(ws, message) {
      ws.send(JSON.stringify({ status: "success", message }));
    }

    function broadcastToParticipants(participants, payload) {
      participants.forEach((participantId) => {
        const socket = connectedUsers.get(participantId.toString());
        if (socket && socket.readyState === ws.OPEN) {
          socket.send(JSON.stringify(payload));
        }
      });
    }
  });
};

module.exports = initializeWebSocket;
