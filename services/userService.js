const mongoose = require("mongoose");
const User = require("../Models/User");
const Friend = require("../Models/Friend");
const FriendRequest = require("../Models/FriendRequest");
const Chat = require("../Models/Chat");
const Message = require("../Models/Message");
const { AppError } = require("../middleware/errorHandler");
const { assertValidObjectId, escapeRegex } = require("../middleware/validate");
const { RELATION_STATUS } = require("../constants/events");
const notificationService = require("./notificationService");

async function getProfile(userId) {
  const user = await User.findById(userId).select("-password");
  if (!user) {
    throw new AppError("User not found", 404);
  }
  return user;
}

async function getUserPublicProfile(requesterId, targetUserId) {
  assertValidObjectId(targetUserId, "user ID");

  const [targetUser, friendRecord, sentReq, receivedReq, chat] = await Promise.all([
    User.findById(targetUserId)
      .select("username name email avatar bio status lastSeen createdAt")
      .lean(),
    Friend.findOne({ user: requesterId, friend: targetUserId }).lean(),
    FriendRequest.findOne({ sender: requesterId, receiver: targetUserId }).lean(),
    FriendRequest.findOne({ sender: targetUserId, receiver: requesterId }).lean(),
    Chat.findOne({
      participants: {
        $all: [
          new mongoose.Types.ObjectId(requesterId),
          new mongoose.Types.ObjectId(targetUserId),
        ],
      },
    }).lean(),
  ]);

  if (!targetUser) {
    throw new AppError("User not found", 404);
  }

  let relationStatus = RELATION_STATUS.NOT_SENT;
  if (receivedReq) relationStatus = RELATION_STATUS.REQUEST_RECEIVED;
  if (sentReq) relationStatus = RELATION_STATUS.REQUEST_SENT;
  if (friendRecord) relationStatus = RELATION_STATUS.FRIEND;

  let chatStats = {
    totalMessages: 0,
    mediaCount: 0,
    chatStartedAt: null,
  };

  if (chat) {
    const baseFilter = { chat: chat._id, deletedBy: { $ne: requesterId } };
    const [totalMessages, mediaCount] = await Promise.all([
      Message.countDocuments(baseFilter),
      Message.countDocuments({
        ...baseFilter,
        messageType: { $in: ["image", "video", "document"] },
      }),
    ]);

    chatStats = {
      totalMessages,
      mediaCount,
      chatStartedAt: chat.createdAt,
    };
  }

  return {
    ...targetUser,
    relationStatus,
    chatStats,
  };
}

async function updateProfile(userId, payload) {
  const allowedFields = ["name", "avatar", "bio", "status"];
  const update = {};

  allowedFields.forEach((field) => {
    if (payload[field] !== undefined) {
      update[field] = payload[field];
    }
  });

  if (Object.keys(update).length === 0) {
    throw new AppError("No valid fields to update", 400);
  }

  const user = await User.findByIdAndUpdate(userId, update, {
    new: true,
    runValidators: true,
    select: "-password",
  });

  if (!user) {
    throw new AppError("User not found", 404);
  }

  return user;
}

async function getFriends(userId) {
  const [friends, chats] = await Promise.all([
    Friend.find({ user: userId })
      .populate("friend", "username email name avatar bio status lastSeen")
      .lean(),
    Chat.find({ participants: userId })
      .select("participants userSettings updatedAt")
      .lean(),
  ]);

  const chatByFriendId = new Map();
  const userKey = userId.toString();

  chats.forEach((chat) => {
    const other = (chat.participants || []).find(
      (p) => p.toString() !== userKey
    );
    if (!other) return;
    chatByFriendId.set(other.toString(), chat);
  });

  const enriched = friends
    .map((f) => f.friend)
    .filter(Boolean)
    .map((friend) => {
      const chat = chatByFriendId.get(friend._id.toString());
      const settings = chat?.userSettings?.[userKey] || {};
      return {
        ...friend,
        chatId: chat?._id || null,
        isPinned: Boolean(settings.isPinned),
        pinnedAt: settings.pinnedAt || null,
        isMuted: Boolean(settings.isMuted),
        chatUpdatedAt: chat?.updatedAt || null,
      };
    });

  enriched.sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    if (a.isPinned && b.isPinned) {
      const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
      const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
      if (pa !== pb) return pb - pa;
    }
    const ua = a.chatUpdatedAt ? new Date(a.chatUpdatedAt).getTime() : 0;
    const ub = b.chatUpdatedAt ? new Date(b.chatUpdatedAt).getTime() : 0;
    return ub - ua;
  });

  return enriched;
}

