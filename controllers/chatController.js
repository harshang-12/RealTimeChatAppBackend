const Chat = require("../Models/Chat");
const mongoose = require("mongoose");
const Message = require("../Models/Message");

exports.chatMessage = async (req, res) => {
  try {
    const userId = req.user.userId;
    const friendId = req.params.friendId;

    if (!friendId) {
      return res.status(400).json({ message: "Friend ID is required" });
    }

    // Step 1 — Find (or create) a chat between both users
    let chat = await Chat.findOne({
      participants: {
        $all: [
          new mongoose.Types.ObjectId(userId),
          new mongoose.Types.ObjectId(friendId),
        ],
      },
    });

    if (!chat) {
      // If no chat exists between them → create new chat
      chat = await Chat.create({
        participants: [userId, friendId],
      });
    }

    // Step 2 — Pagination
    let page = Number(req.query.page) || 1;
    let limit = Number(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    // Step 3 — Fetch messages from Message collection
    const messages = await Message.find({ chat: chat._id, deletedBy: { $ne: userId } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("sender", "username avatar")
      .lean();

    return res.json({
      chatId: chat._id,
      participants: chat.participants,
      messages: messages.reverse(), // send oldest first
      page,
      limit,
    });

  } catch (err) {
    console.error("❌ chatMessage error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};


// Send a new message to a friend
exports.sendMessage = async (req, res) => {
  try {
    const userId = req.user.userId;
    const friendId = req.params.friendId;
    const { message, messageType, fileType } = req.body;

    if (!friendId) return res.status(400).json({ message: "Friend ID is required" });
    if (!message || message.trim().length === 0) {
      return res.status(400).json({ message: "Message cannot be empty" });
    }

    // Ensure chat exists (order-independent participants)
    let chat = await Chat.findOne({
      participants: {
        $all: [new mongoose.Types.ObjectId(userId), new mongoose.Types.ObjectId(friendId)],
      },
    });

    if (!chat) {
      chat = await Chat.create({ participants: [userId, friendId] });
    }

    // Persist message in Message collection
    const messageDoc = await Message.create({
      chat: chat._id,
      sender: userId,
      content: message,
      messageType: messageType || "text",
      fileType: fileType || null,
    });

    // Track last message for quick chat previews
    chat.lastMessage = messageDoc._id;
    await chat.save();

    return res.status(201).json(messageDoc);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};
