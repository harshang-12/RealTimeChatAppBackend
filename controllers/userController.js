const User = require("../Models/User");
const Friend = require("../Models/Friend");
const FriendRequest = require("../Models/FriendRequest");
const BlockedUser = require("../Models/BlockedUser");
const Chat = require("../Models/Chat");


// =========================
// GET LOGGED-IN USER DETAILS
// =========================
exports.getUserDetails = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select("-password");
    if (!user) return res.status(404).json({ message: "User not found" });

    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};


// =========================
// UPDATE PROFILE (limited fields)
// =========================
exports.updateUser = async (req, res) => {
  try {
    const userId = req.user.userId;

    const allowedFields = ["name", "avatar", "bio", "status"];
    const update = {};
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) update[field] = req.body[field];
    });

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: "No valid fields to update" });
    }

    const user = await User.findByIdAndUpdate(userId, update, {
      new: true,
      runValidators: true,
      select: "-password",
    });

    if (!user) return res.status(404).json({ message: "User not found" });

    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};


// =========================
// GET FRIEND LIST
// =========================
exports.getFriendsList = async (req, res) => {
  try {
    const friends = await Friend.find({ user: req.user.userId })
      .populate("friend", "username email name");

    res.json(friends.map(f => f.friend));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};


// =========================
// GET ALL USERS + RELATION STATUS
// =========================
exports.getAllUsers = async (req, res) => {
  try {
    const userId = req.user.userId;

    const users = await User.find({ _id: { $ne: userId } }).select("-password");

    const requestsSent = await FriendRequest.find({ sender: userId }).select("receiver");
    const requestsReceived = await FriendRequest.find({ receiver: userId }).select("sender");
    const friends = await Friend.find({ user: userId }).select("friend");

    const sentIds = requestsSent.map(r => r.receiver.toString());
    const receivedIds = requestsReceived.map(r => r.sender.toString());
    const friendIds = friends.map(f => f.friend.toString());

    const list = users.map(u => {
      let status = "not_sent";
      if (receivedIds.includes(u._id.toString())) status = "request_received";
      if (sentIds.includes(u._id.toString())) status = "request_sent";
      if (friendIds.includes(u._id.toString())) status = "friend";
      return { ...u.toObject(), status };
    });

    res.json(list);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};


// =========================
// SEND FRIEND REQUEST
// =========================
exports.sendRequest = async (req, res) => {
  try {
    const sender = req.user.userId;
    const { receiverId } = req.body;

    if (sender === receiverId)
      return res.status(400).json({ message: "You cannot send request to yourself" });

    // prevent sending request if already friend
    const isFriend = await Friend.findOne({ user: sender, friend: receiverId });
    if (isFriend) return res.status(400).json({ message: "Already friends" });

    await FriendRequest.create({ sender, receiver: receiverId });

    res.status(200).json({ message: "Friend request sent" });
  } catch (err) {
    if (err.code === 11000)
      return res.status(400).json({ message: "Friend request already sent" });

    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};



// =========================
// GET RECEIVED REQUESTS
// =========================
exports.getReceivedRequests = async (req, res) => {
  try {
    const requests = await FriendRequest.find({ receiver: req.user.userId })
      .populate("sender", "username email name").lean();

      console.log("req", requests);
      
    const shaped = requests.map(r => ({
      ...r,
      username: r.sender.username,
      email: r.sender.email,
      name: r.sender.name,
      senderId: r.sender._id,
      sender: undefined, // prevent nested sender object
    }));

    res.json(shaped);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};



// =========================
// ACCEPT FRIEND REQUEST
// =========================
exports.acceptRequest = async (req, res) => {
  try {
    const receiver = req.user.userId;
    console.log("receiver", receiver);
    
    const { senderId } = req.body;
    console.log("senderId", senderId);

    const request = await FriendRequest.findOneAndDelete({
      sender: senderId,
      receiver
    });

    if (!request)
      return res.status(400).json({ message: "No friend request found" });

    await Friend.create([{ user: receiver, friend: senderId }, { user: senderId, friend: receiver }]);

    // create chat if not exists
    let chat = await Chat.findOne({ participants: { $all: [senderId, receiver] } });
    if (!chat) chat = await Chat.create({ participants: [senderId, receiver] });

    res.status(200).json({ message: "Friend request accepted", chatId: chat._id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};



// =========================
// DECLINE REQUEST
// =========================
exports.declineRequest = async (req, res) => {
  try {
    const receiver = req.user.userId;
    const { senderId } = req.body;

    await FriendRequest.findOneAndDelete({ sender: senderId, receiver });

    res.status(200).json({ message: "Friend request declined" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};



// =========================
// REMOVE FRIEND
// =========================
exports.removeFriend = async (req, res) => {
  try {
    const user = req.user.userId;
    const { friendId } = req.body;

    await Friend.deleteMany({
      $or: [
        { user, friend: friendId },
        { user: friendId, friend: user }
      ]
    });

    await Chat.deleteOne({ participants: { $all: [user, friendId] } });

    res.status(200).json({ message: "Friend removed" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};

