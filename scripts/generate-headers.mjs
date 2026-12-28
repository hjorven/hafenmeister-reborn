import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const distDir = resolve(process.cwd(), 'dist');
const indexPath = resolve(distDir, 'index.html');

if (!existsSync(indexPath)) {
  console.error('dist/index.html not found. Run vite build first.');
  process.exit(1);
}

const html = readFileSync(indexPath, 'utf8');
// Enforce zero inline <script> or <style> blocks in built HTML for strict CSP
const inlineScript = /<script(?![^>]*\bsrc=)[^>]*>/i.test(html);
const inlineStyle = /<style[\s>]/i.test(html);
if (inlineScript || inlineStyle) {
  console.error('Strict CSP check failed: inline <script> or <style> detected in dist/index.html');
  process.exit(1);
}

const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-site
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

writeFileSync(resolve(distDir, '_headers'), headers, 'utf8');
console.log('Generated strict zero-inline CSP dist/_headers');
