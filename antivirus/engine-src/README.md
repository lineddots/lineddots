# Lined Guard engine source

This is the engine that Lined Guard runs. It started as ClamAV 1.5.5 and was
changed on 2026-12-12:

- the docs, tests, fuzzing, examples and extra programs were removed;
- the programs are `guardd`, `guard-scan`, `guard-cli`, `guard-update`,
  `guard-sigtool`, `guard-bc` and `guardconf`;
- the product name and site were replaced in the sources and sample configs.

The shared library keeps the name `libclamav` and the C functions keep their
`cl_` names, because the headers use them.

Build it with `.github/workflows/antivirus.yml`, or on Windows with:

```sh
cmake -S antivirus/engine-src -B build -A x64 ^
  -D CMAKE_TOOLCHAIN_FILE="<vcpkg>/scripts/buildsystems/vcpkg.cmake"
cmake --build build --config Release
```

The licence is in `COPYING` and `COPYING.txt`. It is GPL-2.0, and it stays that
way.
