export const PATHS = Object.freeze({
  signIn: "/desktop-sign-in",
  exchange: "/api/desktop/auth/exchange",
  refresh: "/api/desktop/auth/refresh",
  user: "/api/desktop/user/me",
  newapiKey: "/api/desktop/newapi/key",
  keyEncryption: "/api/desktop/key-encryption/public-key",
  signupClaim: "/api/v1/users/me/newapi/signup-credits/claim",
  models: "/models",
  chat: "/chat/completions",
})

export const CONTROL_TIMEOUT_MS = 20_000

export const KEY_ENCRYPTION_TIMEOUT_MS = 3_000

export const KEY_ENCRYPTION_SECRET = "e51eb4f6a98ab2a6b1fbd1b1086f581c3bd85615e07262c13f8c20a544706d5a"

export const KEY_TTL_MS = 30 * 60_000

export const PROMPT_CACHE = process.env.NOVADESK_FLOATBOAT_CACHE !== "0"
