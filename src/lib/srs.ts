/**
 * The site's SRS server: the `srs` program, run on its own (deploy/srs) and
 * reached over HTTPS at `PUBLIC_SRS_URL`. Server-rendered pages read it here
 * as an anonymous visitor; the browser talks to it directly (src/lib/account.ts).
 *
 * @module
 */

/** The SRS server's address, such as `https://techstudy-api.example.ts.net`, without a trailing slash. */
export const SRS_URL = String(import.meta.env.PUBLIC_SRS_URL ?? "").replace(/\/+$/, "")

/**
 * Purpose: the fetch options for server-side requests to SRS, trusting the PEM certificates in `SRS_EXTRA_CA` beside the
 * runtime's own roots. Tailscale Funnel's Let's Encrypt certificate now chains to ISRG Root YE, which trust stores don't
 * hold yet, and Bun on Vercel fails to verify it through the cross-signed path; set `SRS_EXTRA_CA` to that root.
 * The browser bundle drops this, since `import.meta.env.SSR` is false there.
 */
const trust = async (): Promise<Record<string, unknown>> => {
  const extra = import.meta.env.SSR ? process.env.SRS_EXTRA_CA : undefined
  if (!extra) return {}
  const { rootCertificates } = await import("node:tls")
  return { tls: { ca: [...rootCertificates, extra] } }
}
let trusted: ReturnType<typeof trust> | undefined

/** An error the API answered with, carrying its status and first error detail. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/**
 * GET a path of the API as an anonymous visitor, and return the JSON:API
 * document.
 *
 * @param path - The path on the server, such as `/tag?filter[type]=exam`.
 * @param visitor - The page request. Its client address is passed on in `X-Forwarded-For`; the server counts it for
 *   its rate limit only if it trusts one more proxy hop than Tailscale Funnel (`SRS_TRUSTED_PROXY_HOPS`).
 */
export const api = async <T = any>(path: string, visitor?: Request): Promise<T> => {
  if (!SRS_URL) throw new Error("PUBLIC_SRS_URL is not set. Set it to the SRS server's address (see README, \"SRS server\").")
  const forwarded = visitor?.headers.get("x-forwarded-for")
  const response =
    await fetch(`${SRS_URL}${path}`
      , { ...(await (trusted ??= trust())), headers: { accept: "application/vnd.api+json", ...(forwarded ? { "x-forwarded-for": forwarded } : {}) } })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, body?.errors?.[0]?.detail ?? `The API answered ${response.status}`)
  return body as T
}
