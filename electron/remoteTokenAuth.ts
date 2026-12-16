import type http from "node:http";

export function hasRemoteToken(
  request: http.IncomingMessage,
  requestUrl: URL,
  expectedToken: string,
): boolean {
  const authorization = request.headers.authorization ?? "";
  const bearer = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  const headerToken = request.headers["x-vj-token"];
  const token =
    requestUrl.searchParams.get("token") ||
    bearer ||
    (Array.isArray(headerToken) ? headerToken[0] : headerToken);

  return token === expectedToken;
}
