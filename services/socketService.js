const { WebSocketServer } = require("ws");
const mongoose = require("mongoose");
const Chat = require("../Models/Chat");
const Message = require("../Models/Message");
const Friend = require("../Models/Friend");
const User = require("../Models/User");
const { WS_EVENTS, DELETE_MODES } = require("../constants/events");
const { registerSocketEmitter } = require("./realtimeRegistry");
const notificationService = require("./notificationService");

const ONLINE_NOTIFY_THRESHOLD_MS = 2 * 60 * 1000;

// Map<userId, Set<WebSocket>> to support multiple active tabs per user
const connectedUsers = new Map();

function isUserOnline(userId) {
  const sockets = connectedUsers.get(userId.toString());
  return Boolean(sockets && sockets.size > 0);
}

function addSocketForUser(userId, ws) {
  if (!connectedUsers.has(userId)) {
    connectedUsers.set(userId, new Set());
  }
  connectedUsers.get(userId).add(ws);
}

function removeSocketForUser(userId, ws) {
  const sockets = connectedUsers.get(userId);
  if (!sockets) return false;
  sockets.delete(ws);
  if (sockets.size === 0) {
    connectedUsers.delete(userId);
    return true;
  }
  return false;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sendError(ws, error) {
  sendJson(ws, { status: "error", error });
}

function sendSuccess(ws, message) {
  sendJson(ws, { status: "success", message });
}

function emitToUser(userId, payload) {
  const sockets = connectedUsers.get(userId.toString());
  if (!sockets) return;
  sockets.forEach((socket) => sendJson(socket, payload));
}

function broadcastToParticipants(participants, payload) {
  participants.forEach((participantId) => {
    emitToUser(participantId.toString(), payload);
  });
}

function formatMessagePreview(messageType, content) {
  if (messageType === "image") return "Sent a photo";
  if (messageType === "video") return "Sent a video";
  if (messageType === "document") return "Sent a document";
  if (!content) return "Sent a message";
  return content.length > 80 ? `${content.slice(0, 77)}...` : content;
}

async function notifyMessageRecipients({ chat, senderId, messageType, content }) {
  try {
    const sender = await User.findById(senderId).select("name username").lean();
    const senderName = sender?.name || sender?.username || "Someone";
    const preview = formatMessagePreview(messageType, content);

    const recipients = chat.participants
      .map((p) => p.toString())
      .filter((id) => id !== senderId.toString());

    await Promise.all(
      recipients.map(async (recipientId) => {
        const recipientSettings =
          chat.userSettings?.get?.(recipientId) ||
          chat.userSettings?.[recipientId];
        if (recipientSettings?.isMuted) {
          return;
        }

        if (!isUserOnline(recipientId)) {
          await notificationService.upsertNotification({
            recipientId,
            actorId: senderId,
            type: "new_message",
            title: `New message from ${senderName}`,
            message: preview,
            chatId: chat._id,
          });
        } else {
          emitToUser(recipientId, {
            type: WS_EVENTS.MESSAGE_ALERT,
            chatId: chat._id,
            senderId,
            senderName,
            preview,
          });
        }
      })
    );
  } catch {
    // Non-critical notification failure
  }
}

async function broadcastUserPresence(userId, status) {
  try {
    const prevUser = await User.findById(userId)
      .select("status lastSeen name username")
      .lean();
    const lastSeen = new Date();
    await User.findByIdAndUpdate(userId, { status, lastSeen });

    const friendships = await Friend.find({ user: userId })
      .select("friend")
      .lean();

    friendships.forEach(({ friend }) => {
      emitToUser(friend.toString(), {
        type: WS_EVENTS.USER_STATUS,
        userId,
        status,
        lastSeen,
      });
    });

    const awayDuration = prevUser?.lastSeen
      ? Date.now() - new Date(prevUser.lastSeen).getTime()
      : Infinity;

    if (
      status === "online" &&
      prevUser?.status === "offline" &&
      awayDuration >= ONLINE_NOTIFY_THRESHOLD_MS
    ) {
      const actorName = prevUser.name || prevUser.username || "A friend";
      const userChats = await Chat.find({ participants: userId })
        .select("participants userSettings")
        .lean();
      const mutedByFriend = new Set();
      userChats.forEach((c) => {
        const other = (c.participants || []).find(
          (p) => p.toString() !== userId.toString()
        );
        if (!other) return;
        const otherKey = other.toString();
        if (c.userSettings?.[otherKey]?.isMuted) {
          mutedByFriend.add(otherKey);
        }
      });

      await Promise.all(
        friendships
          .filter(({ friend }) => !mutedByFriend.has(friend.toString()))
          .map(({ friend }) =>
            notificationService.upsertNotification({
              recipientId: friend.toString(),
              actorId: userId,
              type: "user_online",
              title: `${actorName} is back online`,
              message: `${actorName} just came online — say hello!`,
            })
          )
      );
    }
  } catch {
    // Non-critical presence update failure
  }
}

registerSocketEmitter({ emitToUser, isUserOnline });

function initializeWebSocket(server) {
  const wss = new WebSocketServer({ server });
  console.log("⚡ WebSocket server initialized");

  wss.on("connection", (ws) => {
    let currentUserId = null;

    ws.on("message", async (raw) => {
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return sendError(ws, "Invalid JSON format");
      }

      try {
        switch (payload.type) {
          case WS_EVENTS.AUTHENTICATE:
            return await handleAuthentication(payload);

          case WS_EVENTS.CHAT:
            return await handleIncomingMessage(payload);

          case WS_EVENTS.UPDATE_MESSAGE:
            return await handleUpdateMessage(payload);

          case WS_EVENTS.DELETE_MESSAGE:
            return await handleDeleteMessage(payload);

          case WS_EVENTS.DELETE_MESSAGES:
            return await handleDeleteMessages(payload);

          case WS_EVENTS.FORWARD_MESSAGES:
            return await handleForwardMessages(payload);

          case WS_EVENTS.TYPING:
            return handleTypingEvent(payload, true);

          case WS_EVENTS.STOP_TYPING:
            return handleTypingEvent(payload, false);

          default:
            return sendError(ws, "Unknown event type");
        }
      } catch (err) {
        console.error("WebSocket handler error:", err);
        return sendError(ws, "Internal server error");
      }
    });

    ws.on("close", () => {
      if (!currentUserId) return;
      const isLastConnection = removeSocketForUser(currentUserId, ws);
      if (isLastConnection) {
        broadcastUserPresence(currentUserId, "offline");
      }
    });

    async function handleAuthentication({ userId }) {
      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return sendError(ws, "Authentication failed: Invalid userId");
      }

      currentUserId = userId.toString();
      addSocketForUser(currentUserId, ws);
      sendSuccess(ws, "Authenticated");
      await broadcastUserPresence(currentUserId, "online");
    }

    async function handleIncomingMessage({
      chatId,
      senderId,
      content,
      messageType,
      fileType,
    }) {
      if (!chatId || !senderId || !content) {
        return sendError(ws, "Invalid chat message fields");
      }
      if (!currentUserId || senderId !== currentUserId) {
        return sendError(ws, "Not authenticated for this action");
      }

      const chat = await Chat.findById(chatId);
      if (!chat) return sendError(ws, "Chat not found");

      const message = await Message.create({
        chat: chatId,
        sender: senderId,
        content,
        messageType: messageType || "text",
        fileType: fileType || null,
      });

      chat.lastMessage = message._id;
      await chat.save();

      broadcastToParticipants(chat.participants, {
        type: WS_EVENTS.CHAT,
        chatId,
        message: {
          _id: message._id,
          sender: senderId,
          content,
          messageType: message.messageType,
          fileType: message.fileType,
          isForwarded: false,
          createdAt: message.createdAt,
          updatedAt: message.updatedAt,
        },
      });

      notifyMessageRecipients({
        chat,
        senderId,
        messageType: message.messageType,
        content,
      });
    }

    async function handleUpdateMessage({
      messageId,
      content,
      messageType,
      fileType,
    }) {
      if (!messageId || !content) {
        return sendError(ws, "Invalid update payload");
      }
      if (!currentUserId) return sendError(ws, "Not authenticated");

      const message = await Message.findById(messageId);
      if (!message) return sendError(ws, "Message not found");
      if (message.sender.toString() !== currentUserId) {
        return sendError(ws, "Not allowed to edit this message");
      }

      message.content = content;
      if (messageType) message.messageType = messageType;
      if (fileType !== undefined) message.fileType = fileType;
      await message.save();

      const chat = await Chat.findById(message.chat);
      if (!chat) return sendError(ws, "Chat not found");

      broadcastToParticipants(chat.participants, {
        type: WS_EVENTS.UPDATE_MESSAGE,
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

    async function handleDeleteMessage({
      messageId,
      deleteFor = DELETE_MODES.FOR_EVERYONE,
    }) {
      if (!messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
        return sendError(ws, "Invalid delete payload");
      }
      if (!currentUserId) return sendError(ws, "Not authenticated");
      if (
        deleteFor !== DELETE_MODES.FOR_ME &&
        deleteFor !== DELETE_MODES.FOR_EVERYONE
      ) {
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

      if (deleteFor === DELETE_MODES.FOR_ME) {
        await Message.updateOne(
          { _id: messageId },
          { $addToSet: { deletedBy: currentUserId } }
        );
        emitToUser(currentUserId, {
          type: WS_EVENTS.DELETE_MESSAGE,
          chatId: chat._id,
          messageId,
        });
        return;
      }

      const deletedLastMessage = chat.lastMessage?.toString() === messageId;
      await Message.findByIdAndDelete(messageId);

      if (deletedLastMessage) {
        const latest = await Message.find({ chat: chat._id })
          .sort({ createdAt: -1 })
          .limit(1);
        chat.lastMessage = latest[0]?._id || null;
        await chat.save();
      }

      broadcastToParticipants(chat.participants, {
        type: WS_EVENTS.DELETE_MESSAGE,
        chatId: chat._id,
        messageId,
      });
    }

    async function handleDeleteMessages({
      messageIds,
      deleteFor = DELETE_MODES.FOR_EVERYONE,
    }) {
      if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return sendError(ws, "Invalid delete payload");
      }
      if (!currentUserId) return sendError(ws, "Not authenticated");
      if (
        deleteFor !== DELETE_MODES.FOR_ME &&
        deleteFor !== DELETE_MODES.FOR_EVERYONE
      ) {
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

        if (deleteFor === DELETE_MODES.FOR_ME) {
          await Message.updateMany(
            { _id: { $in: deletedIds } },
            { $addToSet: { deletedBy: currentUserId } }
          );
          emitToUser(currentUserId, {
            type: WS_EVENTS.DELETE_MESSAGES,
            chatId: chat._id,
            messageIds: deletedIds,
          });
          continue;
        }

        await Message.deleteMany({ _id: { $in: deletedIds } });

        if (
          chat.lastMessage &&
          deletedIds.includes(chat.lastMessage.toString())
        ) {
          const latest = await Message.find({ chat: chat._id })
            .sort({ createdAt: -1 })
            .limit(1);
          chat.lastMessage = latest[0]?._id || null;
          await chat.save();
        }

        broadcastToParticipants(chat.participants, {
          type: WS_EVENTS.DELETE_MESSAGES,
          chatId: chat._id,
          messageIds: deletedIds,
        });
      }
    }

    async function handleForwardMessages({ messageIds, targetFriendIds }) {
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
        (id) =>
          mongoose.Types.ObjectId.isValid(id) && id.toString() !== currentUserId
      );

      if (validMsgIds.length === 0 || validFriendIds.length === 0) {
        return sendError(ws, "No valid messages or recipients selected");
      }

      const sourceMessages = await Message.find({
        _id: { $in: validMsgIds },
      }).sort({ createdAt: 1 });
      if (sourceMessages.length === 0) {
        return sendError(ws, "Messages not found");
      }

      const sourceChatIds = [
        ...new Set(sourceMessages.map((m) => m.chat.toString())),
      ];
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
            type: WS_EVENTS.CHAT,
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

        const lastForwarded = forwardableMessages[forwardableMessages.length - 1];
        if (lastForwarded) {
          notifyMessageRecipients({
            chat: targetChat,
            senderId: currentUserId,
            messageType: lastForwarded.messageType || "text",
            content:
              forwardableMessages.length > 1
                ? `Forwarded ${forwardableMessages.length} messages`
                : lastForwarded.content,
          });
        }
      }

      sendJson(ws, {
        type: WS_EVENTS.FORWARD_SUCCESS,
        count: forwardableMessages.length,
        targetCount: allowedFriendIds.length,
      });
    }

    function handleTypingEvent({ chatId, senderId }, isTyping) {
      if (!chatId || !senderId) return;

      Chat.findById(chatId)
        .then((chat) => {
          if (!chat) return;
          broadcastToParticipants(chat.participants, {
            type: isTyping ? WS_EVENTS.TYPING : WS_EVENTS.STOP_TYPING,
            chatId,
            senderId,
          });
        })
        .catch(() => {});
    }
  });
}

module.exports = initializeWebSocket;
