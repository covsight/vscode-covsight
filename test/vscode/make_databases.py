"""Write the databases of the VS Code test with the covsight that is installed, and the numbers covsight gives for them.

    pip install covsight
    python make_databases.py <dir>
    COVSIGHT_DATABASES=<dir> npm run test:integration

expected.json has [covered, total] per database, from `covsight show summary -of json`:
- new.cdb: score.hit and score.total. Its coverpoint is under no covergroup, so `statistics` leaves it out.
- random.cdb: statistics.covered_bins and total_bins. It has no code coverage, which the extension would add.

expected-closure.json is what `covsight testplan closure -of json` prints for bench.cdb, bench-plan.json and bench-waivers.json.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

from covsight.core.api import CoverData, CoverTypeT, HistoryNodeKind, ScopeTypeT, SourceT, TestStatusT
from covsight.core.api.enums.cover_flags import CoverFlagsT
from covsight.core.mem.mem_ucis import MemUCIS
from covsight.core.ncdb.ncdb_writer import NcdbWriter

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)

db = MemUCIS()
for name, status in (("t_pass", TestStatusT.OK), ("t_fail", TestStatusT.FATAL)):
    db.createHistoryNode(None, name, None, HistoryNodeKind.TEST).setTestStatus(status)
cp = db.createScope("cp", None, 1, SourceT.SV, ScopeTypeT.COVERPOINT, 0)
for name, kind, hits in (("a", CoverTypeT.CVGBIN, 3), ("b", CoverTypeT.CVGBIN, 0),
                         ("x", CoverTypeT.CVGBIN, 0), ("ign", CoverTypeT.IGNOREBIN, 0)):
    data = CoverData(kind, 0)
    data.data = hits
    data.at_least = 2
    item = cp.createNextCover(name, data, None)
    if name == "x":
        item.setCoverFlags(item.getCoverFlags() | CoverFlagsT.EXCLUDE_FILE)
NcdbWriter().write(db, str(out / "new.cdb"))
shutil.copy(Path(__file__).parent / "fixtures" / "random.cdb", out)

expected = {}
for name, group, covered, total in (("new.cdb", "score", "hit", "total"),
                                    ("random.cdb", "statistics", "covered_bins", "total_bins")):
    command = [Path(sys.executable).parent / "covsight", "show", "summary", out / name, "-of", "json"]
    numbers = json.loads(subprocess.run(command, check=True, stdout=subprocess.PIPE).stdout)[group]
    expected[name] = [numbers[covered], numbers[total]]
bench = Path(__file__).parents[2] / "src/model/__tests__/fixtures/closure"
command = [Path(sys.executable).parent / "covsight", "testplan", "closure", bench / "bench.cdb",
           "--testplan", bench / "bench-plan.json", "--waivers", bench / "bench-waivers.json", "-of", "json"]
(out / "expected-closure.json").write_bytes(subprocess.run(command, check=True, stdout=subprocess.PIPE).stdout)

(out / "expected.json").write_text(json.dumps(expected))
print(expected)