async function discoverUsers({
  userId,
  search = "",
  filter = "all",
  page = 1,
  limit = 20,
}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [requestsSent, requestsReceived, friends] = await Promise.all([
    FriendRequest.find({ sender: userId }).select("receiver").lean(),
    FriendRequest.find({ receiver: userId }).select("sender").lean(),
    Friend.find({ user: userId }).select("friend").lean(),
  ]);

  const sentIds = requestsSent.map((r) => r.receiver);
  const receivedIds = requestsReceived.map((r) => r.sender);
  const friendIds = friends.map((f) => f.friend);

  const sentSet = new Set(sentIds.map((id) => id.toString()));
  const receivedSet = new Set(receivedIds.map((id) => id.toString()));
  const friendSet = new Set(friendIds.map((id) => id.toString()));

  const searchClause = search.trim()
    ? {
        $or: [
          { username: { $regex: escapeRegex(search.trim()), $options: "i" } },
          { name: { $regex: escapeRegex(search.trim()), $options: "i" } },
          { email: { $regex: escapeRegex(search.trim()), $options: "i" } },
        ],
      }
    : {};

  const excludedConnectedIds = [userId, ...friendIds, ...sentIds, ...receivedIds];

  const queryForFilter = (targetFilter) => {
    const base = { ...searchClause };
    switch (targetFilter) {
      case RELATION_STATUS.FRIEND:
        return { ...base, _id: { $in: friendIds } };
      case RELATION_STATUS.REQUEST_SENT:
        return { ...base, _id: { $in: sentIds } };
      case RELATION_STATUS.REQUEST_RECEIVED:
        return { ...base, _id: { $in: receivedIds } };
      case RELATION_STATUS.NOT_SENT:
        return { ...base, _id: { $nin: excludedConnectedIds } };
      case "all":
      default:
        return { ...base, _id: { $ne: userId } };
    }
  };

  const activeQuery = queryForFilter(filter);

  const [users, total, allCount, notSentCount, sentCount, receivedCount, friendCount] =
    await Promise.all([
      User.find(activeQuery)
        .select("username name email avatar bio status lastSeen createdAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      User.countDocuments(activeQuery),
      User.countDocuments(queryForFilter("all")),
      User.countDocuments(queryForFilter(RELATION_STATUS.NOT_SENT)),
      User.countDocuments(queryForFilter(RELATION_STATUS.REQUEST_SENT)),
      User.countDocuments(queryForFilter(RELATION_STATUS.REQUEST_RECEIVED)),
      User.countDocuments(queryForFilter(RELATION_STATUS.FRIEND)),
    ]);

  const enrichedUsers = users.map((u) => {
    const idStr = u._id.toString();
    let relationStatus = RELATION_STATUS.NOT_SENT;
    if (receivedSet.has(idStr)) relationStatus = RELATION_STATUS.REQUEST_RECEIVED;
    if (sentSet.has(idStr)) relationStatus = RELATION_STATUS.REQUEST_SENT;
    if (friendSet.has(idStr)) relationStatus = RELATION_STATUS.FRIEND;

    return {
      ...u,
      userStatus: u.status,
      relationStatus,
      status: relationStatus,
    };
  });

  return {
    users: enrichedUsers,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      hasMore: skip + enrichedUsers.length < total,
    },
    counts: {
      all: allCount,
      not_sent: notSentCount,
      request_sent: sentCount,
      request_received: receivedCount,
      friend: friendCount,
    },
  };
}

