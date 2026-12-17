/*! Chapar Messenger · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Same routing policy for manual install and the updater. Like Wrangler, send
// _headers as raw configuration, not as a publicly addressable asset.
export function assetConfig(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid asset version');
  return {
    html_handling: 'auto-trailing-slash',
    not_found_handling: 'none',
    run_worker_first: ['/api/*', '/ws', '/apps/*', '/.well-known/chapar'],
    _headers: `/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  X-Chapar-Version: ${version}
`,
  };
}
