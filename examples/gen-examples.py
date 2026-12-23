"""Writes the example .cdb databases, in the layout that today's tools write.

Every coverage path in the *.testplan files must exist here: a unit test
(ExamplePlans.test.ts) checks each row.

    pip install covsight-core
    python examples/gen-examples.py
"""
from pathlib import Path

from covsight.core.api import CoverData, CoverTypeT, HistoryNodeKind, ScopeTypeT, SourceT, TestStatusT
from covsight.core.mem.mem_ucis import MemUCIS
from covsight.core.ncdb.ncdb_writer import NcdbWriter

HERE = Path(__file__).resolve().parent


def database(tool, tests):
    db = MemUCIS()
    db.setWrittenBy(tool)
    for name in tests:
        db.createHistoryNode(None, name, None, HistoryNodeKind.TEST).setTestStatus(TestStatusT.OK)
    return db


def block(db, name):
    """A module and its one instance."""
    du = db.createScope(name, None, 1, SourceT.SV, ScopeTypeT.DU_MODULE, 0)
    return db.createInstance(name, None, 1, SourceT.SV, ScopeTypeT.INSTANCE, du, 0)


def add_bins(scope, kind, bins):
    for name, hits in bins.items():
        data = CoverData(kind, 0)
        data.data = hits
        data.at_least = 1
        scope.createNextCover(name, data, None)


def covergroup(parent, name, **coverpoints):
    cg = parent.createCovergroup(name, None, 1, SourceT.SV)
    for cp_name, bins in coverpoints.items():
        cp = cg.createScope(cp_name, None, 1, SourceT.SV, ScopeTypeT.COVERPOINT, 0)
        add_bins(cp, CoverTypeT.CVGBIN, bins)


def toggle(parent, name, rise, fall):
    add_bins(parent.createToggle(name, None, 0, None, None, None), CoverTypeT.TOGGLEBIN,
             {"0 -> 1": rise, "1 -> 0": fall})


def write(db, name):
    NcdbWriter().write(db, str(HERE / name))
    print("wrote", name)


def uart_ctrl():
    """A UART controller with a few bins not hit yet."""
    db = database("vcs", ["uart_basic_tx", "uart_basic_rx", "uart_loopback"])
    covergroup(
        block(db, "uart_ctrl"), "baud_rate_cg",
        baud_rate={"BAUD_9600": 42, "BAUD_19200": 15, "BAUD_38400": 8, "BAUD_57600": 3, "BAUD_115200": 0},
        parity_mode={"NONE": 55, "ODD": 12, "EVEN": 0},
        stop_bits={"ONE": 67, "TWO": 4})
    toggle(block(db, "uart_tx"), "tx_out", 128, 126)
    toggle(block(db, "uart_rx"), "rx_in", 89, 0)
    covergroup(block(db, "uart_fsm"), "state_cg",
               state={"IDLE": 200, "START_BIT": 67, "DATA": 64, "PARITY": 0, "STOP_BIT": 64})
    write(db, "uart_ctrl.cdb")


def alu_coverage():
    """An arithmetic logic unit, fully covered."""
    db = database("xcelium", ["alu_smoke", "alu_arith_ops", "alu_logic_ops", "alu_shift_ops", "alu_corner_cases"])
    alu = block(db, "alu")
    ops = ["ADD", "SUB", "AND", "OR", "XOR", "NOT", "SHL", "SHR", "MUL"]
    covergroup(alu, "opcode_cg", opcode={op: 20 + i * 7 for i, op in enumerate(ops)})
    covergroup(alu, "overflow_cg", overflow={"NO_OVF": 150, "POS_OVF": 8, "NEG_OVF": 3})
    covergroup(alu, "zero_result_cg", zero_flag={"ZERO": 14, "NONZERO": 186})
    for i, signal in enumerate(["a_in", "b_in", "result_out", "carry_out", "zero_out"]):
        toggle(alu, signal, 90 - i * 11, 89 - i * 11)
    write(db, "alu_coverage.cdb")


def soc_top():
    """A system on a chip early in bring-up, mostly not covered."""
    db = database("modelsim", ["soc_power_on"])
    cpu, mem, dma = (block(db, name) for name in ("cpu_core", "mem_ctrl", "dma_engine"))
    covergroup(cpu, "instr_cg", instruction={
        "LOAD": 5, "STORE": 3, "ADD": 2, "BRANCH": 0, "JUMP": 0, "CALL": 0, "RET": 0, "IRQ": 0})
    covergroup(mem, "access_cg", access_type={
        "READ": 12, "WRITE": 4, "BURST_READ": 0, "BURST_WR": 0, "REFRESH": 0})
    covergroup(dma, "xfer_cg", transfer_size={"BYTE": 1, "HALF": 0, "WORD": 0, "DWORD": 0, "BURST8": 0})
    for parent, signals in ((cpu, ["clk", "rst_n", "irq", "ack"]),
                            (mem, ["rd_en", "wr_en", "busy", "err"]),
                            (dma, ["req", "grant", "done", "err"])):
        for signal, rise, fall in zip(signals, (10, 11, 0, 0), (9, 10, 0, 0)):
            toggle(parent, signal, rise, fall)
    write(db, "soc_top.cdb")


uart_ctrl()
alu_coverage()
soc_top()