async function sendFriendRequest(senderId, receiverId) {
  assertValidObjectId(receiverId, "receiver ID");

  if (senderId.toString() === String(receiverId)) {
    throw new AppError("You cannot send a request to yourself", 400);
  }

  const receiverExists = await User.exists({ _id: receiverId });
  if (!receiverExists) {
    throw new AppError("Recipient user not found", 404);
  }

  const [isFriend, reverseRequest] = await Promise.all([
    Friend.findOne({ user: senderId, friend: receiverId }).lean(),
    FriendRequest.findOne({ sender: receiverId, receiver: senderId }).lean(),
  ]);

  if (isFriend) {
    throw new AppError("Already friends", 400);
  }

  if (reverseRequest) {
    throw new AppError(
      "This user has already sent you a friend request",
      400
    );
  }

  await FriendRequest.create({ sender: senderId, receiver: receiverId });

  const senderUser = await User.findById(senderId).select("name username").lean();
  const actorLabel = senderUser?.name || senderUser?.username || "Someone";
  await notificationService.createAndEmitNotification({
    recipientId: receiverId,
    actorId: senderId,
    type: "friend_request",
    title: "New friend request",
    message: `${actorLabel} sent you a friend request`,
    actionStatus: "pending",
  });

  return { message: "Friend request sent" };
}

async function cancelFriendRequest(senderId, receiverId) {
  assertValidObjectId(receiverId, "receiver ID");

  const deleted = await FriendRequest.findOneAndDelete({
    sender: senderId,
    receiver: receiverId,
  });

  if (!deleted) {
    throw new AppError("Friend request not found", 404);
  }

  await notificationService.removeFriendRequestNotification({
    recipientId: receiverId,
    actorId: senderId,
  });

  return { message: "Friend request cancelled" };
}

async function getReceivedRequests(userId) {
  const requests = await FriendRequest.find({ receiver: userId })
    .populate("sender", "username email name avatar status")
    .sort({ createdAt: -1 })
    .lean();

  return requests
    .filter((r) => r.sender)
    .map((r) => ({
      ...r,
      username: r.sender.username,
      email: r.sender.email,
      name: r.sender.name,
      avatar: r.sender.avatar,
      userStatus: r.sender.status,
      senderId: r.sender._id,
      sender: undefined,
    }));
}

async function acceptFriendRequest(receiverId, senderId) {
  assertValidObjectId(senderId, "sender ID");

  const request = await FriendRequest.findOneAndDelete({
    sender: senderId,
    receiver: receiverId,
  });

  if (!request) {
    throw new AppError("No friend request found", 400);
  }

  await Promise.all([
    Friend.updateOne(
      { user: receiverId, friend: senderId },
      { $setOnInsert: { user: receiverId, friend: senderId } },
      { upsert: true }
    ),
    Friend.updateOne(
      { user: senderId, friend: receiverId },
      { $setOnInsert: { user: senderId, friend: receiverId } },
      { upsert: true }
    ),
  ]);

  let chat = await Chat.findOne({
    participants: {
      $all: [
        new mongoose.Types.ObjectId(senderId),
        new mongoose.Types.ObjectId(receiverId),
      ],
    },
  });

  if (!chat) {
    chat = await Chat.create({ participants: [senderId, receiverId] });
  }

  await notificationService.updateFriendRequestNotificationStatus({
    recipientId: receiverId,
    actorId: senderId,
    actionStatus: "accepted",
  });

  const receiverUser = await User.findById(receiverId).select("name username").lean();
  const actorLabel = receiverUser?.name || receiverUser?.username || "Someone";
  await notificationService.createAndEmitNotification({
    recipientId: senderId,
    actorId: receiverId,
    type: "request_accepted",
    title: "Friend request accepted",
    message: `${actorLabel} accepted your friend request`,
    chatId: chat._id,
  });

  return { message: "Friend request accepted", chatId: chat._id };
}

