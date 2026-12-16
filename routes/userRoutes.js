const express = require("express");
const authenticateToken = require("../middleware/authMiddleware");
const {
  sendRequest,
  cancelRequest,
  acceptRequest,
  getUserDetails,
  getUserPublicProfile,
  getFriendsList,
  getAllUsers,
  getReceivedRequests,
  declineRequest,
  removeFriend,
  updateUser,
  updateChatSettings,
} = require("../controllers/userController");

const router = express.Router();

router.use(authenticateToken);

router.get("/me", getUserDetails);
router.put("/update", updateUser);
router.put("/chat-settings", updateChatSettings);
router.get("/profile/:userId", getUserPublicProfile);

router.get("/friends", getFriendsList);
router.post("/remove-friend", removeFriend);

router.get("/all-users", getAllUsers);
router.get("/discover", getAllUsers);

router.post("/send-request", sendRequest);
router.post("/cancel-request", cancelRequest);
router.post("/accept-request", acceptRequest);
router.post("/decline-request", declineRequest);
router.get("/received-requests", getReceivedRequests);

module.exports = router;
