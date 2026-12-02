/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
/**
 * Thrown by {@link LogpointManager.setLogpoints} when some locations could
 * not be bound. The other logpoints were applied; `logpoints` holds the
 * resulting state.
 */
export class LogpointError extends Error {
    logpoints;
    constructor(message, logpoints) {
        super(message);
        this.name = 'LogpointError';
        this.logpoints = logpoints;
    }
}
export const LOGPOINT_FORMAT = '<url>:<lineNumber>[:<columnNumber>] <expression>';
/**
 * Parses a logpoint given as `<url>:<lineNumber>[:<columnNumber>] <expression>`.
 * The url may itself contain colons (for example a port), so the location is
 * the shortest prefix that ends in one or two numbers followed by whitespace.
 */
export function parseLogpoint(text) {
    const match = /^(\S+?):(\d+)(?::(\d+))?\s+(\S.*)$/s.exec(text.trim());
    if (!match) {
        throw new Error(`Invalid logpoint "${text}". Expected the format ${LOGPOINT_FORMAT}, for example "src/app.ts:42 'total', cart.total".`);
    }
    const [, url, lineNumber, columnNumber, expression] = match;
    const logpoint = {
        url,
        lineNumber: Number(lineNumber),
        expression,
    };
    if (columnNumber !== undefined) {
        logpoint.columnNumber = Number(columnNumber);
    }
    if (logpoint.lineNumber < 1 || logpoint.columnNumber === 0) {
        throw new Error(`Invalid logpoint "${text}": line and column numbers are 1-based.`);
    }
    return logpoint;
}
//# sourceMappingURL=logpoint.js.map