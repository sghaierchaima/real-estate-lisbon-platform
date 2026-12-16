import { io } from "socket.io-client";
import { API_URL } from "./api";
import { getToken } from "./session";

export function createChatSocket() {
  return io(API_URL, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],

    auth: (callback) => {
      getToken()
        .then((token) => callback({ token }))
        .catch(() => callback({ token: null }));
    },

    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
  });
}