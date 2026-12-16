const notificationService = require("../services/notificationService");
const { asyncHandler } = require("../middleware/errorHandler");

exports.getNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.getNotifications({
    userId: req.user.userId,
    filter: req.query.filter || "all",
    page: req.query.page || 1,
    limit: req.query.limit || 20,
  });
  res.json(result);
});

exports.getUnreadCount = asyncHandler(async (req, res) => {
  const result = await notificationService.getUnreadCount(req.user.userId);
  res.json(result);
});

exports.markAsRead = asyncHandler(async (req, res) => {
  const notification = await notificationService.markAsRead(
    req.user.userId,
    req.params.id
  );
  res.json(notification);
});

exports.markAllAsRead = asyncHandler(async (req, res) => {
  const result = await notificationService.markAllAsRead(req.user.userId);
  res.json(result);
});

exports.deleteNotification = asyncHandler(async (req, res) => {
  const result = await notificationService.deleteNotification(
    req.user.userId,
    req.params.id
  );
  res.json(result);
});

exports.clearAllNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.clearAllNotifications(req.user.userId);
  res.json(result);
});
