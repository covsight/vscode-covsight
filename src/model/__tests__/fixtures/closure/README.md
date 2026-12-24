Plans and databases on which the extension's verdicts are compared with `covsight testplan closure`
(`ClosureMatchesCovsight.test.ts`).

- `bench.cdb`, `bench-plan.json`, `bench-waivers.json`: a real bench, from `tests/data/plan` of covsight
- `mix-plan.yaml`, `mix-waivers.json`: rows and waivers for `bench.cdb` that the real plan has none of
- `targeted-budget20.cdb`, `skip-released.cdb` and their plans: runs in which some tests did not run
