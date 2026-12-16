const mongoose = require("mongoose");

const perChatSettingsSchema = new mongoose.Schema(
  {
    autoDeleteAfter: {
      type: String,
      enum: ["default", "immediately", "2_days", "7_days", "never"],
      default: "default",
    },
    chatBackground: {
      type: String,
      default: "default",
    },
    isPinned: {
      type: Boolean,
      default: false,
    },
    pinnedAt: {
      type: Date,
      default: null,
    },
    isMuted: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false }
);

const chatSchema = new mongoose.Schema(
  {
    participants: [
      { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    ],
    lastMessage: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
    },
    userSettings: {
      type: Map,
      of: perChatSettingsSchema,
      default: {},
    },
  },
  { timestamps: true }
);

chatSchema.index({ participants: 1 });

module.exports = mongoose.model("Chat", chatSchema);
