import { builtinModules } from "node:module";
import type { NextConfig } from "next";
import { securityHeaders } from "@/lib/security/headers";

type ResolveRequest = { request?: string } | null | undefined;

type CompilerWithModuleFactory = {
  hooks: {
    normalModuleFactory: {
      tap: (
        name: string,
        fn: (factory: {
          hooks: {
            beforeResolve: {
              tap: (name: string, fn: (result: ResolveRequest) => void) => void;
            };
          };
        }) => void,
      ) => void;
    };
  };
};

const nodeBuiltins = new Set(builtinModules);

const nodeOnlyPackages = [
  "pdf-parse",
  "pdfjs-dist",
  "openai",
  "@mistralai/mistralai",
  "@react-pdf/renderer",
  "stripe",
  "bullmq",
  "ioredis",
  "nodemailer",
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: nodeOnlyPackages,
  // Dev uses Turbopack (native compiler). The webpack() hook below stays for
  // `next build --webpack` if Windows cannot load that binary.
  turbopack: {},
  experimental: {
    optimizePackageImports: ["lucide-react", "framer-motion", "recharts"],
    // Reuse a page the visitor just opened instead of compiling and fetching it again.
    staleTimes: { dynamic: 30, static: 180 },
    serverActions: {
      bodySizeLimit: "6mb",
      // Extra hosts allowed in addition to the request host. Next still checks Origin.
      allowedOrigins: [
        "localhost:3000",
        "127.0.0.1:3000",
        "pes-rh.com",
        "www.pes-rh.com",
        "pes-rh.net",
        "pes-rh.online",
        "pes-rh.pro",
        "pes-rh.site",
      ],
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(),
      },
    ];
  },
  // Webpack (used when Windows blocks Next's native SWC/Turbopack binary)
  // otherwise tries to bundle Node-only packages into instrumentation.
  webpack: (config, { isServer }) => {
    // WASM fallback (native SWC blocked by Windows) does not understand `node:` URIs.
    config.plugins.push({
      apply(compiler: CompilerWithModuleFactory) {
        compiler.hooks.normalModuleFactory.tap("strip-node-scheme", (factory) => {
          factory.hooks.beforeResolve.tap("strip-node-scheme", (result) => {
            if (result?.request?.startsWith("node:")) {
              result.request = result.request.slice("node:".length);
            }
          });
        });
      },
    });

    if (isServer) {
      config.externalsPresets = { ...(config.externalsPresets ?? {}), node: true };
      const previous = config.externals;
      config.externals = [
        ...(Array.isArray(previous) ? previous : previous ? [previous] : []),
        ({ request }: { request?: string }, callback: (error?: Error, result?: string) => void) => {
          const bare = request?.startsWith("node:") ? request.slice("node:".length) : request;
          if (bare && (nodeBuiltins.has(bare) || nodeOnlyPackages.includes(bare))) {
            callback(undefined, `commonjs ${bare}`);
            return;
          }
          callback();
        },
      ];
    }
    return config;
  },
};

export default nextConfig;
