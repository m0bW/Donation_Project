// Imported first by index.ts so .env is loaded before any module reads process.env.
try {
  process.loadEnvFile();
} catch {
  // No .env file: defaults apply (local mode, offline AI simulator).
}
