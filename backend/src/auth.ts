import type { FastifyInstance, FastifyRequest } from "fastify";
import { CognitoJwtVerifier } from "aws-jwt-verify";
export interface Identity {
  read?(req: FastifyRequest): string;
  routes?(app: FastifyInstance): void;
  access(token: string): Promise<string>;
  email(idToken: string, subject: string): Promise<string>;
}
export function cognito(): Identity {
  const userPoolId = process.env.COGNITO_USER_POOL_ID,
    clientId = process.env.COGNITO_CLIENT_ID;
  if (!userPoolId || !clientId)
    return {
      async access() {
        throw Error();
      },
      async email() {
        throw Error();
      },
    };
  return verifier(userPoolId, clientId);
}
export function verifier(userPoolId: string, clientId: string) {
  const access = CognitoJwtVerifier.create({
    userPoolId,
    clientId,
    tokenUse: "access",
  });
  const id = CognitoJwtVerifier.create({
    userPoolId,
    clientId,
    tokenUse: "id",
  });
  return {
    cacheKeys(keys: Parameters<typeof access.cacheJwks>[0]) {
      access.cacheJwks(keys);
      id.cacheJwks(keys);
    },
    async access(token: string) {
      const claims = await access.verify(token);
      if (!claims.sub || !claims.exp) throw Error();
      return claims.sub;
    },
    async email(token: string, subject: string) {
      const claims = await id.verify(token);
      if (
        !claims.exp ||
        claims.sub !== subject ||
        claims.email_verified !== true ||
        typeof claims.email !== "string"
      )
        throw Error();
      return claims.email.toLowerCase();
    },
  };
}
