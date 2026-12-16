import { io } from "socket.io-client";
import { getToken } from "./session";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export function createChatSocket() {
  return io(API_URL, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],
    auth: (callback) => {
      callback({ token: getToken() });
    },
  });
}