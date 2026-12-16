let emitToUserFn = null;
let isUserOnlineFn = () => false;

function registerSocketEmitter({ emitToUser, isUserOnline }) {
  emitToUserFn = emitToUser;
  isUserOnlineFn = isUserOnline;
}

function emitToUser(userId, payload) {
  if (typeof emitToUserFn === "function") {
    emitToUserFn(userId, payload);
  }
}

function isUserOnline(userId) {
  return typeof isUserOnlineFn === "function" ? isUserOnlineFn(userId) : false;
}

module.exports = {
  registerSocketEmitter,
  emitToUser,
  isUserOnline,
};
