# Contributing

Thanks for helping! Before opening a pull request:

1. `cargo fmt --all` and `cargo clippy -p chapar-server --target wasm32-unknown-unknown -- -D warnings`
2. `cargo test -p chapar-core`
3. `npm run build:server && npm test`
4. `npm run typecheck:web && npm run build:web && npm run test:web`

Keep requests cheap for the free Cloudflare plan: avoid new idle requests and extra D1 writes per
message. New D1 changes go into a new file in `crates/server/migrations/`.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
