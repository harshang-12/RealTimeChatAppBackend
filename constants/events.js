const WS_EVENTS = {
  AUTHENTICATE: "authenticate",
  CHAT: "chat",
  UPDATE_MESSAGE: "update_message",
  DELETE_MESSAGE: "delete_message",
  DELETE_MESSAGES: "delete_messages",
  FORWARD_MESSAGES: "forward_messages",
  FORWARD_SUCCESS: "forward_success",
  TYPING: "typing",
  STOP_TYPING: "stop_typing",
  USER_STATUS: "user_status",
  NOTIFICATION: "notification",
  NOTIFICATION_REMOVED: "notification_removed",
  MESSAGE_ALERT: "message_alert",
};

const DELETE_MODES = {
  FOR_ME: "for_me",
  FOR_EVERYONE: "for_everyone",
};

const RELATION_STATUS = {
  NOT_SENT: "not_sent",
  REQUEST_SENT: "request_sent",
  REQUEST_RECEIVED: "request_received",
  FRIEND: "friend",
};

module.exports = {
  WS_EVENTS,
  DELETE_MODES,
  RELATION_STATUS,
};
