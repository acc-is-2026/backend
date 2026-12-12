import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import apiRoutes from "./routes";
import { SessionService } from "./services/session.service";

const app = express();
const PORT = Number(process.env.PORT) || 8000;
const DAY_MS = 24 * 60 * 60 * 1000;

app.set("trust proxy", "loopback");

app.use(cors({ origin: process.env.FRONTEND_URL, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.use("/api", apiRoutes);

const sessionService = new SessionService();

const cleanupExpiredSessions = async () => {
  try {
    const count = await sessionService.deleteExpiredSessions();
    if (count > 0) console.log(`Deleted ${count} expired sessions.`);
  } catch (error) {
    console.error("Session cleanup error:", error);
  }
};

void cleanupExpiredSessions();
setInterval(cleanupExpiredSessions, DAY_MS).unref();

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
