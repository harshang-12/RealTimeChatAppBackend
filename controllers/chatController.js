const chatService = require("../services/chatService");
const { asyncHandler } = require("../middleware/errorHandler");

exports.chatMessage = asyncHandler(async (req, res) => {
  const result = await chatService.getChatMessages({
    userId: req.user.userId,
    friendId: req.params.friendId,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json(result);
});

exports.sendMessage = asyncHandler(async (req, res) => {
  const messageDoc = await chatService.sendRestMessage({
    userId: req.user.userId,
    friendId: req.params.friendId,
    message: req.body.message,
    messageType: req.body.messageType,
    fileType: req.body.fileType,
  });
  res.status(201).json(messageDoc);
});

exports.flushImmediate = asyncHandler(async (req, res) => {
  const result = await chatService.flushImmediateMessages(
    req.user.userId,
    req.params.friendId
  );
  res.json(result);
});

exports.updateChatSettings = asyncHandler(async (req, res) => {
  const result = await chatService.updatePerChatSettings(
    req.user.userId,
    req.params.friendId,
    req.body
  );
  res.json(result);
});
