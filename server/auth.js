import { createRemoteJWKSet, jwtVerify } from "jose";

export function createAccessAuthenticator({
  issuer = globalThis.process.env.CF_ACCESS_ISSUER,
  audience = globalThis.process.env.CF_ACCESS_AUD,
  origin = globalThis.process.env.APP_ORIGIN,
  developmentEmail = globalThis.process.env.DEV_USER_EMAIL,
  environment = globalThis.process.env.NODE_ENV,
  keySet,
} = {}) {
  const localDevelopment = environment !== "production" && developmentEmail;
  if (!localDevelopment && (!issuer || !audience || !origin)) {
    throw new Error(
      "CF_ACCESS_ISSUER, CF_ACCESS_AUD and APP_ORIGIN are required",
    );
  }
  const keys =
    keySet ||
    (!localDevelopment &&
      createRemoteJWKSet(
        new URL(`${issuer.replace(/\/$/, "")}/cdn-cgi/access/certs`),
        { timeoutDuration: 5000 },
      ));
  return async (request, { websocket = false } = {}) => {
    if (websocket && request.headers.origin !== origin && !localDevelopment) {
      throw new Error("Untrusted origin");
    }
    if (localDevelopment) {
      return {
        id: developmentEmail,
        email: developmentEmail,
        expiresAt: Date.now() + 3600000,
      };
    }
    const token = request.headers["cf-access-jwt-assertion"];
    if (typeof token !== "string") throw new Error("Authentication required");
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "email", "exp", "iat"],
    });
    if (
      typeof payload.email !== "string" ||
      !payload.email.includes("@") ||
      typeof payload.sub !== "string"
    ) {
      throw new Error("User identity required");
    }
    return {
      id: payload.sub,
      email: payload.email,
      expiresAt: payload.exp * 1000,
    };
  };
}
