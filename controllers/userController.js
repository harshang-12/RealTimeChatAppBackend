const userService = require("../services/userService");
const { asyncHandler } = require("../middleware/errorHandler");

exports.getUserDetails = asyncHandler(async (req, res) => {
  const user = await userService.getProfile(req.user.userId);
  res.json(user);
});

exports.getUserPublicProfile = asyncHandler(async (req, res) => {
  const profile = await userService.getUserPublicProfile(
    req.user.userId,
    req.params.userId
  );
  res.json(profile);
});

exports.updateUser = asyncHandler(async (req, res) => {
  const user = await userService.updateProfile(req.user.userId, req.body);
  res.json(user);
});

exports.updateChatSettings = asyncHandler(async (req, res) => {
  const user = await userService.updateChatSettings(req.user.userId, req.body);
  res.json(user);
});

exports.getFriendsList = asyncHandler(async (req, res) => {
  const friends = await userService.getFriends(req.user.userId);
  res.json(friends);
});

exports.getAllUsers = asyncHandler(async (req, res) => {
  const result = await userService.discoverUsers({
    userId: req.user.userId,
    search: req.query.search || "",
    filter: req.query.filter || "all",
    page: req.query.page || 1,
    limit: req.query.limit || 20,
  });
  res.json(result);
});

exports.sendRequest = asyncHandler(async (req, res) => {
  const result = await userService.sendFriendRequest(
    req.user.userId,
    req.body.receiverId
  );
  res.status(200).json(result);
});

exports.cancelRequest = asyncHandler(async (req, res) => {
  const result = await userService.cancelFriendRequest(
    req.user.userId,
    req.body.receiverId
  );
  res.status(200).json(result);
});

exports.getReceivedRequests = asyncHandler(async (req, res) => {
  const requests = await userService.getReceivedRequests(req.user.userId);
  res.json(requests);
});

exports.acceptRequest = asyncHandler(async (req, res) => {
  const result = await userService.acceptFriendRequest(
    req.user.userId,
    req.body.senderId
  );
  res.status(200).json(result);
});

exports.declineRequest = asyncHandler(async (req, res) => {
  const result = await userService.declineFriendRequest(
    req.user.userId,
    req.body.senderId
  );
  res.status(200).json(result);
});

exports.removeFriend = asyncHandler(async (req, res) => {
  const result = await userService.removeFriend(
    req.user.userId,
    req.body.friendId
  );
  res.status(200).json(result);
});
