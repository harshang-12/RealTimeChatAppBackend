const mongoose = require("mongoose");

const BlockedUserSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    blockedUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
  },
  { timestamps: true }
);

// Prevent duplicate block entries
BlockedUserSchema.index({ user: 1, blockedUser: 1 }, { unique: true });

module.exports = mongoose.model("BlockedUser", BlockedUserSchema);
