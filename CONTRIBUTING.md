# Contributing

Thanks for helping improve the Tattoo SDK and MCP server.

1. Fork the repository and create a branch from `main`.
2. Install and verify:

   ```bash
   npm install
   npm run typecheck
   npm test
   npm run build
   ```

3. Keep changes client-only. Do not add server, database, scraping, or credential-handling code, and never commit secrets or real API keys.
4. Add or update tests for behavior changes. Keep opaque IDs encoded as a single path component, and keep `placement` absent on organic results.
5. Open a pull request describing the change and how you tested it.

By contributing, you agree that your contributions are licensed under the MIT License.
