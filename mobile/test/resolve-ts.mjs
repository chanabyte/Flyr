// Lets `node --test` (with Node's built-in TypeScript type stripping) load the
// app's pure TS modules: resolves extensionless relative imports and the "@/"
// alias to .ts files, the way Metro and tsc's "bundler" resolution do.
import { registerHooks } from "node:module";

const SRC = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) specifier = new URL(specifier.slice(2), SRC).href;
    try {
      return next(specifier, context);
    } catch (err) {
      const relative = specifier.startsWith(".") || specifier.startsWith("file:");
      if (err?.code !== "ERR_MODULE_NOT_FOUND" || !relative) throw err;
      for (const ext of [".ts", ".tsx", "/index.ts"]) {
        try {
          return next(specifier + ext, context);
        } catch {}
      }
      throw err;
    }
  },
});
