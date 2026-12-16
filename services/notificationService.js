const Notification = require("../Models/Notification");
const { AppError } = require("../middleware/errorHandler");
const { assertValidObjectId } = require("../middleware/validate");
const { WS_EVENTS } = require("../constants/events");
const { emitToUser } = require("./realtimeRegistry");

async function populateNotification(notificationId) {
  return Notification.findById(notificationId)
    .populate("actor", "username name email avatar status")
    .lean();
}

async function createAndEmitNotification({
  recipientId,
  actorId,
  type,
  title,
  message,
  chatId = null,
  actionStatus = "none",
}) {
  if (!recipientId || !actorId || recipientId.toString() === actorId.toString()) {
    return null;
  }

  const created = await Notification.create({
    recipient: recipientId,
    actor: actorId,
    type,
    title,
    message,
    chatId,
    actionStatus,
  });

  const populated = await populateNotification(created._id);
  emitToUser(recipientId.toString(), {
    type: WS_EVENTS.NOTIFICATION,
    notification: populated,
  });

  return populated;
}

async function upsertNotification({
  recipientId,
  actorId,
  type,
  title,
  message,
  chatId = null,
}) {
  if (!recipientId || !actorId || recipientId.toString() === actorId.toString()) {
    return null;
  }

  const existing = await Notification.findOne({
    recipient: recipientId,
    actor: actorId,
    type,
    isRead: false,
  });

  let doc;
  if (existing) {
    existing.title = title;
    existing.message = message;
    if (chatId) existing.chatId = chatId;
    doc = await existing.save();
  } else {
    doc = await Notification.create({
      recipient: recipientId,
      actor: actorId,
      type,
      title,
      message,
      chatId,
    });
  }

  const populated = await populateNotification(doc._id);
  emitToUser(recipientId.toString(), {
    type: WS_EVENTS.NOTIFICATION,
    notification: populated,
  });

  return populated;
}

async function removeFriendRequestNotification({ recipientId, actorId }) {
  const removed = await Notification.findOneAndDelete({
    recipient: recipientId,
    actor: actorId,
    type: "friend_request",
    actionStatus: "pending",
  });

  if (removed) {
    emitToUser(recipientId.toString(), {
      type: WS_EVENTS.NOTIFICATION_REMOVED,
      notificationId: removed._id,
    });
  }
}

async function updateFriendRequestNotificationStatus({
  recipientId,
  actorId,
  actionStatus,
}) {
  await Notification.updateMany(
    {
      recipient: recipientId,
      actor: actorId,
      type: "friend_request",
      actionStatus: "pending",
    },
    {
      $set: {
        actionStatus,
        isRead: true,
      },
    }
  );
}

async function getNotifications({
  userId,
  filter = "all",
  page = 1,
  limit = 20,
}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const query = { recipient: userId };
  if (filter === "unread") {
    query.isRead = false;
  } else if (
    ["friend_request", "request_accepted", "user_online", "new_message"].includes(
      filter
    )
  ) {
    query.type = filter;
  }

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(query)
      .populate("actor", "username name email avatar status")
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    Notification.countDocuments(query),
    Notification.countDocuments({ recipient: userId, isRead: false }),
  ]);

  return {
    notifications: notifications.filter((n) => n.actor),
    unreadCount,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      hasMore: skip + notifications.length < total,
    },
  };
}

async function getUnreadCount(userId) {
  const unreadCount = await Notification.countDocuments({
    recipient: userId,
    isRead: false,
  });
  return { unreadCount };
}

async function markAsRead(userId, notificationId) {
  assertValidObjectId(notificationId, "notification ID");

  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, recipient: userId },
    { $set: { isRead: true } },
    { new: true }
  );

  if (!updated) {
    throw new AppError("Notification not found", 404);
  }

  return updated;
}

async function markAllAsRead(userId) {
  await Notification.updateMany(
    { recipient: userId, isRead: false },
    { $set: { isRead: true } }
  );
  return { message: "All notifications marked as read" };
}

async function deleteNotification(userId, notificationId) {
  assertValidObjectId(notificationId, "notification ID");

  const deleted = await Notification.findOneAndDelete({
    _id: notificationId,
    recipient: userId,
  });

  if (!deleted) {
    throw new AppError("Notification not found", 404);
  }

  return { message: "Notification removed" };
}

async function clearAllNotifications(userId) {
  await Notification.deleteMany({ recipient: userId });
  return { message: "All notifications cleared" };
}

module.exports = {
  createAndEmitNotification,
  upsertNotification,
  removeFriendRequestNotification,
  updateFriendRequestNotificationStatus,
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  clearAllNotifications,
};
