// @ts-check
import {fileURLToPath} from "node:url"
import {defineConfig} from "astro/config"
import {loadEnv} from "vite"
import svelte from "@astrojs/svelte"
import node from "@astrojs/node"
import vercel from "@astrojs/vercel"

// .env isn't in process.env when Astro runs under Node, so read it explicitly.
const env = loadEnv(process.env.NODE_ENV ?? "development", process.cwd(), "")

// wacss ships its sources and generates its stylesheet (`bun run wacss`) inside its own folder; these aliases give
// them the import paths of its documentation: wacss/components/<Name>/<Name>.<ext> and wacss/wacss.css.
const wacss = fileURLToPath(new URL("./node_modules/wacss/", import.meta.url))
const onVercel = Boolean(process.env.VERCEL ?? env.VERCEL)

// https://astro.build/config
export default defineConfig({
  // Canonical URLs, the sitemap and robots.txt use this address, also on preview deployments.
  site: "https://techstudy.app",
  output: "server",
  // Vercel can't run the standalone Node server; local builds keep using it.
  // The adapter picks the function runtime from the process running the build: `bun --bun astro build` gives bun1.x,
  // whose fetch rejects the SRS server's Let's Encrypt Generation Y chain, so `bun run build` runs Astro under Node.
  adapter: onVercel ? vercel() : node({mode: "standalone"}),
  // The app keeps logins in its own cookie/DB sessions; Astro's filesystem sessions can't write on Vercel.
  session: false,
  integrations: [svelte()],
  trailingSlash: "never",
  server: {host: true, port: Number(env.ASTRO_PORT ?? 4321)},
  vite: {
    resolve: {
      alias: [
        {find: /^wacss\/components\//, replacement: `${wacss}src/components/`},
        {find: /^wacss\/wacss\.css$/, replacement: `${wacss}dist/wacss.css`},
      ],
    },
    // wacss and bits-ui ship Svelte sources; let vite-plugin-svelte compile them in the browser bundle and on the server.
    // srs ships TypeScript sources, which the server bundle compiles.
    ssr: {noExternal: ["wacss", "bits-ui", "srs"]},
    optimizeDeps: {exclude: ["bits-ui"]},
  },
})
