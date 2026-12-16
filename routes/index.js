const express = require("express");
const authRoutes = require("./authRoutes");
const chatRoutes = require("./chatRoutes");
const userRoutes = require("./userRoutes");
const uploadRoutes = require("./upload");
const notificationRoutes = require("./notificationRoutes");

const router = express.Router();

router.use("/upload", uploadRoutes);
router.use("/user", userRoutes);
router.use("/notifications", notificationRoutes);
router.use("/", authRoutes);
router.use("/", chatRoutes);

module.exports = router;
