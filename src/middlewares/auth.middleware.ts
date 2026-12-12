import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import prisma from "../prisma";

export const authMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const [scheme, token] = req.headers.authorization?.split(" ") ?? [];

  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({
      error: "Access forbidden. Bearer token is missing or invalid.",
    });
  }

  const secret = process.env.JWT_SECRET;

  if (!secret) {
    console.error("JWT_SECRET is not defined in .env file.");
    return res.status(500).json({
      error: "Server configuration is invalid.",
    });
  }

  let payload: string | jwt.JwtPayload;

  try {
    payload = jwt.verify(token, secret);
  } catch {
    return res.status(401).json({
      error: "Token is invalid or expired.",
    });
  }

  if (
    typeof payload === "string" ||
    typeof payload.id !== "string" ||
    typeof payload.sid !== "string"
  ) {
    return res.status(401).json({
      error: "Invalid token.",
    });
  }

  try {
    const session = await prisma.session.findUnique({
      where: { id: payload.sid },
      select: {
        expiresAt: true,
        user: { select: { id: true, email: true } },
      },
    });

    if (
      !session ||
      session.user.id !== payload.id ||
      session.expiresAt <= new Date()
    ) {
      return res.status(401).json({
        error: "Session expired or revoked.",
      });
    }

    req.user = session.user;

    next();
  } catch (error) {
    console.error("Auth middleware error:", error);

    return res.status(500).json({
      error: "Internal server error.",
    });
  }
};
