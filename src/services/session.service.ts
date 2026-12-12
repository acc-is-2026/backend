import crypto from "crypto";
import jwt from "jsonwebtoken";
import prisma from "../prisma";

const DAY_MS = 24 * 60 * 60 * 1000;

export const SESSION_TTL_MS = 60 * DAY_MS;
const ACCESS_TOKEN_TTL = "15m";
const ROTATION_GRACE_MS = 2 * 60 * 1000;
const MAX_GENERATIONS_BEHIND = 2;
const MAX_SESSIONS_PER_USER = 10;

const USER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  createdAt: true,
} as const;

const requireEnv = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined in .env file.`);
  }
  return value;
};

const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

const nextSecret = (secret: string) =>
  crypto
    .createHmac("sha256", requireEnv("REFRESH_TOKEN_SECRET"))
    .update(secret)
    .digest("base64url");

const buildRefreshToken = (sessionId: string, secret: string) =>
  `${sessionId}.${secret}`;

const parseRefreshToken = (token: string) => {
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex === token.length - 1) return null;

  return {
    sessionId: token.slice(0, dotIndex),
    secret: token.slice(dotIndex + 1),
  };
};

const matchSecret = (secret: string, storedHash: string) => {
  let candidate = secret;

  for (let behind = 0; behind <= MAX_GENERATIONS_BEHIND; behind++) {
    if (hash(candidate) === storedHash) {
      return { behind, currentSecret: candidate };
    }
    candidate = nextSecret(candidate);
  }

  return null;
};

type SessionUser = { id: string; email: string };

type RefreshResult = {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    createdAt: Date;
  };
  accessToken: string;
  refreshToken: string;
};

export class SessionService {
  private signAccessToken(user: SessionUser, sessionId: string) {
    return jwt.sign(
      { id: user.id, email: user.email, sid: sessionId },
      requireEnv("JWT_SECRET"),
      { expiresIn: ACCESS_TOKEN_TTL },
    );
  }

  async createSession(user: SessionUser, userAgent?: string) {
    await this.pruneUserSessions(user.id);

    const secret = crypto.randomBytes(32).toString("base64url");

    const session = await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hash(secret),
        userAgent: userAgent?.slice(0, 255) ?? null,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      },
    });

    return {
      accessToken: this.signAccessToken(user, session.id),
      refreshToken: buildRefreshToken(session.id, secret),
    };
  }

  async refreshSession(
    refreshToken: string,
    canRetry = true,
  ): Promise<RefreshResult> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed) throw new Error("INVALID_REFRESH_TOKEN");

    const session = await prisma.session.findUnique({
      where: { id: parsed.sessionId },
      include: { user: { select: USER_SELECT } },
    });

    if (!session) throw new Error("INVALID_REFRESH_TOKEN");

    if (session.expiresAt <= new Date()) {
      await prisma.session.deleteMany({ where: { id: session.id } });
      throw new Error("INVALID_REFRESH_TOKEN");
    }

    const match = matchSecret(parsed.secret, session.tokenHash);
    const withinGrace =
      Date.now() - session.rotatedAt.getTime() <= ROTATION_GRACE_MS;

    if (!match || (match.behind > 0 && !withinGrace)) {
      await prisma.session.deleteMany({ where: { id: session.id } });
      throw new Error("INVALID_REFRESH_TOKEN");
    }

    let secretToReturn = match.currentSecret;

    if (match.behind === 0) {
      const rotatedSecret = nextSecret(match.currentSecret);

      const { count } = await prisma.session.updateMany({
        where: { id: session.id, tokenHash: session.tokenHash },
        data: {
          tokenHash: hash(rotatedSecret),
          rotatedAt: new Date(),
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        },
      });

      if (count === 0) {
        if (!canRetry) throw new Error("INVALID_REFRESH_TOKEN");
        return this.refreshSession(refreshToken, false);
      }

      secretToReturn = rotatedSecret;
    }

    return {
      user: session.user,
      accessToken: this.signAccessToken(session.user, session.id),
      refreshToken: buildRefreshToken(session.id, secretToReturn),
    };
  }

  async revokeSession(refreshToken?: string) {
    const parsed = refreshToken ? parseRefreshToken(refreshToken) : null;
    if (!parsed) return;

    const session = await prisma.session.findUnique({
      where: { id: parsed.sessionId },
      select: { tokenHash: true },
    });

    if (session && matchSecret(parsed.secret, session.tokenHash)) {
      await prisma.session.deleteMany({ where: { id: parsed.sessionId } });
    }
  }

  async deleteExpiredSessions() {
    const { count } = await prisma.session.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    return count;
  }

  private async pruneUserSessions(userId: string) {
    await prisma.session.deleteMany({
      where: { userId, expiresAt: { lte: new Date() } },
    });

    const surplus = await prisma.session.findMany({
      where: { userId },
      orderBy: { rotatedAt: "desc" },
      skip: MAX_SESSIONS_PER_USER - 1,
      select: { id: true },
    });

    if (surplus.length > 0) {
      await prisma.session.deleteMany({
        where: { id: { in: surplus.map((s) => s.id) } },
      });
    }
  }
}
