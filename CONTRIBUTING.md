# Contributing to Shed

Thanks for helping. Shed is built by and for musicians, so feedback from your own practice ("this is what slows me down when I transcribe") is as valuable as code.

## Development setup

```sh
pnpm install
pnpm tauri dev
```

| Task | Command |
|---|---|
| Engine tests | `cargo test -p shed-engine` |
| Lint Rust | `cargo clippy --workspace --all-targets -- -D warnings` |
| Format Rust | `cargo fmt --all` |
| Typecheck UI | `pnpm typecheck` |
| Play a file without the UI | `cargo run -p shed-engine --example play -- song.mp3 0.75` |

## Guidelines

- **The audio thread is sacred.** Code reachable from `Renderer::render` must not allocate, lock, log or make syscalls. Send work to other threads through the existing channels and atomics.
- **Keep the engine UI-agnostic.** `shed-engine` must not depend on Tauri. That keeps it testable and reusable (a CLI, a plugin, another frontend).
- **Test engine changes offline.** The renderer can be driven without an audio device; see the tests in `renderer.rs`.
- **Dependencies must be compatible with MIT/Apache-2.0.** Please don't add GPL dependencies (for example Rubber Band without a commercial license).
- Keep PRs focused, and include a short note on how you tested, especially by ear for audio changes.

## Good first areas

Look for issues labeled `good first issue`. The roadmap in the README lists the larger pieces: MIDI input, spectrogram, notation.

## License

By contributing, you agree that your contributions will be dual licensed under MIT and Apache-2.0, as described in the README.
