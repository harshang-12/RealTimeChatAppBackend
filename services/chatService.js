const mongoose = require("mongoose");
const Chat = require("../Models/Chat");
const Message = require("../Models/Message");
const User = require("../Models/User");
const { AppError } = require("../middleware/errorHandler");
const { assertValidObjectId } = require("../middleware/validate");

async function findOrCreateChat(userId, friendId) {
  let chat = await Chat.findOne({
    participants: {
      $all: [
        new mongoose.Types.ObjectId(userId),
        new mongoose.Types.ObjectId(friendId),
      ],
    },
  });

  if (!chat) {
    chat = await Chat.create({
      participants: [userId, friendId],
    });
  }

  return chat;
}

function getRawUserChatOverride(chat, userId) {
  if (!chat?.userSettings) return {};
  const key = userId.toString();
  if (typeof chat.userSettings.get === "function") {
    return chat.userSettings.get(key) || {};
  }
  return chat.userSettings[key] || {};
}

function resolveEffectiveChatSettings(user, chat, userId) {
  const globalSettings = user?.chatSettings || {};
  const override = getRawUserChatOverride(chat, userId);

  const overrideAutoDelete = override.autoDeleteAfter || "default";
  const overrideBackground =
    override.chatBackground !== undefined ? override.chatBackground : "default";

  const autoDeleteAfter =
    overrideAutoDelete !== "default"
      ? overrideAutoDelete
      : globalSettings.autoDeleteAfter || "never";

  const chatBackground =
    overrideBackground !== "default"
      ? overrideBackground
      : globalSettings.chatBackground || "";

  return {
    autoDeleteAfter,
    chatBackground,
    isPinned: Boolean(override.isPinned),
    pinnedAt: override.pinnedAt || null,
    isMuted: Boolean(override.isMuted),
    overrides: {
      autoDeleteAfter: overrideAutoDelete,
      chatBackground: overrideBackground,
    },
  };
}

async function applyAutoDeletePolicy(policy, userId, chatId) {
  if (policy === "2_days" || policy === "7_days") {
    const days = policy === "2_days" ? 2 : 7;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    await Message.updateMany(
      {
        chat: chatId,
        createdAt: { $lt: cutoff },
        deletedBy: { $ne: userId },
      },
      { $addToSet: { deletedBy: userId } }
    );
  } else if (policy === "immediately") {
    await Message.updateMany(
      {
        chat: chatId,
        seenBy: userId,
        deletedBy: { $ne: userId },
      },
      { $addToSet: { deletedBy: userId } }
    );
  }
}

async function getChatMessages({ userId, friendId, page = 1, limit = 20 }) {
  assertValidObjectId(friendId, "friend ID");

  const [chat, user] = await Promise.all([
    findOrCreateChat(userId, friendId),
    User.findById(userId).select("chatSettings").lean(),
  ]);

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const resolvedSettings = resolveEffectiveChatSettings(user, chat, userId);

  if (safePage === 1) {
    await applyAutoDeletePolicy(
      resolvedSettings.autoDeleteAfter,
      userId,
      chat._id
    );
  }

  const messages = await Message.find({
    chat: chat._id,
    deletedBy: { $ne: userId },
  })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(safeLimit)
    .populate("sender", "username avatar")
    .lean();

  if (resolvedSettings.autoDeleteAfter === "immediately" && messages.length > 0) {
    const fetchedIds = messages.map((m) => m._id);
    await Message.updateMany(
      { _id: { $in: fetchedIds } },
      { $addToSet: { seenBy: userId } }
    );
  }

  return {
    chatId: chat._id,
    participants: chat.participants,
    messages: messages.reverse(),
    page: safePage,
    limit: safeLimit,
    chatSettings: resolvedSettings,
  };
}

async function updatePerChatSettings(
  userId,
  friendId,
  { autoDeleteAfter, chatBackground, isPinned, isMuted }
) {
  assertValidObjectId(friendId, "friend ID");

  const validPolicies = ["default", "immediately", "2_days", "7_days", "never"];
  if (autoDeleteAfter !== undefined && !validPolicies.includes(autoDeleteAfter)) {
    throw new AppError("Invalid auto-delete option", 400);
  }

  if (
    autoDeleteAfter === undefined &&
    chatBackground === undefined &&
    isPinned === undefined &&
    isMuted === undefined
  ) {
    throw new AppError("No chat settings provided", 400);
  }

  const [chat, user] = await Promise.all([
    findOrCreateChat(userId, friendId),
    User.findById(userId).select("chatSettings").lean(),
  ]);

  const key = userId.toString();
  const existing = getRawUserChatOverride(chat, userId);
  const nextPinned =
    isPinned !== undefined ? Boolean(isPinned) : Boolean(existing.isPinned);

  const nextOverride = {
    autoDeleteAfter:
      autoDeleteAfter !== undefined
        ? autoDeleteAfter
        : existing.autoDeleteAfter || "default",
    chatBackground:
      chatBackground !== undefined
        ? String(chatBackground)
        : existing.chatBackground !== undefined
        ? existing.chatBackground
        : "default",
    isPinned: nextPinned,
    pinnedAt:
      isPinned !== undefined
        ? nextPinned
          ? new Date()
          : null
        : existing.pinnedAt || null,
    isMuted:
      isMuted !== undefined ? Boolean(isMuted) : Boolean(existing.isMuted),
  };

  chat.userSettings.set(key, nextOverride);
  await chat.save();

  const resolvedSettings = resolveEffectiveChatSettings(user, chat, userId);

  if (
    resolvedSettings.autoDeleteAfter === "2_days" ||
    resolvedSettings.autoDeleteAfter === "7_days"
  ) {
    await applyAutoDeletePolicy(resolvedSettings.autoDeleteAfter, userId, chat._id);
  } else if (resolvedSettings.autoDeleteAfter === "immediately") {
    await Message.updateMany(
      { chat: chat._id, deletedBy: { $ne: userId } },
      { $addToSet: { seenBy: userId } }
    );
  }

  return {
    chatId: chat._id,
    ...resolvedSettings,
  };
}

async function flushImmediateMessages(userId, friendId) {
  assertValidObjectId(friendId, "friend ID");

  const [user, chat] = await Promise.all([
    User.findById(userId).select("chatSettings").lean(),
    Chat.findOne({
      participants: {
        $all: [
          new mongoose.Types.ObjectId(userId),
          new mongoose.Types.ObjectId(friendId),
        ],
      },
    }).lean(),
  ]);

  if (!chat) return { flushed: false };

  const resolved = resolveEffectiveChatSettings(user, chat, userId);
  if (resolved.autoDeleteAfter !== "immediately") {
    return { flushed: false };
  }

  await Message.updateMany(
    { chat: chat._id, deletedBy: { $ne: userId } },
    { $addToSet: { deletedBy: userId } }
  );

  return { flushed: true };
}

async function sendRestMessage({
  userId,
  friendId,
  message,
  messageType = "text",
  fileType = null,
}) {
  assertValidObjectId(friendId, "friend ID");

  if (!message || message.trim().length === 0) {
    throw new AppError("Message cannot be empty", 400);
  }

  const chat = await findOrCreateChat(userId, friendId);

  const messageDoc = await Message.create({
    chat: chat._id,
    sender: userId,
    content: message,
    messageType,
    fileType,
  });

  chat.lastMessage = messageDoc._id;
  await chat.save();

  return messageDoc;
}

module.exports = {
  getChatMessages,
  updatePerChatSettings,
  flushImmediateMessages,
  sendRestMessage,
};
