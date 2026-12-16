const { WebSocketServer } = require("ws");
const mongoose = require("mongoose");
const Chat = require("./Models/Chat");
const Message = require("./Models/Message");
const Friend = require("./Models/Friend");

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

        case "delete_messages":
          return handleDeleteMessages(ws, payload);

        case "forward_messages":
          return handleForwardMessages(ws, payload);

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

    // ===== Delete a message ("for_me" or "for_everyone") =====
    async function handleDeleteMessage(ws, { messageId, deleteFor = "for_everyone" }) {
      if (!messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
        return sendError(ws, "Invalid delete payload");
      }
      if (!currentUserId) return sendError(ws, "Not authenticated");
      if (deleteFor !== "for_me" && deleteFor !== "for_everyone") {
        return sendError(ws, "Invalid delete mode");
      }

      const message = await Message.findById(messageId);
      if (!message) return sendError(ws, "Message not found");

      const chat = await Chat.findById(message.chat);
      if (!chat) return sendError(ws, "Chat not found");

      const isParticipant = chat.participants.some(
        (p) => p.toString() === currentUserId
      );
      if (!isParticipant) {
        return sendError(ws, "Not allowed to delete this message");
      }

      if (deleteFor === "for_me") {
        await Message.updateOne(
          { _id: messageId },
          { $addToSet: { deletedBy: currentUserId } }
        );

        ws.send(
          JSON.stringify({
            type: "delete_message",
            chatId: chat._id,
            messageId,
          })
        );
        return;
      }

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

    // ===== Bulk delete selected messages ("for_me" or "for_everyone") =====
    async function handleDeleteMessages(ws, { messageIds, deleteFor = "for_everyone" }) {
      if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return sendError(ws, "Invalid delete payload");
      }
      if (!currentUserId) return sendError(ws, "Not authenticated");
      if (deleteFor !== "for_me" && deleteFor !== "for_everyone") {
        return sendError(ws, "Invalid delete mode");
      }

      const validIds = [...new Set(messageIds)].filter((id) =>
        mongoose.Types.ObjectId.isValid(id)
      );
      if (validIds.length === 0) {
        return sendError(ws, "No valid message IDs provided");
      }

      const foundMessages = await Message.find({
        _id: { $in: validIds },
      }).select("_id chat");

      if (foundMessages.length === 0) {
        return sendError(ws, "Messages not found");
      }

      const chatIds = [...new Set(foundMessages.map((m) => m.chat.toString()))];
      const userChats = await Chat.find({
        _id: { $in: chatIds },
        participants: currentUserId,
      });
      const chatMap = new Map(userChats.map((c) => [c._id.toString(), c]));
      const allowedMessages = foundMessages.filter((m) =>
        chatMap.has(m.chat.toString())
      );

      if (allowedMessages.length === 0) {
        return sendError(ws, "Not allowed to delete selected messages");
      }

      const idsByChat = new Map();
      allowedMessages.forEach((msg) => {
        const chatKey = msg.chat.toString();
        if (!idsByChat.has(chatKey)) idsByChat.set(chatKey, []);
        idsByChat.get(chatKey).push(msg._id.toString());
      });

      for (const [chatKey, deletedIds] of idsByChat.entries()) {
        const chat = chatMap.get(chatKey);
        if (!chat) continue;

        if (deleteFor === "for_me") {
          await Message.updateMany(
            { _id: { $in: deletedIds } },
            { $addToSet: { deletedBy: currentUserId } }
          );

          ws.send(
            JSON.stringify({
              type: "delete_messages",
              chatId: chat._id,
              messageIds: deletedIds,
            })
          );
          continue;
        }

        await Message.deleteMany({ _id: { $in: deletedIds } });

        if (chat.lastMessage && deletedIds.includes(chat.lastMessage.toString())) {
          const latest = await Message.find({ chat: chat._id }).sort({ createdAt: -1 }).limit(1);
          chat.lastMessage = latest[0]?._id || null;
          await chat.save();
        }

        broadcastToParticipants(chat.participants, {
          type: "delete_messages",
          chatId: chat._id,
          messageIds: deletedIds,
        });
      }
    }

    // ===== Forward one or more messages to one or more friends =====
    async function handleForwardMessages(ws, { messageIds, targetFriendIds }) {
      if (!currentUserId) return sendError(ws, "Not authenticated");
      if (
        !Array.isArray(messageIds) ||
        messageIds.length === 0 ||
        !Array.isArray(targetFriendIds) ||
        targetFriendIds.length === 0
      ) {
        return sendError(ws, "Invalid forward payload");
      }

      const validMsgIds = [...new Set(messageIds)].filter((id) =>
        mongoose.Types.ObjectId.isValid(id)
      );
      const validFriendIds = [...new Set(targetFriendIds)].filter(
        (id) => mongoose.Types.ObjectId.isValid(id) && id.toString() !== currentUserId
      );

      if (validMsgIds.length === 0 || validFriendIds.length === 0) {
        return sendError(ws, "No valid messages or recipients selected");
      }

      // Fetch source messages in chronological order
      const sourceMessages = await Message.find({ _id: { $in: validMsgIds } }).sort({
        createdAt: 1,
      });
      if (sourceMessages.length === 0) {
        return sendError(ws, "Messages not found");
      }

      // Verify user is a participant of each source message's chat
      const sourceChatIds = [...new Set(sourceMessages.map((m) => m.chat.toString()))];
      const userChats = await Chat.find({
        _id: { $in: sourceChatIds },
        participants: currentUserId,
      }).select("_id");
      const allowedChatSet = new Set(userChats.map((c) => c._id.toString()));
      const forwardableMessages = sourceMessages.filter((m) =>
        allowedChatSet.has(m.chat.toString())
      );

      if (forwardableMessages.length === 0) {
        return sendError(ws, "Not allowed to forward selected messages");
      }

      // Verify target recipients are friends of currentUserId
      const friendships = await Friend.find({
        user: currentUserId,
        friend: { $in: validFriendIds },
      }).select("friend");
      const allowedFriendIds = friendships.map((f) => f.friend.toString());

      if (allowedFriendIds.length === 0) {
        return sendError(ws, "No valid friends selected");
      }

      for (const friendId of allowedFriendIds) {
        let targetChat = await Chat.findOne({
          participants: {
            $all: [
              new mongoose.Types.ObjectId(currentUserId),
              new mongoose.Types.ObjectId(friendId),
            ],
          },
        });

        if (!targetChat) {
          targetChat = await Chat.create({
            participants: [currentUserId, friendId],
          });
        }

        for (const srcMsg of forwardableMessages) {
          const forwarded = await Message.create({
            chat: targetChat._id,
            sender: currentUserId,
            content: srcMsg.content,
            messageType: srcMsg.messageType || "text",
            fileType: srcMsg.fileType || null,
            isForwarded: true,
          });

          targetChat.lastMessage = forwarded._id;

          broadcastToParticipants(targetChat.participants, {
            type: "chat",
            chatId: targetChat._id,
            message: {
              _id: forwarded._id,
              sender: currentUserId,
              content: forwarded.content,
              messageType: forwarded.messageType,
              fileType: forwarded.fileType,
              isForwarded: true,
              createdAt: forwarded.createdAt,
              updatedAt: forwarded.updatedAt,
            },
          });
        }

        await targetChat.save();
      }

      ws.send(
        JSON.stringify({
          type: "forward_success",
          count: forwardableMessages.length,
          targetCount: allowedFriendIds.length,
        })
      );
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
