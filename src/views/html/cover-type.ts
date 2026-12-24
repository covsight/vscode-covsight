import { CoverTypeT } from '@covsight/core';

/** The kind of a bin, as people read it. */
export function coverTypeName(coverType: number): string {
    const names: Array<[number, string]> = [
        [CoverTypeT.STMTBIN, 'Statement'],
        [CoverTypeT.BLOCKBIN, 'Block'],
        [CoverTypeT.BRANCHBIN, 'Branch'],
        [CoverTypeT.EXPRBIN, 'Expression'],
        [CoverTypeT.CONDBIN, 'Condition'],
        [CoverTypeT.TOGGLEBIN, 'Toggle'],
        [CoverTypeT.FSMBIN, 'FSM'],
        [CoverTypeT.IGNOREBIN, 'Ignored'],
        [CoverTypeT.ILLEGALBIN, 'Illegal'],
        [CoverTypeT.CVGBIN, 'Coverage'],
    ];

    const matched = names.filter(([value]) => (coverType & value) !== 0).map(([, name]) => name);
    return matched.length > 0 ? matched.join(', ') : `0x${coverType.toString(16)}`;
}
