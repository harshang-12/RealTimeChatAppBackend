const mongoose = require("mongoose");
const { AppError } = require("./errorHandler");

function assertValidObjectId(id, label = "ID") {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
}

function escapeRegex(value = "") {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  assertValidObjectId,
  escapeRegex,
};
