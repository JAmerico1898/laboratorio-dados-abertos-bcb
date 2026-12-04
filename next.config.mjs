/** @type {import('next').NextConfig} */
const nextConfig = {
  // DuckDB ships a native binding; keep it out of the bundle
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // Include data files in serverless function bundles
  outputFileTracingIncludes: {
    "/api/**": ["./data/**"],
    "/api/assistente/**": ["./data/**", "./node_modules/@duckdb/**"],
  },
};

export default nextConfig;
