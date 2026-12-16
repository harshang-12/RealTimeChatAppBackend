const express = require("express");
const {
  chatMessage,
  sendMessage,
  flushImmediate,
  updateChatSettings,
} = require("../controllers/chatController");
const authenticateToken = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/chats/:friendId", authenticateToken, chatMessage);
router.post("/chats/:friendId", authenticateToken, sendMessage);
router.put("/chats/:friendId/settings", authenticateToken, updateChatSettings);
router.post("/chats/:friendId/flush-immediate", authenticateToken, flushImmediate);

module.exports = router;
