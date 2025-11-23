const mongoose = require("mongoose");

const FriendSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    friend: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
  },
  { timestamps: true }
);

// Prevent duplicate relations
FriendSchema.index({ user: 1, friend: 1 }, { unique: true });

module.exports = mongoose.model("Friend", FriendSchema);
