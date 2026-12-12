# December browser and performance checks

The California geometry catalog contains 69,708 trails. A cold search for “mist” originally selected 47 result files totaling 7.10 MB before transfer compression. Four files contain all eight matching trails. The updated build fetches a small lookup file and those four result files. Fourteen queries, including one- and two-character inputs, an accented name and an empty result, returned the same ordered IDs as the original search.

| California geometry catalog | Desktop, 1280 × 800 | Phone width, 390 × 844 |
|---|---:|---:|
| Cold “mist” results, previous build | 7,240 ms | 6,084 ms |
| Cold “mist” results, updated build | 1,696 ms | 1,265 ms |
| Warm “mist” results, updated build | 31 ms | 36 ms |
| Warm trail card, updated build | 83 ms | 96 ms |

Each cell gives the 75th percentile of three runs per viewport. With three runs this is the slowest measurement. These were local Chrome 158 tests with a fresh context for each run, service workers disabled, fourfold CPU throttling, 9 Mbps downstream, 1.5 Mbps upstream and 150 ms of added latency. The cold measurement includes entering the query and waiting for the first visible suggestion. Run `node tools/lab.mjs --california` against the California preview to repeat it.

The separate 20-run wildlife demonstration measured the first visible map at 1,029 ms on desktop and 1,038 ms at phone width. Warm suggestions took 30 and 33 ms, and warm animal cards took 97 and 66 ms. During 20 short pans, a refreshed ranking took 48 and 58 ms from the end of movement. Neither run requested a forecast while panning. The five-second movement traces delivered 159 desktop frames and 158 phone-width frames using Direct3D 11 on an NVIDIA RTX 4090. An empty page delivered 158 frames at each viewport in the same browser. The 60 fps handset target remains open.

All 11 Playwright browser tests passed. The Android Chromium and iPhone WebKit configurations used touch to open a trail, inspect relief, save a sighting, reload and recover it from the life list. Physical handset testing and measurements on the full production wildlife release remain pending.

The installed browsers also passed on two hosted mobile operating systems. Chrome 124 on an Android 15 emulator (412 CSS pixels wide) and Safari 26.2 on an iPhone simulator (375 CSS pixels wide) each opened Mist Trail, rendered the relief model, saved a sighting and recovered it after reload. Both reported five touch points and passed the horizontal overflow check. The OS runs used scripted page controls. The separate Playwright suite exercised touch input. [Android Chrome job](https://github.com/grantmickelsen/TrailCritters/actions/runs/49025996258/job/150798514729) · [iPhone Safari job](https://github.com/grantmickelsen/TrailCritters/actions/runs/49025235064/job/150796103153)

The local build containing both the demonstration and the statewide geometry preview has 5,327 files totaling 1,001,741,041 bytes. Its largest file is 3,912,768 bytes. The production workflow measures the final wildlife build separately. Cloudflare Pages Free permits 20,000 files and 25 MiB per file, and static asset requests are free. The public repository uses standard GitHub-hosted runners. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) · [Static request pricing](https://developers.cloudflare.com/pages/functions/pricing/) · [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