async function declineFriendRequest(receiverId, senderId) {
  assertValidObjectId(senderId, "sender ID");

  await FriendRequest.findOneAndDelete({
    sender: senderId,
    receiver: receiverId,
  });

  await notificationService.updateFriendRequestNotificationStatus({
    recipientId: receiverId,
    actorId: senderId,
    actionStatus: "declined",
  });

  return { message: "Friend request declined" };
}

async function removeFriend(userId, friendId) {
  assertValidObjectId(friendId, "friend ID");

  await Promise.all([
    Friend.deleteMany({
      $or: [
        { user: userId, friend: friendId },
        { user: friendId, friend: userId },
      ],
    }),
    Chat.deleteOne({
      participants: {
        $all: [
          new mongoose.Types.ObjectId(userId),
          new mongoose.Types.ObjectId(friendId),
        ],
      },
    }),
  ]);

  return { message: "Friend removed" };
}

async function updateChatSettings(userId, { autoDeleteAfter, chatBackground }) {
  const validPolicies = ["immediately", "2_days", "7_days", "never"];
  const update = {};

  if (autoDeleteAfter !== undefined) {
    if (!validPolicies.includes(autoDeleteAfter)) {
      throw new AppError("Invalid auto-delete option", 400);
    }
    update["chatSettings.autoDeleteAfter"] = autoDeleteAfter;
  }

  if (chatBackground !== undefined) {
    update["chatSettings.chatBackground"] = String(chatBackground);
  }

  if (Object.keys(update).length === 0) {
    throw new AppError("No chat settings provided", 400);
  }

  const user = await User.findByIdAndUpdate(
    userId,
    { $set: update },
    { new: true, runValidators: true, select: "-password" }
  );

  if (!user) {
    throw new AppError("User not found", 404);
  }

  // Apply expiration policy across chats that inherit the global profile setting
  if (autoDeleteAfter === "2_days" || autoDeleteAfter === "7_days") {
    const days = autoDeleteAfter === "2_days" ? 2 : 7;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const userChats = await Chat.find({ participants: userId })
      .select("_id userSettings")
      .lean();
    const key = userId.toString();
    const inheritedChatIds = userChats
      .filter((c) => {
        const policy = c.userSettings?.[key]?.autoDeleteAfter;
        return !policy || policy === "default";
      })
      .map((c) => c._id);

    if (inheritedChatIds.length > 0) {
      await Message.updateMany(
        {
          chat: { $in: inheritedChatIds },
          createdAt: { $lt: cutoff },
          deletedBy: { $ne: userId },
        },
        { $addToSet: { deletedBy: userId } }
      );
    }
  } else if (autoDeleteAfter === "immediately") {
    const userChats = await Chat.find({ participants: userId })
      .select("_id userSettings")
      .lean();
    const key = userId.toString();
    const inheritedChatIds = userChats
      .filter((c) => {
        const policy = c.userSettings?.[key]?.autoDeleteAfter;
        return !policy || policy === "default";
      })
      .map((c) => c._id);

    if (inheritedChatIds.length > 0) {
      await Message.updateMany(
        {
          chat: { $in: inheritedChatIds },
          deletedBy: { $ne: userId },
        },
        { $addToSet: { seenBy: userId } }
      );
    }
  }

  return user;
}

module.exports = {
  getProfile,
  getUserPublicProfile,
  updateProfile,
  updateChatSettings,
  getFriends,
  discoverUsers,
  sendFriendRequest,
  cancelFriendRequest,
  getReceivedRequests,
  acceptFriendRequest,
  declineFriendRequest,
  removeFriend,
};
