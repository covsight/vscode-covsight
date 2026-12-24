## Verification Testplan

A CovSight testplan is a YAML or JSON file that lists verification goals and testpoints, each with the tests and the coverage that show it is done.

**Example testplan:**
```yaml
name: My Block Testplan
goals:
  - name: Functional Coverage
    testpoints:
      - name: TP_Reset_Sequence
        stage: V1
        tests: [reset_test]
        coverage:
          - type: covergroup
            path: top.dut.reset_cg
```

When both a `.cdb` and a `.testplan` are open, the Testplan panel shows for each testpoint whether it is closed and why, and for each stage whether its gate passes. Click a testpoint to see its tests and bins.

> **Tip:** Install the [YAML extension by Red Hat](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml) for full IntelliSense in testplan files.
